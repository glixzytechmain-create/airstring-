import type {
  AirStringModel,
  DraftString,
  InstrumentId,
  PresetId,
  ScaleId,
  TrackedHand,
  Vec2,
} from '../types';
import {
  PRESETS,
  computeBentPitch,
  lengthToMidi,
  midiToFreq,
  midiToNoteName,
  noteNameToMidi,
} from '../music/scales';

export interface PluckEvent {
  string: AirStringModel;
  point: Vec2;
  t: number;
  velocity: number;
  pan: number;
}

interface GrabSession {
  handKey: string;
  stringId: string;
  endpoint: 1 | 2;
  originalLength: number;
  originalBaseFreq: number;
  wasRingingAtGrab: boolean;
}

/**
 * Computes aspect-corrected Euclidean distance between two normalized 0..1 points.
 */
export function aspectDist(a: Vec2, b: Vec2, aspect: number): number {
  const dx = (b.x - a.x) * aspect;
  const dy = b.y - a.y;
  return Math.hypot(dx, dy);
}

/**
 * Segment-segment intersection test.
 * Returns parameter `u` along segment (c->d) in [0, 1] if segments (a->b) and (c->d) cross.
 */
function segmentIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): { u: number; point: Vec2 } | null {
  const rX = b.x - a.x;
  const rY = b.y - a.y;
  const sX = d.x - c.x;
  const sY = d.y - c.y;

  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-8) return null;

  const qpX = c.x - a.x;
  const qpY = c.y - a.y;

  const t = (qpX * sY - qpY * sX) / denom;
  const u = (qpX * rY - qpY * rX) / denom;

  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
    return {
      u: Math.max(0.02, Math.min(0.98, u)),
      point: {
        x: c.x + u * sX,
        y: c.y + u * sY,
      },
    };
  }
  return null;
}

/**
 * Shortest distance from point P to segment AB.
 */
function pointToSegmentDist(p: Vec2, a: Vec2, b: Vec2, aspect: number): number {
  const ax = a.x * aspect;
  const ay = a.y;
  const bx = b.x * aspect;
  const by = b.y;
  const px = p.x * aspect;
  const py = p.y;

  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-8) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  return Math.hypot(px - (ax + t * abx), py - (ay + t * aby));
}

export class StringEngine {
  public strings: AirStringModel[] = [];
  public drafts = new Map<string, DraftString>();
  public twoHandDraft: DraftString | null = null;

  private grabs = new Map<string, GrabSession>();
  private prevFingertips = new Map<string, { pos: Vec2; timeMs: number }>();
  private pluckCooldowns = new Map<string, number>();
  private stringCounter = 0;

  public onPluck?: (event: PluckEvent) => void;
  public onSnip?: (point: Vec2, noteName: string) => void;
  public onStringCountChange?: (count: number) => void;

  public loadPreset(presetId: PresetId): void {
    this.clearAll();
    const preset = PRESETS[presetId];
    if (!preset) return;
    const now = performance.now();

    for (const spec of preset.strings) {
      const midi = noteNameToMidi(spec.note);
      const freq = midiToFreq(midi);
      this.strings.push({
        id: `str-${++this.stringCounter}`,
        p1: { ...spec.p1 },
        p2: { ...spec.p2 },
        midi,
        baseFreq: freq,
        currentFreq: freq,
        bendCents: 0,
        noteName: spec.note,
        modes: [0, 0, 0],
        phases: [0, 0, 0],
        pluckT: 0.5,
        energy: 0,
        lastPluckTime: 0,
        activeVoice: null,
        grabbedEndpoint: null,
        createdAt: now,
        muteFlash: 0,
      });
    }
    this.onStringCountChange?.(this.strings.length);
  }

  public addString(p1: Vec2, p2: Vec2, scaleId: ScaleId, aspect: number): AirStringModel {
    const len = aspectDist(p1, p2, aspect);
    const { midi, freq, noteName } = lengthToMidi(len, scaleId, true);
    const model: AirStringModel = {
      id: `str-${++this.stringCounter}`,
      p1: { ...p1 },
      p2: { ...p2 },
      midi,
      baseFreq: freq,
      currentFreq: freq,
      bendCents: 0,
      noteName,
      modes: [0.35, 0.12, 0.05], // gentle creation shimmer
      phases: [0, 0, 0],
      pluckT: 0.5,
      energy: 0.55,
      lastPluckTime: performance.now(),
      activeVoice: null,
      grabbedEndpoint: null,
      createdAt: performance.now(),
      muteFlash: 0,
    };
    this.strings.push(model);
    this.onStringCountChange?.(this.strings.length);
    return model;
  }

  public removeLastString(): boolean {
    const removed = this.strings.pop();
    if (removed) {
      removed.activeVoice?.stop();
      this.onStringCountChange?.(this.strings.length);
      return true;
    }
    return false;
  }

  public removeStringAt(point: Vec2, aspect: number, threshold = 0.045): boolean {
    let bestIdx = -1;
    let bestDist = threshold;
    for (let i = 0; i < this.strings.length; i++) {
      const d = pointToSegmentDist(point, this.strings[i].p1, this.strings[i].p2, aspect);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      const [removed] = this.strings.splice(bestIdx, 1);
      removed.activeVoice?.stop();
      this.onStringCountChange?.(this.strings.length);
      return true;
    }
    return false;
  }

  public clearAll(): void {
    for (const s of this.strings) {
      s.activeVoice?.stop();
    }
    this.strings = [];
    this.drafts.clear();
    this.twoHandDraft = null;
    this.grabs.clear();
    this.onStringCountChange?.(0);
  }

  public getStringById(id: string): AirStringModel | undefined {
    return this.strings.find((s) => s.id === id);
  }

  /**
   * Triggers a visual + audio pluck on a specific string (used by hands, mouse, and looper).
   */
  public triggerPluck(
    s: AirStringModel,
    t: number,
    velocity: number,
    sympatheticResonance: boolean
  ): PluckEvent {
    const now = performance.now();
    const clampedT = Math.max(0.05, Math.min(0.95, t));
    const clampedVel = Math.max(0.12, Math.min(1.0, velocity));

    s.pluckT = clampedT;
    // Standing wave modal excitation depends on pluck position (sin(n * pi * t))
    s.modes[0] = Math.min(1.4, s.modes[0] * 0.3 + clampedVel * Math.sin(Math.PI * clampedT));
    s.modes[1] = Math.min(1.0, s.modes[1] * 0.3 + clampedVel * 0.55 * Math.abs(Math.sin(2 * Math.PI * clampedT)));
    s.modes[2] = Math.min(0.8, s.modes[2] * 0.3 + clampedVel * 0.32 * Math.abs(Math.sin(3 * Math.PI * clampedT)));
    s.energy = Math.min(1.35, 0.45 + clampedVel * 0.9);
    s.lastPluckTime = now;

    // Sympathetic resonance: strings an octave or fifth away vibrate gently!
    if (sympatheticResonance) {
      for (const other of this.strings) {
        if (other.id === s.id) continue;
        const semitoneDiff = Math.abs(Math.round(other.midi - s.midi)) % 12;
        if (semitoneDiff === 0 || semitoneDiff === 7) {
          other.modes[0] = Math.min(0.45, other.modes[0] + clampedVel * 0.16);
          other.energy = Math.min(0.55, other.energy + clampedVel * 0.22);
        }
      }
    }

    const point: Vec2 = {
      x: s.p1.x + (s.p2.x - s.p1.x) * clampedT,
      y: s.p1.y + (s.p2.y - s.p1.y) * clampedT,
    };
    const pan = (point.x - 0.5) * 1.6;

    const evt: PluckEvent = {
      string: s,
      point,
      t: clampedT,
      velocity: clampedVel,
      pan,
    };
    this.onPluck?.(evt);
    return evt;
  }

  /**
   * Main frame update for tracked hands: handles 2-hand draw, 1-hand draw,
   * endpoint grab + live pitch bend, palm mute, and fingertip plucking.
   */
  public updateHands(
    hands: TrackedHand[],
    scaleId: ScaleId,
    aspect: number,
    dtSec: number,
    sympatheticResonance: boolean,
    allowDraw = true
  ): void {
    const now = performance.now();
    const activeHandKeys = new Set<string>();
    const activeTipKeys = new Set<string>();

    // Check if BOTH hands are deliberately pinching simultaneously (only when drawing is enabled)
    const pinchingHands = allowDraw ? hands.filter((h) => h.isPinching) : [];
    const canTwoHandDraw =
      allowDraw &&
      pinchingHands.length === 2 &&
      this.grabs.size === 0 &&
      this.drafts.size === 0;

    if (canTwoHandDraw || this.twoHandDraft) {
      if (allowDraw && pinchingHands.length === 2) {
        const p1 = pinchingHands[0].pinchCenter;
        const p2 = pinchingHands[1].pinchCenter;
        const len = aspectDist(p1, p2, aspect);
        const pitch = lengthToMidi(len, scaleId, true);

        if (!this.twoHandDraft) {
          this.twoHandDraft = {
            handKey: 'two-hand',
            p1: { ...p1 },
            p2: { ...p2 },
            midi: pitch.midi,
            freq: pitch.freq,
            noteName: pitch.noteName,
            startedAt: now,
            isTwoHand: true,
          };
        } else {
          this.twoHandDraft.p1 = { ...p1 };
          this.twoHandDraft.p2 = { ...p2 };
          this.twoHandDraft.midi = pitch.midi;
          this.twoHandDraft.freq = pitch.freq;
          this.twoHandDraft.noteName = pitch.noteName;
        }
      } else if (this.twoHandDraft) {
        const len = aspectDist(this.twoHandDraft.p1, this.twoHandDraft.p2, aspect);
        if (len >= 0.105) {
          const created = this.addString(this.twoHandDraft.p1, this.twoHandDraft.p2, scaleId, aspect);
          this.triggerPluck(created, 0.5, 0.48, sympatheticResonance);
        }
        this.twoHandDraft = null;
      }
    }

    for (const hand of hands) {
      const handKey = `${hand.handedness}-${hand.id}`;
      activeHandKeys.add(handKey);

      // 1. Handle deliberate 3-finger pinch (grab endpoint to stretch/bend OR draw new string)
      if (!this.twoHandDraft) {
        if (hand.isPinching) {
          const existingGrab = this.grabs.get(handKey);
          const existingDraft = this.drafts.get(handKey);

          if (existingGrab) {
            const target = this.getStringById(existingGrab.stringId);
            if (target) {
              if (existingGrab.endpoint === 1) {
                target.p1 = { ...hand.pinchCenter };
              } else {
                target.p2 = { ...hand.pinchCenter };
              }
              const newLen = aspectDist(target.p1, target.p2, aspect);

              if (target.activeVoice && target.activeVoice.isAlive()) {
                const { freq, bendCents } = computeBentPitch(
                  existingGrab.originalBaseFreq,
                  existingGrab.originalLength,
                  newLen
                );
                target.currentFreq = freq;
                target.bendCents = bendCents;
                target.activeVoice.setFrequency(freq);
                target.energy = Math.max(target.energy, 0.45);
              } else {
                const pitch = lengthToMidi(newLen, scaleId, true);
                target.midi = pitch.midi;
                target.baseFreq = pitch.freq;
                target.currentFreq = pitch.freq;
                target.bendCents = 0;
                target.noteName = pitch.noteName;
              }
            }
          } else if (existingDraft) {
            existingDraft.p2 = { ...hand.pinchCenter };
            const len = aspectDist(existingDraft.p1, existingDraft.p2, aspect);
            const pitch = lengthToMidi(len, scaleId, true);
            existingDraft.midi = pitch.midi;
            existingDraft.freq = pitch.freq;
            existingDraft.noteName = pitch.noteName;
          } else {
            // Fresh locked pinch: first check if near an existing endpoint to pitch-bend/stretch
            const nearEndpoint = this.findNearestEndpoint(hand.pinchCenter, aspect, 0.062);
            if (nearEndpoint) {
              const origLen = aspectDist(nearEndpoint.string.p1, nearEndpoint.string.p2, aspect);
              nearEndpoint.string.grabbedEndpoint = nearEndpoint.endpoint;
              this.grabs.set(handKey, {
                handKey,
                stringId: nearEndpoint.string.id,
                endpoint: nearEndpoint.endpoint,
                originalLength: origLen,
                originalBaseFreq: nearEndpoint.string.baseFreq,
                wasRingingAtGrab: !!nearEndpoint.string.activeVoice?.isAlive(),
              });
            } else if (allowDraw) {
              // Start drawing a new light string (only in Draw + Play mode)
              this.drafts.set(handKey, {
                handKey,
                p1: { ...hand.pinchCenter },
                p2: { ...hand.pinchCenter },
                midi: 88,
                freq: midiToFreq(88),
                noteName: 'E6',
                startedAt: now,
                isTwoHand: false,
              });
            }
          }
        } else {
          this.releaseHandPinch(handKey, scaleId, aspect, sympatheticResonance);
        }
      }

      // 2. Scissor-Snip to Cut String (V-pose snapped shut over a string!)
      if (hand.scissorSnip) {
        let bestIdx = -1;
        let bestDist = 0.115;
        const idxTip = hand.fingertips[1];
        const midTip = hand.fingertips[2];
        for (let i = 0; i < this.strings.length; i++) {
          const s = this.strings[i];
          const d = Math.min(
            pointToSegmentDist(hand.scissorCenter, s.p1, s.p2, aspect),
            pointToSegmentDist(idxTip, s.p1, s.p2, aspect),
            pointToSegmentDist(midTip, s.p1, s.p2, aspect)
          );
          if (d < bestDist) {
            bestDist = d;
            bestIdx = i;
          }
        }
        if (bestIdx >= 0) {
          const [removed] = this.strings.splice(bestIdx, 1);
          removed.activeVoice?.stop();
          this.onSnip?.(hand.scissorCenter, removed.noteName);
          this.onStringCountChange?.(this.strings.length);
        }
      }

      // 3. Open Palm Mute (requires deliberate still open palm)
      if (hand.isOpenPalm) {
        for (const s of this.strings) {
          const dist = pointToSegmentDist(hand.palmCenter, s.p1, s.p2, aspect);
          if (dist < hand.palmRadius * 1.1) {
            if (s.activeVoice && s.activeVoice.isAlive()) {
              s.activeVoice.dampen(0.09);
            }
            s.modes[0] *= 0.82;
            s.modes[1] *= 0.8;
            s.modes[2] *= 0.78;
            s.energy *= 0.85;
            s.muteFlash = Math.min(1, s.muteFlash + 0.35);
          }
        }
      }

      // 4. UNCONDITIONAL PER-FINGERTIP PLUCKING:
      // Track ALL 5 tips continuously so newly opened fingers NEVER miss their first crossing!
      // NEVER let open-palm or pinch-charge block an active open tip from playing.
      for (let tipIdx = 0; tipIdx < 5; tipIdx++) {
        const tipKey = `${handKey}-tip-${tipIdx}`;
        const tip = hand.fingertips[tipIdx];
        activeTipKeys.add(tipKey);

        const prevEntry = this.prevFingertips.get(tipKey);
        if (!prevEntry) {
          this.prevFingertips.set(tipKey, { pos: { ...tip }, timeMs: now });
          continue;
        }

        const moveDist = aspectDist(prevEntry.pos, tip, aspect);
        // Keep prev fresh between 30Hz landmark updates
        if (moveDist < 0.0005) continue;

        const dtMove = Math.max(0.014, (now - prevEntry.timeMs) / 1000);
        const prevPos = prevEntry.pos;
        this.prevFingertips.set(tipKey, { pos: { ...tip }, timeMs: now });

        // Only play if this fingertip is actually open (showing a dot)
        // and not currently locked into pinching/drawing (for tips 0,1,2)
        if (!hand.extendedFingers[tipIdx]) continue;
        // A hand that is creating a string (or any hand during 2-hand creation) triggers ONLY creation
        if (hand.isPinching || hand.pinchCharge > 0.5 || this.twoHandDraft) continue;

        // Ignore wild single-frame teleports
        if (moveDist > 0.48) continue;

        const speed = moveDist / dtMove;
        const velocity = Math.max(0.24, Math.min(1.0, (speed - 0.12) / 2.2 + 0.24));

        for (const s of this.strings) {
          // PER-FINGERTIP cooldown so multiple open fingers crossing the same string ALL play!
          // Never pluck a string whose endpoint is currently being grabbed/stretched by the other hand
          if (s.grabbedEndpoint) continue;
          const cdKey = `${tipKey}:${s.id}`;
          const lastHit = this.pluckCooldowns.get(cdKey) ?? 0;
          if (now - lastHit < 105) continue;

          const hit = segmentIntersect(prevPos, tip, s.p1, s.p2);
          if (!hit) continue;

          this.pluckCooldowns.set(cdKey, now);
          this.triggerPluck(s, hit.u, velocity, sympatheticResonance);
        }
      }
    }

    // Clean up disappeared hands
    for (const key of Array.from(this.drafts.keys())) {
      if (!activeHandKeys.has(key)) {
        this.releaseHandPinch(key, scaleId, aspect, sympatheticResonance);
      }
    }
    for (const key of Array.from(this.grabs.keys())) {
      if (!activeHandKeys.has(key)) {
        this.releaseHandPinch(key, scaleId, aspect, sympatheticResonance);
      }
    }
    for (const tipKey of Array.from(this.prevFingertips.keys())) {
      if (!activeTipKeys.has(tipKey)) {
        this.prevFingertips.delete(tipKey);
      }
    }
  }

  private releaseHandPinch(
    handKey: string,
    scaleId: ScaleId,
    aspect: number,
    sympatheticResonance: boolean
  ): void {
    const grab = this.grabs.get(handKey);
    if (grab) {
      const target = this.getStringById(grab.stringId);
      if (target) {
        target.grabbedEndpoint = null;
        const newLen = aspectDist(target.p1, target.p2, aspect);
        // Settle new base pitch to the stretched length
        const pitch = lengthToMidi(newLen, scaleId, true);
        target.midi = pitch.midi;
        target.baseFreq = pitch.freq;
        target.currentFreq = pitch.freq;
        target.bendCents = 0;
        target.noteName = pitch.noteName;
      }
      this.grabs.delete(handKey);
    }

    const draft = this.drafts.get(handKey);
    if (draft) {
      const len = aspectDist(draft.p1, draft.p2, aspect);
      if (len >= 0.105) {
        const created = this.addString(draft.p1, draft.p2, scaleId, aspect);
        this.triggerPluck(created, 0.5, 0.48, sympatheticResonance);
      }
      this.drafts.delete(handKey);
    }
  }

  public findNearestEndpoint(
    point: Vec2,
    aspect: number,
    threshold = 0.055
  ): { string: AirStringModel; endpoint: 1 | 2 } | null {
    let best: { string: AirStringModel; endpoint: 1 | 2 } | null = null;
    let bestDist = threshold;
    for (const s of this.strings) {
      const d1 = aspectDist(point, s.p1, aspect);
      if (d1 < bestDist) {
        bestDist = d1;
        best = { string: s, endpoint: 1 };
      }
      const d2 = aspectDist(point, s.p2, aspect);
      if (d2 < bestDist) {
        bestDist = d2;
        best = { string: s, endpoint: 2 };
      }
    }
    return best;
  }

  /**
   * Mouse / Touch crossing pluck helper
   */
  public checkPointerPluck(
    prev: Vec2,
    curr: Vec2,
    aspect: number,
    dtSec: number,
    sympatheticResonance: boolean
  ): void {
    const now = performance.now();
    const dist = aspectDist(prev, curr, aspect);
    if (dist < 0.002) return;
    const speed = dist / Math.max(0.008, dtSec);
    const velocity = Math.max(0.22, Math.min(1.0, (speed - 0.15) / 2.4 + 0.28));

    for (const s of this.strings) {
      const cdKey = `mouse:${s.id}`;
      const lastHit = this.pluckCooldowns.get(cdKey) ?? 0;
      if (now - lastHit < 90) continue;

      const hit = segmentIntersect(prev, curr, s.p1, s.p2);
      if (hit) {
        this.pluckCooldowns.set(cdKey, now);
        this.triggerPluck(s, hit.u, velocity, sympatheticResonance);
      }
    }
  }

  /**
   * Advances damped standing-wave physics for all strings at 60fps.
   */
  public stepPhysics(dtSec: number): void {
    const dt = Math.min(0.05, dtSec);
    for (const s of this.strings) {
      // Visual wave oscillation frequency scales musically with pitch
      const visOmega = 24 + (s.midi - 48) * 0.55;
      s.phases[0] += visOmega * dt;
      s.phases[1] += visOmega * 2.02 * dt;
      s.phases[2] += visOmega * 3.05 * dt;

      // Exponential harmonic damping (higher harmonics decay faster, just like real strings!)
      s.modes[0] *= Math.exp(-2.3 * dt);
      s.modes[1] *= Math.exp(-4.4 * dt);
      s.modes[2] *= Math.exp(-7.2 * dt);

      if (s.modes[0] < 0.002) s.modes[0] = 0;
      if (s.modes[1] < 0.002) s.modes[1] = 0;
      if (s.modes[2] < 0.002) s.modes[2] = 0;

      s.energy *= Math.exp(-2.1 * dt);
      if (s.energy < 0.003) s.energy = 0;

      s.muteFlash *= Math.exp(-6.0 * dt);
      if (s.muteFlash < 0.005) s.muteFlash = 0;

      if (s.activeVoice && !s.activeVoice.isAlive()) {
        s.activeVoice = null;
      }
    }
  }

  public retuneAllToScale(scaleId: ScaleId, aspect: number): void {
    for (const s of this.strings) {
      const len = aspectDist(s.p1, s.p2, aspect);
      const pitch = lengthToMidi(len, scaleId, true);
      s.midi = pitch.midi;
      s.baseFreq = pitch.freq;
      s.currentFreq = pitch.freq;
      s.bendCents = 0;
      s.noteName = pitch.noteName;
    }
  }
}

export function getInstrumentLabel(id: InstrumentId): string {
  switch (id) {
    case 'grand-piano':
      return 'Grand Piano';
    case 'concert-harp':
      return 'Concert Harp';
    case 'rhodes':
      return 'Warm Rhodes';
    case 'cello':
      return 'Bowed Cello';
    case 'nylon-guitar':
      return 'Nylon Guitar';
    case 'ethereal-pad':
      return 'Ethereal Pad';
    case 'kalimba':
      return 'Kalimba';
  }
}
