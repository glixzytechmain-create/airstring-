import type { InstrumentId, LoopEvent } from '../types';

export type LooperState = 'idle' | 'recording' | 'playing' | 'overdubbing';

export class Looper {
  private state: LooperState = 'idle';
  private layers: LoopEvent[][] = [];
  private activeLayer: LoopEvent[] = [];
  private loopDurationMs = 0;
  private cycleStartMs = 0;
  private lastCyclePosMs = 0;

  private lastMetronomeBeat = -1;

  public onReplayEvent?: (evt: LoopEvent) => void;
  public onMetronomeBeat?: (accent: boolean) => void;
  public onStateChange?: (state: LooperState, layerCount: number) => void;

  public getState(): LooperState {
    return this.state;
  }

  public getLayerCount(): number {
    return this.layers.length;
  }

  public getProgress(nowMs: number): number {
    if (this.state === 'idle') return 0;
    if (this.state === 'recording') {
      // Visual pulse while establishing first loop length
      return ((nowMs - this.cycleStartMs) % 2000) / 2000;
    }
    if (this.loopDurationMs <= 0) return 0;
    return ((nowMs - this.cycleStartMs) % this.loopDurationMs) / this.loopDurationMs;
  }

  /**
   * Cycles: idle -> recording -> playing -> overdubbing -> playing
   */
  public toggleRecord(nowMs: number): void {
    if (this.state === 'idle') {
      this.state = 'recording';
      this.activeLayer = [];
      this.cycleStartMs = nowMs;
      this.lastCyclePosMs = 0;
      this.lastMetronomeBeat = -1;
      this.onStateChange?.(this.state, this.layers.length);
      return;
    }

    if (this.state === 'recording') {
      const dur = nowMs - this.cycleStartMs;
      if (dur < 400) {
        this.clear();
        return;
      }
      this.loopDurationMs = dur;
      if (this.activeLayer.length > 0) {
        this.layers.push(this.activeLayer);
      }
      this.activeLayer = [];
      this.state = 'playing';
      this.cycleStartMs = nowMs;
      this.lastCyclePosMs = 0;
      this.onStateChange?.(this.state, this.layers.length);
      return;
    }

    if (this.state === 'playing') {
      this.state = 'overdubbing';
      this.activeLayer = [];
      this.onStateChange?.(this.state, this.layers.length);
      return;
    }

    if (this.state === 'overdubbing') {
      if (this.activeLayer.length > 0) {
        this.layers.push(this.activeLayer);
      }
      this.activeLayer = [];
      this.state = 'playing';
      this.onStateChange?.(this.state, this.layers.length);
    }
  }

  public recordNote(
    nowMs: number,
    stringId: string,
    midi: number,
    freq: number,
    velocity: number,
    pluckT: number,
    pan: number,
    instrument: InstrumentId
  ): void {
    if (this.state !== 'recording' && this.state !== 'overdubbing') return;
    const rawTime = nowMs - this.cycleStartMs;
    const timeMs =
      this.state === 'overdubbing' && this.loopDurationMs > 0
        ? rawTime % this.loopDurationMs
        : rawTime;

    this.activeLayer.push({
      timeMs,
      stringId,
      midi,
      freq,
      velocity,
      pluckT,
      pan,
      instrument,
    });
  }

  public undoLayer(): boolean {
    if (this.layers.length === 0) return false;
    this.layers.pop();
    if (this.layers.length === 0) {
      this.clear();
    } else {
      this.onStateChange?.(this.state, this.layers.length);
    }
    return true;
  }

  public clear(): void {
    this.state = 'idle';
    this.layers = [];
    this.activeLayer = [];
    this.loopDurationMs = 0;
    this.cycleStartMs = 0;
    this.lastCyclePosMs = 0;
    this.lastMetronomeBeat = -1;
    this.onStateChange?.(this.state, 0);
  }

  public tick(nowMs: number, metronomeEnabled: boolean, bpm: number): void {
    // Optional soft metronome while recording/looping
    if (metronomeEnabled && this.state !== 'idle') {
      const beatMs = 60000 / Math.max(40, Math.min(220, bpm));
      const beatIndex = Math.floor((nowMs - this.cycleStartMs) / beatMs);
      if (beatIndex !== this.lastMetronomeBeat && beatIndex >= 0) {
        this.lastMetronomeBeat = beatIndex;
        this.onMetronomeBeat?.(beatIndex % 4 === 0);
      }
    }

    if ((this.state !== 'playing' && this.state !== 'overdubbing') || this.loopDurationMs <= 0) {
      return;
    }

    const posMs = (nowMs - this.cycleStartMs) % this.loopDurationMs;
    const wrapped = posMs < this.lastCyclePosMs;

    for (const layer of this.layers) {
      for (const evt of layer) {
        const shouldFire = wrapped
          ? evt.timeMs >= this.lastCyclePosMs || evt.timeMs < posMs
          : evt.timeMs >= this.lastCyclePosMs && evt.timeMs < posMs;

        if (shouldFire) {
          this.onReplayEvent?.(evt);
        }
      }
    }

    this.lastCyclePosMs = posMs;
  }
}
