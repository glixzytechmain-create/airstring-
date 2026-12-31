import type {
  AirStringModel,
  DraftString,
  ShockwaveRing,
  SparkParticle,
  ThemeId,
  TrackedHand,
  Vec2,
} from '../types';

interface ThemePalette {
  stringCore: string;
  stringGlow: string;
  stringOuter: string;
  anchorGlow: string;
  sparkHueBase: number;
  sparkHueRange: number;
  shockwaveColor: string;
  reticleColor: string;
  badgeBg: string;
  badgeBorder: string;
}

const THEMES: Record<ThemeId, ThemePalette> = {
  // Handcrafted Optical Studio Ivory: crisp warm white-champagne beams + signal-orange sparks
  ivory: {
    stringCore: '#fffef9',
    stringGlow: 'rgba(245, 238, 220, 0.92)',
    stringOuter: 'rgba(245, 184, 65, 0.42)',
    anchorGlow: 'rgba(255, 248, 230, 0.95)',
    sparkHueBase: 18,
    sparkHueRange: 22,
    shockwaveColor: 'rgba(255, 112, 54, 0.85)',
    reticleColor: 'rgba(245, 184, 65, 0.92)',
    badgeBg: 'rgba(14, 14, 16, 0.82)',
    badgeBorder: 'rgba(245, 238, 220, 0.28)',
  },
  // Braun / TE Signal Amber: molten vermilion-gold strings
  amber: {
    stringCore: '#fffbeb',
    stringGlow: 'rgba(255, 168, 60, 0.95)',
    stringOuter: 'rgba(255, 77, 28, 0.5)',
    anchorGlow: 'rgba(254, 243, 199, 0.95)',
    sparkHueBase: 12,
    sparkHueRange: 24,
    shockwaveColor: 'rgba(255, 92, 42, 0.9)',
    reticleColor: 'rgba(255, 168, 60, 0.92)',
    badgeBg: 'rgba(18, 14, 12, 0.84)',
    badgeBorder: 'rgba(255, 140, 56, 0.36)',
  },
  // Oscilloscope Phosphor Mint: clean analog CRT emerald-mint
  phosphor: {
    stringCore: '#ecfdf5',
    stringGlow: 'rgba(74, 222, 128, 0.92)',
    stringOuter: 'rgba(16, 185, 129, 0.46)',
    anchorGlow: 'rgba(187, 247, 208, 0.95)',
    sparkHueBase: 148,
    sparkHueRange: 26,
    shockwaveColor: 'rgba(74, 222, 128, 0.85)',
    reticleColor: 'rgba(74, 222, 128, 0.9)',
    badgeBg: 'rgba(10, 18, 14, 0.84)',
    badgeBorder: 'rgba(74, 222, 128, 0.34)',
  },
  // Glacier Cyan: crisp architectural ice-blue beams
  glacier: {
    stringCore: '#f0f9ff',
    stringGlow: 'rgba(125, 211, 252, 0.94)',
    stringOuter: 'rgba(14, 165, 233, 0.48)',
    anchorGlow: 'rgba(224, 242, 254, 0.95)',
    sparkHueBase: 196,
    sparkHueRange: 24,
    shockwaveColor: 'rgba(56, 189, 248, 0.88)',
    reticleColor: 'rgba(125, 211, 252, 0.92)',
    badgeBg: 'rgba(10, 16, 22, 0.84)',
    badgeBorder: 'rgba(125, 211, 252, 0.34)',
  },
};

export const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

export interface RenderState {
  video: HTMLVideoElement | null;
  hasWebcam: boolean;
  strings: AirStringModel[];
  drafts: DraftString[];
  hands: TrackedHand[];
  theme: ThemeId;
  webcamDim: number;
  showSkeleton: boolean;
  showLabels: boolean;
  pointerPos: Vec2 | null;
  pointerActive: boolean;
  nowMs: number;
  dtSec: number;
}

export const FINGER_COLORS: Array<{ core: string; glow: string; trail: string }> = [
  { core: '#fff7ed', glow: 'rgba(251, 146, 60, 0.9)', trail: '251, 146, 60' },  // Thumb: Amber Orange
  { core: '#f0f9ff', glow: 'rgba(56, 189, 248, 0.92)', trail: '56, 189, 248' }, // Index: Electric Cyan
  { core: '#ecfdf5', glow: 'rgba(52, 211, 153, 0.92)', trail: '52, 211, 153' }, // Middle: Neon Mint
  { core: '#fefce8', glow: 'rgba(250, 204, 21, 0.9)', trail: '250, 204, 21' },  // Ring: Solar Gold
  { core: '#fff1f2', glow: 'rgba(251, 113, 133, 0.92)', trail: '251, 113, 133' }, // Pinky: Coral Rose
];

export class Renderer {
  private sparks: SparkParticle[] = [];
  private shockwaves: ShockwaveRing[] = [];
  private tipTrails = new Map<string, Array<{ x: number; y: number; t: number }>>();

  public spawnSnipFX(point: Vec2, width: number, height: number): void {
    const px = point.x * width;
    const py = point.y * height;
    this.shockwaves.push({
      x: px,
      y: py,
      radius: 4,
      maxRadius: 56,
      life: 1,
      maxLife: 0.36,
      color: 'rgba(248, 113, 113, 0.95)',
      lineWidth: 2.8,
    });
    for (let i = 0; i < 20; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 90 + Math.random() * 210;
      const maxLife = 0.28 + Math.random() * 0.32;
      this.sparks.push({
        x: px,
        y: py,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: maxLife,
        maxLife,
        size: 1.8 + Math.random() * 2.4,
        hue: 350 + (Math.random() - 0.5) * 24,
        sat: 95,
        light: 66,
      });
    }
  }

  public spawnPluckFX(point: Vec2, velocity: number, themeId: ThemeId, width: number, height: number): void {
    const theme = THEMES[themeId];
    const px = point.x * width;
    const py = point.y * height;

    // Expanding circular shockwave rings (double ring on strong plucks!)
    this.shockwaves.push({
      x: px,
      y: py,
      radius: 6,
      maxRadius: 48 + velocity * 72,
      life: 1,
      maxLife: 0.48 + velocity * 0.22,
      color: theme.shockwaveColor,
      lineWidth: 2.2 + velocity * 2.0,
    });

    if (velocity > 0.55) {
      this.shockwaves.push({
        x: px,
        y: py,
        radius: 3,
        maxRadius: 28 + velocity * 42,
        life: 1,
        maxLife: 0.34,
        color: '#ffffff',
        lineWidth: 1.5,
      });
    }

    // Warm orange-gold / theme spark burst
    const count = Math.floor(12 + velocity * 22);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (65 + Math.random() * 220) * (0.55 + velocity * 0.85);
      const maxLife = 0.35 + Math.random() * 0.48;
      this.sparks.push({
        x: px,
        y: py,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 25,
        life: maxLife,
        maxLife,
        size: 1.4 + Math.random() * 2.8,
        hue: theme.sparkHueBase + (Math.random() - 0.5) * theme.sparkHueRange,
        sat: 95,
        light: 62 + Math.random() * 28,
      });
    }
  }

  public render(ctx: CanvasRenderingContext2D, width: number, height: number, state: RenderState): void {
    const theme = THEMES[state.theme];
    const { dtSec, nowMs } = state;

    // 1. Background / Mirrored Webcam Feed
    ctx.save();
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, width, height);

    if (state.hasWebcam && state.video && state.video.readyState >= 2) {
      this.drawCoverVideoMirrored(ctx, state.video, width, height);
      const dim = Math.max(0.15, Math.min(0.92, state.webcamDim));
      ctx.fillStyle = `rgba(9, 9, 11, ${dim})`;
      ctx.fillRect(0, 0, width, height);
    } else {
      // Matte dark architectural studio backdrop when webcam is off
      const bgGrad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.45,
        width * 0.04,
        width * 0.5,
        height * 0.5,
        width * 0.72
      );
      bgGrad.addColorStop(0, '#18181b');
      bgGrad.addColorStop(0.6, '#0e0e11');
      bgGrad.addColorStop(1, '#070709');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, width, height);
    }

    // Subtle edge vignette
    const vig = ctx.createRadialGradient(
      width * 0.5,
      height * 0.5,
      Math.min(width, height) * 0.38,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.74
    );
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, 'rgba(0, 0, 0, 0.55)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();

    // 2. Anchored Light Strings (zero floating bubbles!)
    for (const s of state.strings) {
      this.drawAirString(ctx, s, width, height, theme, state.showLabels, nowMs);
    }

    // 3. Hands NOT currently creating a string: drawn UNDER the live draft so they never interfere with it
    const hasStrings = state.strings.length > 0;
    const twoHandCreating = state.drafts.some((d) => d.isTwoHand);
    const isCreating = (h: TrackedHand): boolean =>
      twoHandCreating || h.isPinching || h.pinchCharge > 0.35;
    for (const hand of state.hands) {
      if (!isCreating(hand)) {
        this.drawHand(ctx, hand, width, height, theme, state.showSkeleton, hasStrings, false, nowMs);
      }
    }

    // 4. Draft Strings currently being pinched/drawn
    for (const d of state.drafts) {
      this.drawDraftString(ctx, d, width, height, theme, nowMs);
    }

    // 5. Shockwave Rings & Sparks
    this.updateAndDrawShockwaves(ctx, dtSec);
    this.updateAndDrawSparks(ctx, dtSec);

    // 6. Creating hands: ONLY the creation reticle (zero trails, zero extra fingertip dots)
    for (const hand of state.hands) {
      if (isCreating(hand)) {
        this.drawHand(ctx, hand, width, height, theme, state.showSkeleton, hasStrings, true, nowMs);
      }
    }

    // 7. Mouse / Touch luminous cursor orb when no hands or pointer active
    if (state.pointerPos && (state.pointerActive || !state.hasWebcam)) {
      this.drawLuminousOrb(
        ctx,
        state.pointerPos.x * width,
        state.pointerPos.y * height,
        state.pointerActive ? 9 : 6,
        state.pointerActive
      );
    }
  }

  private drawCoverVideoMirrored(
    ctx: CanvasRenderingContext2D,
    video: HTMLVideoElement,
    width: number,
    height: number
  ): void {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh) return;

    const canvasAspect = width / height;
    const videoAspect = vw / vh;
    let drawW = width;
    let drawH = height;
    let offsetX = 0;
    let offsetY = 0;

    if (videoAspect > canvasAspect) {
      drawH = height;
      drawW = height * videoAspect;
      offsetX = (width - drawW) * 0.5;
    } else {
      drawW = width;
      drawH = width / videoAspect;
      offsetY = (height - drawH) * 0.5;
    }

    ctx.save();
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, offsetX, offsetY, drawW, drawH);
    ctx.restore();
  }

  private drawAirString(
    ctx: CanvasRenderingContext2D,
    s: AirStringModel,
    width: number,
    height: number,
    theme: ThemePalette,
    showLabels: boolean,
    nowMs: number
  ): void {
    const x1 = s.p1.x * width;
    const y1 = s.p1.y * height;
    const x2 = s.p2.x * width;
    const y2 = s.p2.y * height;

    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.max(1, Math.hypot(dx, dy));
    // Unit normal perpendicular to string
    const nx = -dy / len;
    const ny = dx / len;

    // Entrance fade-in
    const age = Math.min(1, (nowMs - s.createdAt) / 260);
    const maxAmp = Math.min(34, len * 0.14);

    // Sample standing-wave curve (24 segments is visually identical & 2x faster)
    const segments = 24;
    const points: Array<{ x: number; y: number }> = [];
    for (let i = 0; i <= segments; i++) {
      const u = i / segments;
      const disp =
        (s.modes[0] * Math.sin(Math.PI * u) * Math.sin(s.phases[0]) +
          s.modes[1] * Math.sin(2 * Math.PI * u) * Math.sin(s.phases[1]) +
          s.modes[2] * Math.sin(3 * Math.PI * u) * Math.sin(s.phases[2])) *
        maxAmp;

      points.push({
        x: x1 + dx * u + nx * disp,
        y: y1 + dy * u + ny * disp,
      });
    }

    ctx.save();
    ctx.globalAlpha = age;
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const tracePath = () => {
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) {
        ctx.lineTo(points[i].x, points[i].y);
      }
    };

    // Ultra-fast zero-shadowBlur layered glow passes (10x faster on Retina displays!)
    // Pass 1: Soft wide ambient aura
    tracePath();
    ctx.globalAlpha = age * (0.18 + s.energy * 0.16);
    ctx.strokeStyle = s.muteFlash > 0.1 ? 'rgba(96, 165, 250, 0.8)' : theme.stringOuter;
    ctx.lineWidth = 20 + s.energy * 16;
    ctx.stroke();

    // Pass 2: Mid bloom
    tracePath();
    ctx.globalAlpha = age * (0.45 + s.energy * 0.25);
    ctx.strokeStyle = s.muteFlash > 0.1 ? 'rgba(96, 165, 250, 0.9)' : theme.stringOuter;
    ctx.lineWidth = 9 + s.energy * 7;
    ctx.stroke();

    // Pass 3: Luminous halo (shifts warm amber-gold when freshly plucked!)
    tracePath();
    ctx.globalAlpha = age * 0.95;
    if (s.energy > 0.35) {
      const warmMix = Math.min(1, (s.energy - 0.35) * 1.1);
      ctx.strokeStyle = `rgba(255, ${Math.round(220 - warmMix * 35)}, ${Math.round(
        255 - warmMix * 115
      )}, 0.95)`;
    } else {
      ctx.strokeStyle = theme.stringGlow;
    }
    ctx.lineWidth = 3.8 + s.energy * 2.8;
    ctx.stroke();

    // Pass 4: White-hot laser core
    tracePath();
    ctx.globalAlpha = age;
    ctx.strokeStyle = theme.stringCore;
    ctx.lineWidth = 1.6 + s.energy * 1.0;
    ctx.stroke();

    // Glowing endpoint anchor nodes
    this.drawAnchorNode(ctx, x1, y1, theme, s.grabbedEndpoint === 1, s.energy);
    this.drawAnchorNode(ctx, x2, y2, theme, s.grabbedEndpoint === 2, s.energy);

    ctx.restore();

    // Floating note label above string midpoint
    if (showLabels) {
      const midX = (x1 + x2) * 0.5;
      const midY = (y1 + y2) * 0.5;
      // Offset label slightly upward/perpendicular
      const labelX = midX + (Math.abs(ny) > 0.4 ? 0 : nx * 20);
      const labelY = midY - (Math.abs(ny) > 0.4 ? 18 : 14);

      const bendText =
        Math.abs(s.bendCents) >= 15
          ? ` ${s.bendCents > 0 ? '+' : ''}${Math.round(s.bendCents / 10) * 10}c`
          : '';
      const text = `${s.noteName}${bendText}`;

      ctx.save();
      ctx.font = '600 12px "Inter", system-ui, -apple-system, sans-serif';
      const metrics = ctx.measureText(text);
      const padX = 8;
      const pillW = metrics.width + padX * 2;
      const pillH = 22;

      ctx.fillStyle = theme.badgeBg;
      ctx.strokeStyle = s.energy > 0.3 ? 'rgba(255, 210, 140, 0.85)' : theme.badgeBorder;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(labelX - pillW / 2, labelY - pillH / 2, pillW, pillH, 999);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = s.energy > 0.3 ? '#fff3d6' : 'rgba(244, 244, 255, 0.92)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, labelX, labelY + 0.5);
      ctx.restore();
    }
  }

  private drawAnchorNode(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    theme: ThemePalette,
    isGrabbed: boolean,
    energy: number
  ): void {
    const r = (isGrabbed ? 11 : 6.5) + energy * 3.5;
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r * 2.2);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.32, isGrabbed ? 'rgba(255, 196, 120, 0.95)' : theme.anchorGlow);
    grad.addColorStop(1, 'rgba(0,0,0,0)');

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r * 2.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(x, y, isGrabbed ? 4.5 : 2.8, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawDraftString(
    ctx: CanvasRenderingContext2D,
    d: DraftString,
    width: number,
    height: number,
    theme: ThemePalette,
    nowMs: number
  ): void {
    const x1 = d.p1.x * width;
    const y1 = d.p1.y * height;
    const x2 = d.p2.x * width;
    const y2 = d.p2.y * height;
    const len = Math.hypot(x2 - x1, y2 - y1);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.setLineDash([7, 7]);
    ctx.lineDashOffset = -(nowMs * 0.04);

    ctx.strokeStyle = theme.stringGlow;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    ctx.setLineDash([]);
    this.drawAnchorNode(ctx, x1, y1, theme, true, 0.6);
    this.drawAnchorNode(ctx, x2, y2, theme, true, 0.6);
    ctx.restore();

    if (len > 28) {
      const midX = (x1 + x2) * 0.5;
      const midY = (y1 + y2) * 0.5 - 22;
      const text = `${d.noteName} · ${Math.round(d.freq)} Hz`;
      ctx.save();
      ctx.font = '600 13px "Inter", system-ui, sans-serif';
      const w = ctx.measureText(text).width + 18;
      ctx.fillStyle = 'rgba(15, 14, 34, 0.85)';
      ctx.strokeStyle = theme.reticleColor;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(midX - w / 2, midY - 13, w, 26, 999);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, midX, midY);
      ctx.restore();
    }
  }

  private drawHand(
    ctx: CanvasRenderingContext2D,
    hand: TrackedHand,
    width: number,
    height: number,
    theme: ThemePalette,
    showSkeleton: boolean,
    hasStrings: boolean,
    creating: boolean,
    nowMs: number
  ): void {
    // Optional faint futuristic hand skeleton
    if (showSkeleton) {
      ctx.save();
      ctx.strokeStyle = 'rgba(216, 224, 255, 0.22)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        const la = hand.landmarks[a];
        const lb = hand.landmarks[b];
        if (!la || !lb) continue;
        ctx.moveTo(la.x * width, la.y * height);
        ctx.lineTo(lb.x * width, lb.y * height);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Show colored luminous orbs + ultra-fast neon motion trails on genuinely open fingers!
    // When creating/pinching a string, suppress ALL finger trails & non-pinch orbs on that hand.
    const isCreatingString = creating;
    const trailMaxAge = 160;
    const maxTrailPts = 12;
    hand.fingertips.forEach((tip, i) => {
      const isPinchFinger = false; // creating hands show NO fingertip dots at all
      const isOpen = !isCreatingString && hand.extendedFingers[i];
      const key = `${hand.handedness}-${hand.id}-${i}`;
      const fc = FINGER_COLORS[i] ?? FINGER_COLORS[1];

      if (isCreatingString || !isOpen) {
        this.tipTrails.delete(key);
      }

      if (!isOpen && !isPinchFinger) {
        return;
      }

      const px = tip.x * width;
      const py = tip.y * height;

      if (!isCreatingString) {
        let trail = this.tipTrails.get(key);
        if (!trail) {
          trail = [];
          this.tipTrails.set(key, trail);
        }

        // Reset trail on sudden jump so we never draw wild cross-screen streaks
        const lastPt = trail[trail.length - 1];
        if (lastPt && Math.hypot(px - lastPt.x, py - lastPt.y) > width * 0.22) {
          trail.length = 0;
        }

        trail.push({ x: px, y: py, t: nowMs });
        while (trail.length > 0 && (nowMs - trail[0].t > trailMaxAge || trail.length > maxTrailPts)) {
          trail.shift();
        }

        // Single save/restore fast neon trail
        if (trail.length >= 2) {
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          for (let k = 1; k < trail.length; k++) {
            const p0 = trail[k - 1];
            const p1 = trail[k];
            const frac = k / (trail.length - 1);
            ctx.strokeStyle = `rgba(${fc.trail}, ${frac * 0.58})`;
            ctx.lineWidth = 1.4 + frac * 5.6;
            ctx.beginPath();
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p1.x, p1.y);
            ctx.stroke();
          }
          ctx.restore();
        }
      }

      const radius = isPinchFinger ? 8.0 : 6.6;
      this.drawLuminousOrb(ctx, px, py, radius, isPinchFinger, fc.trail);
    });

    // Signature radial reticle dial + hold-charge arc around pinching hand
    if (hand.pinchCharge > 0.08 || hand.isPinching) {
      const cx = hand.pinchCenter.x * width;
      const cy = hand.pinchCenter.y * height;
      const radius = 24 + (1 - hand.pinchCharge) * 14;
      const alpha = hand.isPinching ? 0.95 : Math.min(0.85, hand.pinchCharge * 1.1);

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.translate(cx, cy);

      // Hold-to-lock progress arc (shows exact moment draw-mode engages!)
      if (!hand.isPinching && hand.pinchCharge > 0.08) {
        ctx.strokeStyle = 'rgba(255, 210, 150, 0.95)';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(0, 0, radius + 5, -Math.PI / 2, -Math.PI / 2 + hand.pinchCharge * Math.PI * 2);
        ctx.stroke();
      }

      ctx.rotate(nowMs * 0.0014);

      // Outer luminous ring
      ctx.strokeStyle = hand.isPinching ? 'rgba(255, 210, 150, 0.92)' : theme.reticleColor;
      ctx.lineWidth = hand.isPinching ? 2 : 1.3;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.stroke();

      // Radial spoke tick marks
      const ticks = 16;
      for (let i = 0; i < ticks; i++) {
        const ang = (i / ticks) * Math.PI * 2;
        const inner = i % 4 === 0 ? radius - 7 : radius - 4;
        ctx.beginPath();
        ctx.moveTo(Math.cos(ang) * inner, Math.sin(ang) * inner);
        ctx.lineTo(Math.cos(ang) * (radius + 2), Math.sin(ang) * (radius + 2));
        ctx.stroke();
      }
      ctx.restore();
    }

    // A creating hand shows ONLY its reticle: no scissor ring, no palm halo
    if (creating) return;

    // Scissor-Snip targeting indicator when holding V-pose (Index+Middle open, Ring+Pinky closed)
    if (hand.isScissorReady) {
      const sx = hand.scissorCenter.x * width;
      const sy = hand.scissorCenter.y * height;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = 'rgba(248, 113, 113, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(sx, sy, 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Open Palm Mute cooling halo (only shown when strings exist to mute!)
    if (hand.isOpenPalm && hasStrings) {
      const px = hand.palmCenter.x * width;
      const py = hand.palmCenter.y * height;
      const r = hand.palmRadius * height * 1.1;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const grad = ctx.createRadialGradient(px, py, r * 0.2, px, py, r);
      grad.addColorStop(0, 'rgba(96, 165, 250, 0.22)');
      grad.addColorStop(0.75, 'rgba(147, 197, 253, 0.14)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(147, 197, 253, 0.55)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.arc(px, py, r * 0.85, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  /**
   * 3D-shaded luminous silver-white metallic orb (warm pink-amber glow when active).
   */
  private drawLuminousOrb(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    activeWarm: boolean,
    colorRgb = '226, 232, 255'
  ): void {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // Outer ambient glow
    const glow = ctx.createRadialGradient(x, y, 0, x, y, radius * 3.1);
    if (activeWarm) {
      glow.addColorStop(0, 'rgba(255, 200, 150, 0.92)');
      glow.addColorStop(0.45, 'rgba(251, 146, 60, 0.42)');
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    } else {
      glow.addColorStop(0, `rgba(${colorRgb}, 0.9)`);
      glow.addColorStop(0.45, `rgba(${colorRgb}, 0.32)`);
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    }
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, radius * 3.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 3D specular metallic sphere
    ctx.save();
    const sphere = ctx.createRadialGradient(
      x - radius * 0.32,
      y - radius * 0.32,
      radius * 0.1,
      x,
      y,
      radius
    );
    if (activeWarm) {
      sphere.addColorStop(0, '#ffffff');
      sphere.addColorStop(0.45, '#fed7aa');
      sphere.addColorStop(1, '#f97316');
    } else {
      sphere.addColorStop(0, '#ffffff');
      sphere.addColorStop(0.55, `rgba(${colorRgb}, 0.95)`);
      sphere.addColorStop(1, `rgba(${colorRgb}, 0.72)`);
    }
    ctx.fillStyle = sphere;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private updateAndDrawShockwaves(ctx: CanvasRenderingContext2D, dtSec: number): void {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.life -= dtSec / sw.maxLife;
      if (sw.life <= 0) {
        this.shockwaves.splice(i, 1);
        continue;
      }
      const progress = 1 - sw.life;
      const eased = 1 - Math.pow(1 - progress, 3);
      sw.radius = 6 + eased * sw.maxRadius;

      ctx.globalAlpha = Math.max(0, sw.life * 0.9);
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = sw.lineWidth * sw.life;
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private updateAndDrawSparks(ctx: CanvasRenderingContext2D, dtSec: number): void {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.life -= dtSec;
      if (sp.life <= 0) {
        this.sparks.splice(i, 1);
        continue;
      }
      sp.vx *= Math.exp(-3.4 * dtSec);
      sp.vy *= Math.exp(-3.4 * dtSec);
      sp.vy += 120 * dtSec; // gentle gravity
      sp.x += sp.vx * dtSec;
      sp.y += sp.vy * dtSec;

      const alpha = Math.max(0, sp.life / sp.maxLife);
      ctx.fillStyle = `hsla(${sp.hue}, ${sp.sat}%, ${sp.light}%, ${alpha})`;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sp.size * (0.4 + alpha * 0.8), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
