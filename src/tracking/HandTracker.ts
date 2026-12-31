import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type { Landmark3D, TrackedHand, Vec2 } from '../types';
import { LandmarkSmoother } from './OneEuroFilter';

const WASM_URL = `${window.location.origin}/mediapipe/wasm`;
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const FINGERTIP_INDICES = [4, 8, 12, 16, 20];
// PIP / IP joint indices corresponding to [thumb, index, middle, ring, pinky]
const FINGER_PIP_INDICES = [3, 6, 10, 14, 18];
const FINGER_MCP_INDICES = [2, 5, 9, 13, 17];

// Crisp deliberate hold duration (ms) before a 3-finger pinch locks in
const PINCH_HOLD_MS = 90;
// Deliberate stillness hold (ms) before open-palm mute activates
const PALM_HOLD_MS = 130;

interface RawHand {
  landmarks: Landmark3D[];
  handedness: 'Left' | 'Right';
}

interface HandGestureState {
  pinchRawStartMs: number;
  pinchLocked: boolean;
  graceFrames: number;
  strength: number;
  palmStartMs: number;
  lastPalmPos: Vec2 | null;
  fingerOpen: [boolean, boolean, boolean, boolean, boolean];
  fingerGrace: [number, number, number, number, number];
  scissorArmedUntilMs: number;
  scissorPeakDim: number;
  lastTips: Vec2[] | null;
  lastTipsMs: number;
  tipVel: Vec2[] | null;
  lastPinch: Vec2 | null;
  pinchVel: Vec2;
}

export class HandTracker {
  private worker: Worker | null = null;
  private mainLandmarker: HandLandmarker | null = null;
  private useMainThread = false;
  private ready = false;
  private pendingFrame = false;
  private lastSubmitMs = 0;
  private lastVideoTime = -1;

  private smoothers = new Map<string, LandmarkSmoother>();
  private gestureStates = new Map<string, HandGestureState>();
  private latestHands: TrackedHand[] = [];
  private emptyResultStreak = 0;
  private trackingFps = 0;
  private lastResultTime = 0;
  private modeLabel = 'Web Worker';
  private videoAspect = 16 / 9;
  private canvasAspect = 16 / 9;

  public onStatusChange?: (status: string, mode: string) => void;

  public setProjection(videoW: number, videoH: number, canvasW: number, canvasH: number): void {
    if (videoW > 0 && videoH > 0) this.videoAspect = videoW / videoH;
    if (canvasW > 0 && canvasH > 0) this.canvasAspect = canvasW / canvasH;
  }

  /**
   * Projects a mirrored 0..1 video-space coordinate into 0..1 canvas-space
   * matching drawCoverVideoMirrored() to the exact sub-pixel!
   */
  private projectToCanvas(vx: number, vy: number): { x: number; y: number } {
    if (this.videoAspect > this.canvasAspect) {
      const scaleX = this.videoAspect / this.canvasAspect;
      return { x: (vx - 0.5) * scaleX + 0.5, y: vy };
    } else {
      const scaleY = this.canvasAspect / this.videoAspect;
      return { x: vx, y: (vy - 0.5) * scaleY + 0.5 };
    }
  }

  public async init(): Promise<void> {
    this.onStatusChange?.('Loading MediaPipe AI...', 'Worker');

    const workerOk = await this.tryInitWorker();
    if (workerOk) {
      this.ready = true;
      this.modeLabel = 'Worker';
      this.onStatusChange?.('Hand Tracking Active', 'Worker');
      return;
    }

    this.useMainThread = true;
    this.onStatusChange?.('Loading MediaPipe (Main)...', 'Main');
    const vision = await FilesetResolver.forVisionTasks(WASM_URL);
    this.mainLandmarker = await HandLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: MODEL_URL,
        delegate: 'GPU',
      },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.35,
      minHandPresenceConfidence: 0.35,
      minTrackingConfidence: 0.35,
    });
    this.ready = true;
    this.modeLabel = 'Main';
    this.onStatusChange?.('Hand Tracking Active', 'Main');
  }

  private tryInitWorker(): Promise<boolean> {
    return new Promise((resolve) => {
      try {
        const worker = new Worker(new URL('./handWorker.ts', import.meta.url), {
          type: 'module',
        });

        const timeout = window.setTimeout(() => {
          worker.terminate();
          resolve(false);
        }, 18000);

        worker.onmessage = (event: MessageEvent) => {
          const msg = event.data;
          if (msg.type === 'ready') {
            window.clearTimeout(timeout);
            this.worker = worker;
            resolve(true);
          } else if (msg.type === 'error') {
            window.clearTimeout(timeout);
            worker.terminate();
            resolve(false);
          } else if (msg.type === 'results') {
            this.pendingFrame = false;
            this.handleRawResults(msg.hands as RawHand[], msg.timestampMs as number);
          } else if (msg.type === 'frame-error') {
            this.pendingFrame = false;
          }
        };

        worker.onerror = () => {
          window.clearTimeout(timeout);
          worker.terminate();
          resolve(false);
        };

        worker.postMessage({ type: 'init' });
      } catch {
        resolve(false);
      }
    });
  }

  public isReady(): boolean {
    return this.ready;
  }

  public getTrackingFps(): number {
    return this.trackingFps;
  }

  public getModeLabel(): string {
    return this.modeLabel;
  }

  /**
   * Returns hands with fingertips / pinch point extrapolated to the CURRENT render instant
   * using smoothed velocity, so 60Hz visuals glide between ~30Hz ML results with minimal lag.
   */
  public getHands(nowMs: number = performance.now()): TrackedHand[] {
    return this.latestHands.map((h) => {
      const age = Math.max(0, Math.min(0.065, (nowMs - h.resultMs) / 1000 + 0.012));
      const shift = (p: Vec2, v: Vec2): Vec2 => {
        const speed = Math.hypot(v.x, v.y);
        if (speed < 0.05) return p;
        const dx = Math.max(-0.04, Math.min(0.04, v.x * age));
        const dy = Math.max(-0.04, Math.min(0.04, v.y * age));
        return { x: p.x + dx, y: p.y + dy };
      };
      const scissorVel: Vec2 = {
        x: ((h.tipVel[1]?.x ?? 0) + (h.tipVel[2]?.x ?? 0)) * 0.5,
        y: ((h.tipVel[1]?.y ?? 0) + (h.tipVel[2]?.y ?? 0)) * 0.5,
      };
      return {
        ...h,
        fingertips: h.fingertips.map((p, i) => shift(p, h.tipVel[i] ?? { x: 0, y: 0 })),
        pinchCenter: shift(h.pinchCenter, h.pinchVel),
        scissorCenter: shift(h.scissorCenter, scissorVel),
      };
    });
  }

  /**
   * Unthrottled backpressure-driven frame submission: submits the next frame the instant
   * the previous inference completes (up to 60Hz on Apple Silicon) with 640px resolution
   * so distant hands and half-visible bottom-edge hands are detected cleanly!
   */
  public submitVideoFrame(video: HTMLVideoElement, nowMs: number): void {
    if (!this.ready || video.readyState < 2 || video.videoWidth === 0) return;

    // Minimal 14ms guard (~60Hz max) — never artificially bottleneck to 30Hz!
    if (nowMs - this.lastSubmitMs < 8) return;

    // Never re-run inference on an identical camera frame: wait for the freshest NEW frame
    if (video.currentTime === this.lastVideoTime) return;

    if (this.useMainThread && this.mainLandmarker) {
      this.lastSubmitMs = nowMs;
      this.lastVideoTime = video.currentTime;
      const res = this.mainLandmarker.detectForVideo(video, nowMs);
      const hands: RawHand[] = res.landmarks.map((lms, idx) => ({
        landmarks: lms.map((p) => ({ x: p.x, y: p.y, z: p.z })),
        handedness: (res.handedness[idx]?.[0]?.categoryName === 'Left' ? 'Left' : 'Right') as
          | 'Left'
          | 'Right',
      }));
      this.handleRawResults(hands, nowMs);
      return;
    }

    if (!this.worker || this.pendingFrame) return;

    this.pendingFrame = true;
    this.lastSubmitMs = nowMs;
    this.lastVideoTime = video.currentTime;

    // 640px width keeps distant & half-visible hands sharp while still 2.25x lighter than 720p
    const targetW = Math.min(640, video.videoWidth);
    const targetH = Math.round((video.videoHeight / Math.max(1, video.videoWidth)) * targetW);

    createImageBitmap(video, {
      resizeWidth: targetW,
      resizeHeight: targetH,
      resizeQuality: 'low',
    })
      .then((bitmap) => {
        if (!this.worker) {
          bitmap.close();
          this.pendingFrame = false;
          return;
        }
        this.worker.postMessage({ type: 'frame', bitmap, timestampMs: nowMs }, [bitmap]);
      })
      .catch(() => {
        this.pendingFrame = false;
      });
  }

  private handleRawResults(rawHands: RawHand[], timestampMs: number): void {
    const now = performance.now();
    if (this.lastResultTime > 0) {
      const dt = (now - this.lastResultTime) / 1000;
      if (dt > 0) {
        const instFps = 1 / dt;
        this.trackingFps = this.trackingFps === 0 ? instFps : this.trackingFps * 0.85 + instFps * 0.15;
      }
    }
    this.lastResultTime = now;

    const tsSec = timestampMs / 1000;
    const activeKeys = new Set<string>();

    // Anti-flicker hand persistence: tolerate up to 3 consecutive dropped frames (~90ms)
    // during fast motion blur so fingertip dots NEVER blink out mid-swipe!
    if (rawHands.length === 0) {
      this.emptyResultStreak++;
      if (this.emptyResultStreak <= 3 && this.latestHands.length > 0) {
        return;
      }
      this.latestHands = [];
      this.smoothers.clear();
      this.gestureStates.clear();
      return;
    }
    this.emptyResultStreak = 0;

    this.latestHands = rawHands.map((rh, idx) => {
      const mirrored: Landmark3D[] = rh.landmarks.map((p) => {
        const proj = this.projectToCanvas(1 - p.x, p.y);
        return { x: proj.x, y: proj.y, z: p.z };
      });

      const handedness: 'Left' | 'Right' = rh.handedness === 'Left' ? 'Right' : 'Left';
      const key = `${handedness}-${idx}`;
      activeKeys.add(key);

      let smoother = this.smoothers.get(key);
      if (!smoother) {
        smoother = new LandmarkSmoother(21);
        this.smoothers.set(key, smoother);
      }
      const lms = smoother.smooth(mirrored, tsSec);

      let gs = this.gestureStates.get(key);
      if (!gs) {
        gs = {
          pinchRawStartMs: 0,
          pinchLocked: false,
          graceFrames: 0,
          strength: 0,
          palmStartMs: 0,
          lastPalmPos: null,
          fingerOpen: [false, false, false, false, false],
          fingerGrace: [0, 0, 0, 0, 0],
          scissorArmedUntilMs: 0,
          scissorPeakDim: 0,
          lastTips: null,
          lastTipsMs: now,
          tipVel: null,
          lastPinch: null,
          pinchVel: { x: 0, y: 0 },
        };
        this.gestureStates.set(key, gs);
      }

      // 3D joint-angle + distance finger-open detection with hysteresis:
      // Closed fist -> 0 dots; 2 open fingers -> exact 2 dots; works at any hand tilt!
      const wrist = lms[0];
      const palmScale = Math.max(0.04, Math.hypot(lms[9].x - wrist.x, lms[9].y - wrist.y));

      const extendedFingers = FINGERTIP_INDICES.map((tipIdx, fi) => {
        const wasOpen = gs!.fingerOpen[fi];
        if (fi === 0) {
          // Thumb: open whenever tip (#4) is clearly separated from index knuckle (#5),
          // index middle joint (#6), and middle knuckle (#9) — works at every thumb angle!
          const tip = lms[4];
          const dTipIndexMcp = Math.hypot(tip.x - lms[5].x, tip.y - lms[5].y) / palmScale;
          const dTipIndexPip = Math.hypot(tip.x - lms[6].x, tip.y - lms[6].y) / palmScale;
          const dTipMidMcp = Math.hypot(tip.x - lms[9].x, tip.y - lms[9].y) / palmScale;

          const rawOpen = wasOpen
            ? dTipIndexMcp > 0.28 && dTipIndexPip > 0.30 && dTipMidMcp > 0.44
            : dTipIndexMcp > 0.38 && dTipIndexPip > 0.42 && dTipMidMcp > 0.58;

          if (rawOpen) {
            gs!.fingerOpen[fi] = true;
            gs!.fingerGrace[fi] = 4;
          } else if (wasOpen && gs!.fingerGrace[fi] > 0) {
            gs!.fingerGrace[fi]--;
          } else {
            gs!.fingerOpen[fi] = false;
          }
          return gs!.fingerOpen[fi];
        }

        // Index, Middle, Ring, Pinky:
        // Combine (1) palm-outward alignment (Wrist->MCP vs MCP->TIP must point OUTWARD, not back into palm!)
        //         (2) joint straightness (MCP->PIP vs PIP->TIP)
        //         (3) tip farther from wrist than both PIP and MCP.
        // Plus 4-frame open grace counter so fast motion NEVER causes dots to flicker/disappear!
        const tip = lms[tipIdx];
        const pip = lms[FINGER_PIP_INDICES[fi]];
        const mcp = lms[FINGER_MCP_INDICES[fi]];

        const px = mcp.x - wrist.x, py = mcp.y - wrist.y;
        const pLen = Math.hypot(px, py) || 1e-6;
        const fx = tip.x - mcp.x, fy = tip.y - mcp.y;
        const fLen = Math.hypot(fx, fy) || 1e-6;
        const cosOutward = (px * fx + py * fy) / (pLen * fLen);

        const v1x = pip.x - mcp.x, v1y = pip.y - mcp.y;
        const v2x = tip.x - pip.x, v2y = tip.y - pip.y;
        const n1 = Math.hypot(v1x, v1y) || 1e-6;
        const n2 = Math.hypot(v2x, v2y) || 1e-6;
        const cosStraight = (v1x * v2x + v1y * v2y) / (n1 * n2);

        const dWristTip = Math.hypot(tip.x - wrist.x, tip.y - wrist.y);
        const dWristPip = Math.hypot(pip.x - wrist.x, pip.y - wrist.y);
        const dWristMcp = Math.hypot(mcp.x - wrist.x, mcp.y - wrist.y);
        const tipOverPip = dWristTip / Math.max(1e-4, dWristPip);
        const tipOverMcp = dWristTip / Math.max(1e-4, dWristMcp);

        const rawOpen = wasOpen
          ? cosOutward > 0.04 && cosStraight > 0.05 && tipOverPip > 0.98 && tipOverMcp > 1.15
          : cosOutward > 0.28 && cosStraight > 0.32 && tipOverPip > 1.12 && tipOverMcp > 1.38;

        if (rawOpen) {
          gs!.fingerOpen[fi] = true;
          gs!.fingerGrace[fi] = 4;
        } else if (wasOpen && gs!.fingerGrace[fi] > 0) {
          gs!.fingerGrace[fi]--;
        } else {
          gs!.fingerOpen[fi] = false;
        }
        return gs!.fingerOpen[fi];
      }) as [boolean, boolean, boolean, boolean, boolean];

      // Tight, deliberate 3-Finger Pinch (thumb #4, index #8, middle #12 touching OUTWARD away from palm)
      // ANTI-FIST GUARD: in a closed fist, fingertips are tucked right against the palm/knuckles,
      // whereas a real pinch extends outward from the palm!
      const thumb = lms[4];
      const index = lms[8];
      const middle = lms[12];
      const dTI = Math.hypot(thumb.x - index.x, thumb.y - index.y) / palmScale;
      const dTM = Math.hypot(thumb.x - middle.x, thumb.y - middle.y) / palmScale;
      const dIM = Math.hypot(index.x - middle.x, index.y - middle.y) / palmScale;

      const pinchCenter: Vec2 = {
        x: (thumb.x + index.x + middle.x) / 3,
        y: (thumb.y + index.y + middle.y) / 3,
      };
      const palmCenter: Vec2 = {
        x: (lms[0].x + lms[5].x + lms[9].x + lms[13].x + lms[17].x) / 5,
        y: (lms[0].y + lms[5].y + lms[9].y + lms[13].y + lms[17].y) / 5,
      };

      const dWristIndexTip = Math.hypot(index.x - wrist.x, index.y - wrist.y);
      const dWristIndexMcp = Math.hypot(lms[5].x - wrist.x, lms[5].y - wrist.y);
      const dWristMidTip = Math.hypot(middle.x - wrist.x, middle.y - wrist.y);
      const dWristMidMcp = Math.hypot(lms[9].x - wrist.x, lms[9].y - wrist.y);

      // In a closed fist, index & middle tips curl UNDER their knuckles (closer to wrist than MCP).
      // In a real 3-finger pinch (even pointing straight toward the camera!), tips sit ABOVE their knuckles.
      const isFistTucked =
        dWristIndexTip < dWristIndexMcp * 1.0 && dWristMidTip < dWristMidMcp * 1.0;

      const maxSpread = Math.max(dTI, dTM, dIM);
      const avgSpread = (dTI + dTM + dIM) / 3;
      const pinchMetric = avgSpread * 0.55 + maxSpread * 0.45;

      // Responsive 3-finger pinch threshold + generous hold hysteresis so strings NEVER drop midway!
      const ENTER_THRESH = 0.39;
      const EXIT_THRESH = 0.62;
      let pinchCharge = 0;

      if (!gs.pinchLocked) {
        if (!isFistTucked && pinchMetric < ENTER_THRESH && dTI < 0.44 && dTM < 0.46) {
          if (gs.pinchRawStartMs === 0) gs.pinchRawStartMs = now;
          const held = now - gs.pinchRawStartMs;
          pinchCharge = Math.min(1, held / PINCH_HOLD_MS);
          if (held >= PINCH_HOLD_MS) {
            gs.pinchLocked = true;
            gs.graceFrames = 6;
            pinchCharge = 1;
          }
        } else {
          gs.pinchRawStartMs = 0;
          pinchCharge = 0;
        }
      } else {
        pinchCharge = 1;
        if (isFistTucked || pinchMetric > EXIT_THRESH) {
          gs.graceFrames--;
          if (gs.graceFrames <= 0) {
            gs.pinchLocked = false;
            gs.pinchRawStartMs = 0;
            pinchCharge = 0;
          }
        } else {
          gs.graceFrames = 6;
        }
      }

      const targetStrength = isFistTucked
        ? 0
        : Math.max(0, Math.min(1, 1 - (pinchMetric - 0.18) / 0.34));
      gs.strength = gs.strength * 0.5 + targetStrength * 0.5;

      // Open Palm Mute: all 4 fingers extended + palm held STILL for PALM_HOLD_MS
      const fingerSpread = Math.hypot(lms[8].x - lms[20].x, lms[8].y - lms[20].y) / palmScale;
      const palmMove = gs.lastPalmPos
        ? Math.hypot(palmCenter.x - gs.lastPalmPos.x, palmCenter.y - gs.lastPalmPos.y)
        : 0;
      gs.lastPalmPos = { ...palmCenter };

      const rawOpenPalm =
        !gs.pinchLocked &&
        extendedFingers[1] &&
        extendedFingers[2] &&
        extendedFingers[3] &&
        extendedFingers[4] &&
        fingerSpread > 0.78 &&
        palmMove < 0.018;

      let isOpenPalm = false;
      if (rawOpenPalm) {
        if (gs.palmStartMs === 0) gs.palmStartMs = now;
        if (now - gs.palmStartMs >= PALM_HOLD_MS) {
          isOpenPalm = true;
        }
      } else {
        gs.palmStartMs = 0;
      }

      const rawTips: Vec2[] = FINGERTIP_INDICES.map((i) => ({
        x: lms[i].x,
        y: lms[i].y,
      }));

      // Raw (One-Euro smoothed) tips + smoothed velocities. getHands() extrapolates to the render
      // instant, so tracing glides at 60Hz instead of stepping at the ML rate.
      const dtTipSec = Math.max(0.012, (now - gs.lastTipsMs) / 1000);
      const fingertips: Vec2[] = rawTips;
      const prevTipVel = gs.tipVel;
      const tipVel: Vec2[] = rawTips.map((tip, i) => {
        if (!gs!.lastTips || dtTipSec > 0.12) return { x: 0, y: 0 };
        const prev = gs!.lastTips[i];
        const vx = (tip.x - prev.x) / dtTipSec;
        const vy = (tip.y - prev.y) / dtTipSec;
        const old = prevTipVel?.[i];
        return old ? { x: old.x * 0.4 + vx * 0.6, y: old.y * 0.4 + vy * 0.6 } : { x: vx, y: vy };
      });
      const pvx = gs.lastPinch && dtTipSec <= 0.12 ? (pinchCenter.x - gs.lastPinch.x) / dtTipSec : 0;
      const pvy = gs.lastPinch && dtTipSec <= 0.12 ? (pinchCenter.y - gs.lastPinch.y) / dtTipSec : 0;
      const pinchVel: Vec2 = { x: gs.pinchVel.x * 0.4 + pvx * 0.6, y: gs.pinchVel.y * 0.4 + pvy * 0.6 };
      gs.tipVel = tipVel;
      gs.pinchVel = pinchVel;
      gs.lastPinch = { ...pinchCenter };
      gs.lastTips = rawTips;
      gs.lastTipsMs = now;

      // Ultra-Reliable Scissor-Snip Gesture:
      // Arms whenever Index + Middle form a V (dIM > 0.22), regardless of slight ring/pinky drift,
      // and fires cleanly when Index + Middle snap closer (drop by >= 24% from peak or < 0.28)!
      // Strict scissor pose: ONLY Index + Middle open; Thumb, Ring and Pinky must all be closed.
      const isVPose =
        !gs.pinchLocked &&
        extendedFingers[1] &&
        extendedFingers[2] &&
        !extendedFingers[0] &&
        !extendedFingers[3] &&
        !extendedFingers[4];

      let scissorSnip = false;
      if (isVPose) {
        if (
          now < gs.scissorArmedUntilMs &&
          (dIM < 0.26 || dIM < gs.scissorPeakDim * 0.76)
        ) {
          scissorSnip = true;
          gs.scissorArmedUntilMs = 0;
          gs.scissorPeakDim = 0;
        } else if (dIM > 0.30) {
          gs.scissorArmedUntilMs = now + 900;
          gs.scissorPeakDim = Math.max(gs.scissorPeakDim, dIM);
        }
      } else if (now >= gs.scissorArmedUntilMs) {
        gs.scissorPeakDim = 0;
      }

      const isScissorReady = isVPose && dIM > 0.26;
      const scissorCenter: Vec2 = {
        x: (index.x + middle.x) * 0.5,
        y: (index.y + middle.y) * 0.5,
      };

      return {
        id: idx,
        handedness,
        landmarks: lms,
        fingertips,
        extendedFingers,
        pinchCenter,
        isPinching: gs.pinchLocked,
        pinchCharge,
        pinchStrength: gs.strength,
        isOpenPalm,
        palmCenter,
        palmRadius: palmScale * 0.72,
        isScissorReady,
        scissorSnip,
        scissorCenter,
        tipVel,
        pinchVel,
        resultMs: now,
      };
    });

    // Scissor works ONLY when exactly ONE hand is showing the scissor pose
    // (Index + Middle open, everything else closed). Two hands in pose -> no scissor.
    const scissorPoseHands = this.latestHands.filter(
      (h) =>
        !h.isPinching &&
        h.extendedFingers[1] &&
        h.extendedFingers[2] &&
        !h.extendedFingers[0] &&
        !h.extendedFingers[3] &&
        !h.extendedFingers[4]
    );
    if (scissorPoseHands.length !== 1) {
      for (const h of this.latestHands) {
        h.scissorSnip = false;
        h.isScissorReady = false;
      }
    }

    for (const key of this.smoothers.keys()) {
      if (!activeKeys.has(key)) {
        this.smoothers.delete(key);
        this.gestureStates.delete(key);
      }
    }
  }

  public dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.mainLandmarker?.close();
    this.mainLandmarker = null;
  }
}
