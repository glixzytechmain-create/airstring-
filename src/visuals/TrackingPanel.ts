import type { TrackedHand } from '../types';
import { FINGER_COLORS, HAND_CONNECTIONS } from './Renderer';

const FINGER_CHAINS: number[][] = [
  [1, 2, 3, 4],
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20],
];
const PALM_LINKS: Array<[number, number]> = HAND_CONNECTIONS.filter(([a, b]) => {
  const inChain = FINGER_CHAINS.some((c) => c.includes(a) && c.includes(b));
  return !inChain;
});

const FINGER_NAMES = ['THUMB', 'INDEX', 'MIDDLE', 'RING', 'PINKY'];

/**
 * Bottom-right live tracking monitor: mirrored camera, colored hand skeleton,
 * which fingers the engine considers OPEN, and the current gesture per hand.
 */
export class TrackingPanel {
  private ctx: CanvasRenderingContext2D;
  private cssW = 248;
  private cssH = 155;
  private lastDrawMs = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  public resize(stageAspect: number): void {
    const aspect = Math.max(0.6, Math.min(2.4, stageAspect));
    this.cssH = Math.round(this.cssW / aspect);
    const scale = 2;
    this.canvas.style.width = `${this.cssW}px`;
    this.canvas.style.height = `${this.cssH}px`;
    this.canvas.width = this.cssW * scale;
    this.canvas.height = this.cssH * scale;
    this.ctx.setTransform(scale, 0, 0, scale, 0, 0);
  }

  public draw(
    video: HTMLVideoElement | null,
    hands: TrackedHand[],
    fps: number,
    mode: string,
    nowMs: number
  ): void {
    if (nowMs - this.lastDrawMs < 28) return;
    this.lastDrawMs = nowMs;

    const ctx = this.ctx;
    const W = this.cssW;
    const H = this.cssH;

    ctx.fillStyle = '#0b0b0d';
    ctx.fillRect(0, 0, W, H);

    if (video && video.readyState >= 2 && video.videoWidth > 0) {
      const va = video.videoWidth / video.videoHeight;
      const ca = W / H;
      let dw = W;
      let dh = H;
      let ox = 0;
      let oy = 0;
      if (va > ca) {
        dh = H;
        dw = H * va;
        ox = (W - dw) / 2;
      } else {
        dw = W;
        dh = W / va;
        oy = (H - dh) / 2;
      }
      ctx.save();
      ctx.translate(W, 0);
      ctx.scale(-1, 1);
      ctx.globalAlpha = 0.5;
      ctx.drawImage(video, ox, oy, dw, dh);
      ctx.restore();
    }

    // Header
    ctx.font = '600 9px "JetBrains Mono", monospace';
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(244,243,239,0.85)';
    ctx.textAlign = 'left';
    ctx.fillText('LIVE TRACKING', 8, 7);
    ctx.fillStyle = hands.length > 0 ? '#34d399' : 'rgba(244,243,239,0.4)';
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(fps)} Hz · ${mode.toUpperCase()}`, W - 8, 7);

    if (hands.length === 0) {
      ctx.fillStyle = 'rgba(244,243,239,0.4)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('NO HAND IN VIEW', W / 2, H / 2);
    }

    const labels: string[] = [];

    for (const hand of hands) {
      const lm = hand.landmarks;
      if (!lm || lm.length < 21) continue;

      // Palm outline
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(244,243,239,0.28)';
      ctx.beginPath();
      for (const [a, b] of PALM_LINKS) {
        ctx.moveTo(lm[a].x * W, lm[a].y * H);
        ctx.lineTo(lm[b].x * W, lm[b].y * H);
      }
      ctx.stroke();

      // Fingers: colored when OPEN, dim when closed
      let openCount = 0;
      FINGER_CHAINS.forEach((chain, fi) => {
        const open = hand.extendedFingers[fi];
        if (open) openCount++;
        const base = FINGER_COLORS[fi].trail;
        ctx.strokeStyle = open ? `rgba(${base}, 0.95)` : 'rgba(244,243,239,0.2)';
        ctx.lineWidth = open ? 2 : 1;
        ctx.beginPath();
        ctx.moveTo(lm[chain[0]].x * W, lm[chain[0]].y * H);
        for (let k = 1; k < chain.length; k++) {
          ctx.lineTo(lm[chain[k]].x * W, lm[chain[k]].y * H);
        }
        ctx.stroke();

        const tip = lm[chain[chain.length - 1]];
        if (open) {
          ctx.fillStyle = `rgba(${base}, 1)`;
          ctx.beginPath();
          ctx.arc(tip.x * W, tip.y * H, 3, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.strokeStyle = 'rgba(244,243,239,0.3)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(tip.x * W, tip.y * H, 2, 0, Math.PI * 2);
          ctx.stroke();
        }
      });

      const creating = hand.isPinching || hand.pinchCharge > 0.35;
      let state = `PLAY · ${openCount} OPEN`;
      if (creating) state = hand.isPinching ? 'CREATING' : 'PINCH…';
      else if (hand.isScissorReady) state = 'SNIP READY';
      else if (hand.isOpenPalm) state = 'MUTE';
      else if (openCount === 0) state = 'FIST';
      const openNames = FINGER_NAMES.filter((_, i) => hand.extendedFingers[i])
        .map((n) => n[0])
        .join('');
      labels.push(`${hand.handedness[0]}  ${state}${!creating && openNames ? '  ' + openNames : ''}`);
    }

    // Bottom readout strip
    if (labels.length > 0) {
      const lineH = 12;
      const stripH = labels.length * lineH + 6;
      ctx.fillStyle = 'rgba(9,9,11,0.78)';
      ctx.fillRect(0, H - stripH, W, stripH);
      ctx.font = '500 9px "JetBrains Mono", monospace';
      ctx.fillStyle = '#f4f3ef';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      labels.forEach((t, i) => ctx.fillText(t, 8, H - stripH + 4 + i * lineH));
    }
  }
}
