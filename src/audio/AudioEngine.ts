import type { ActiveVoiceHandle, InstrumentId } from '../types';
import { midiToFreq } from '../music/scales';

const SALAMANDER_BASE = 'https://tonejs.github.io/audio/salamander/';

const SALAMANDER_ANCHORS: Array<{ midi: number; file: string }> = [
  { midi: 36, file: 'C2.mp3' },
  { midi: 39, file: 'Ds2.mp3' },
  { midi: 42, file: 'Fs2.mp3' },
  { midi: 45, file: 'A2.mp3' },
  { midi: 48, file: 'C3.mp3' },
  { midi: 51, file: 'Ds3.mp3' },
  { midi: 54, file: 'Fs3.mp3' },
  { midi: 57, file: 'A3.mp3' },
  { midi: 60, file: 'C4.mp3' },
  { midi: 63, file: 'Ds4.mp3' },
  { midi: 66, file: 'Fs4.mp3' },
  { midi: 69, file: 'A4.mp3' },
  { midi: 72, file: 'C5.mp3' },
  { midi: 75, file: 'Ds5.mp3' },
  { midi: 78, file: 'Fs5.mp3' },
  { midi: 81, file: 'A5.mp3' },
  { midi: 84, file: 'C6.mp3' },
  { midi: 87, file: 'Ds6.mp3' },
  { midi: 90, file: 'Fs6.mp3' },
  { midi: 93, file: 'A6.mp3' },
  { midi: 96, file: 'C7.mp3' },
];

export interface PluckOptions {
  freq: number;
  velocity: number; // 0.08 .. 1.0
  pluckT: number; // 0 .. 1 along string (0.5 = warm center, edges = bright)
  pan: number; // -1 .. 1
  instrument: InstrumentId;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain!: GainNode;
  private dryGain!: GainNode;
  private reverbNode!: ConvolverNode;
  private reverbWetGain!: GainNode;
  private delayLeft!: DelayNode;
  private delayRight!: DelayNode;
  private delayFeedbackL!: GainNode;
  private delayFeedbackR!: GainNode;
  private delayWetGain!: GainNode;
  private compressor!: DynamicsCompressorNode;
  private recordDest!: MediaStreamAudioDestinationNode;

  private pianoBuffers = new Map<number, AudioBuffer>();
  private loadingStarted = false;
  private loadedCount = 0;
  private onSampleProgress?: (loaded: number, total: number) => void;
  private voiceCounter = 0;

  constructor(onSampleProgress?: (loaded: number, total: number) => void) {
    this.onSampleProgress = onSampleProgress;
  }

  public async init(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -10;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.18;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.92;

      this.dryGain = this.ctx.createGain();
      this.dryGain.gain.value = 0.88;

      // Concert Hall Stereo Convolution Reverb
      this.reverbNode = this.ctx.createConvolver();
      this.reverbNode.buffer = this.createConcertHallIR(this.ctx, 2.9, 2.4);
      this.reverbWetGain = this.ctx.createGain();
      this.reverbWetGain.gain.value = 0.38;

      // Stereo Ping-Pong Delay
      this.delayLeft = this.ctx.createDelay(1.5);
      this.delayRight = this.ctx.createDelay(1.5);
      this.delayLeft.delayTime.value = 0.31;
      this.delayRight.delayTime.value = 0.46;

      this.delayFeedbackL = this.ctx.createGain();
      this.delayFeedbackR = this.ctx.createGain();
      this.delayFeedbackL.gain.value = 0.28;
      this.delayFeedbackR.gain.value = 0.25;

      const delayFilter = this.ctx.createBiquadFilter();
      delayFilter.type = 'lowpass';
      delayFilter.frequency.value = 2800;

      const delayMerger = this.ctx.createChannelMerger(2);
      this.delayWetGain = this.ctx.createGain();
      this.delayWetGain.gain.value = 0.16;

      // Wire Ping-Pong Delay
      this.delayLeft.connect(this.delayFeedbackL);
      this.delayFeedbackL.connect(delayFilter);
      delayFilter.connect(this.delayRight);
      this.delayRight.connect(this.delayFeedbackR);
      this.delayFeedbackR.connect(this.delayLeft);

      this.delayLeft.connect(delayMerger, 0, 0);
      this.delayRight.connect(delayMerger, 0, 1);
      delayMerger.connect(this.delayWetGain);

      // Wire Master Bus
      this.dryGain.connect(this.compressor);
      this.reverbNode.connect(this.reverbWetGain);
      this.reverbWetGain.connect(this.compressor);
      this.delayWetGain.connect(this.compressor);

      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      // MediaStream destination for live video+audio recording
      this.recordDest = this.ctx.createMediaStreamDestination();
      this.masterGain.connect(this.recordDest);
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    if (!this.loadingStarted) {
      this.loadingStarted = true;
      void this.preloadSalamanderPiano();
    }
  }

  public getRecordingStream(): MediaStream | null {
    return this.recordDest ? this.recordDest.stream : null;
  }

  public setReverbMix(mix: number): void {
    if (!this.ctx || !this.reverbWetGain) return;
    const clamped = Math.max(0, Math.min(1, mix));
    this.reverbWetGain.gain.setTargetAtTime(clamped * 0.78, this.ctx.currentTime, 0.04);
  }

  public setDelayMix(mix: number): void {
    if (!this.ctx || !this.delayWetGain) return;
    const clamped = Math.max(0, Math.min(1, mix));
    this.delayWetGain.gain.setTargetAtTime(clamped * 0.55, this.ctx.currentTime, 0.04);
  }

  public isReady(): boolean {
    return !!this.ctx && this.ctx.state === 'running';
  }

  public getPianoSampleStatus(): { loaded: number; total: number } {
    return { loaded: this.loadedCount, total: SALAMANDER_ANCHORS.length };
  }

  /**
   * Procedurally synthesizes a lush stereo concert-hall impulse response.
   */
  private createConcertHallIR(ctx: AudioContext, durationSec: number, decay: number): AudioBuffer {
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * durationSec);
    const buffer = ctx.createBuffer(2, length, rate);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1 - t, decay);
        // Gentle early reflection shimmer + smooth diffuse tail
        const white = Math.random() * 2 - 1;
        // Progressive high-frequency air absorption as tail decays
        const cutoff = 0.25 + 0.65 * (1 - t);
        lp += cutoff * (white - lp);
        const earlyBoost = i < rate * 0.045 ? 1.35 : 1.0;
        data[i] = lp * env * earlyBoost * 0.45;
      }
    }
    return buffer;
  }

  private async preloadSalamanderPiano(): Promise<void> {
    if (!this.ctx) return;
    // Load middle-register octaves first so Runaway / Harp sound real immediately
    const priorityOrder = [
      ...SALAMANDER_ANCHORS.filter((a) => a.midi >= 60 && a.midi <= 88),
      ...SALAMANDER_ANCHORS.filter((a) => a.midi < 60 || a.midi > 88),
    ];

    const concurrency = 4;
    let index = 0;

    const worker = async () => {
      while (index < priorityOrder.length) {
        const item = priorityOrder[index++];
        try {
          const res = await fetch(`${SALAMANDER_BASE}${item.file}`);
          if (!res.ok) continue;
          const arrayBuf = await res.arrayBuffer();
          if (!this.ctx) return;
          const audioBuf = await this.ctx.decodeAudioData(arrayBuf);
          this.pianoBuffers.set(item.midi, audioBuf);
          this.loadedCount++;
          this.onSampleProgress?.(this.loadedCount, SALAMANDER_ANCHORS.length);
        } catch {
          // Offline or blocked — synth piano fallback handles it seamlessly
        }
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  }

  private findNearestPianoSample(targetFreq: number): { buffer: AudioBuffer; sampleFreq: number } | null {
    if (this.pianoBuffers.size === 0) return null;
    const targetMidi = 69 + 12 * Math.log2(targetFreq / 440);
    let bestMidi = -1;
    let bestDist = Infinity;

    for (const midi of this.pianoBuffers.keys()) {
      const dist = Math.abs(midi - targetMidi);
      if (dist < bestDist) {
        bestDist = dist;
        bestMidi = midi;
      }
    }

    if (bestMidi === -1 || bestDist > 14) return null;
    const buffer = this.pianoBuffers.get(bestMidi);
    if (!buffer) return null;
    return { buffer, sampleFreq: midiToFreq(bestMidi) };
  }

  public playMetronomeClick(accent: boolean): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(accent ? 1320 : 880, now);
    gain.gain.setValueAtTime(accent ? 0.14 : 0.075, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  public pluck(opts: PluckOptions): ActiveVoiceHandle | null {
    if (!this.ctx || this.ctx.state !== 'running') return null;

    const { freq, velocity, pluckT, pan, instrument } = opts;
    const clampedVel = Math.max(0.08, Math.min(1, velocity));
    // Edge distance 0 (center = warm) -> 1 (bridge/nut = bright metallic)
    const edgeBrightness = Math.min(1, Math.abs(pluckT - 0.5) * 2);

    const panner = this.ctx.createStereoPanner();
    panner.pan.value = Math.max(-0.85, Math.min(0.85, pan));

    // Route voice to dry + reverb + delay
    panner.connect(this.dryGain);
    panner.connect(this.reverbNode);
    panner.connect(this.delayLeft);

    if (instrument === 'grand-piano') {
      const sample = this.findNearestPianoSample(freq);
      if (sample) {
        return this.playSampledPiano(sample.buffer, sample.sampleFreq, freq, clampedVel, edgeBrightness, panner);
      }
      return this.playSynthPiano(freq, clampedVel, edgeBrightness, panner);
    }

    switch (instrument) {
      case 'concert-harp':
        return this.playConcertHarp(freq, clampedVel, edgeBrightness, panner);
      case 'rhodes':
        return this.playRhodes(freq, clampedVel, edgeBrightness, panner);
      case 'cello':
        return this.playCello(freq, clampedVel, edgeBrightness, panner);
      case 'nylon-guitar':
        return this.playNylonGuitar(freq, clampedVel, edgeBrightness, panner);
      case 'ethereal-pad':
        return this.playEtherealPad(freq, clampedVel, edgeBrightness, panner);
      case 'kalimba':
        return this.playKalimba(freq, clampedVel, edgeBrightness, panner);
      default:
        return this.playSynthPiano(freq, clampedVel, edgeBrightness, panner);
    }
  }

  private playSampledPiano(
    buffer: AudioBuffer,
    sampleFreq: number,
    targetFreq: number,
    velocity: number,
    edgeBrightness: number,
    dest: AudioNode
  ): ActiveVoiceHandle {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const id = `v-${++this.voiceCounter}`;

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.setValueAtTime(targetFreq / sampleFreq, now);

    // Velocity & pluck-position tone shaping
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const cutoff = Math.min(18000, 1800 + velocity * 10500 + edgeBrightness * 4500);
    filter.frequency.setValueAtTime(cutoff, now);

    const gain = ctx.createGain();
    const peak = 0.25 + velocity * 0.72;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 4.4);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    let alive = true;
    src.onended = () => {
      alive = false;
      try {
        src.disconnect();
        filter.disconnect();
        gain.disconnect();
        dest.disconnect();
      } catch {
        // ignore
      }
    };

    src.start(now);
    src.stop(now + 4.6);

    return {
      id,
      setFrequency: (hz: number) => {
        if (!alive || !this.ctx) return;
        const rate = Math.max(0.25, Math.min(4, hz / sampleFreq));
        src.playbackRate.setTargetAtTime(rate, this.ctx.currentTime, 0.025);
      },
      dampen: (rate = 0.14) => {
        if (!alive || !this.ctx) return;
        const t = this.ctx.currentTime;
        gain.gain.cancelScheduledValues(t);
        gain.gain.setTargetAtTime(0.0005, t, rate);
        try {
          src.stop(t + rate * 5);
        } catch {
          // ignore
        }
      },
      stop: () => {
        if (!alive || !this.ctx) return;
        alive = false;
        const t = this.ctx.currentTime;
        gain.gain.cancelScheduledValues(t);
        gain.gain.setTargetAtTime(0.0001, t, 0.03);
        try {
          src.stop(t + 0.15);
        } catch {
          // ignore
        }
      },
      isAlive: () => alive,
    };
  }

  private playSynthPiano(
    freq: number,
    velocity: number,
    edgeBrightness: number,
    dest: AudioNode
  ): ActiveVoiceHandle {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const id = `v-${++this.voiceCounter}`;

    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const startCut = Math.min(14000, freq * (4 + velocity * 7 + edgeBrightness * 4));
    filter.frequency.setValueAtTime(startCut, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(400, freq * 2.1), now + 1.8);

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const osc3 = ctx.createOscillator();
    osc1.type = 'triangle';
    osc2.type = 'sine';
    osc3.type = 'sawtooth';

    osc1.frequency.setValueAtTime(freq, now);
    osc2.frequency.setValueAtTime(freq * 2, now);
    osc3.frequency.setValueAtTime(freq * 1.0015, now);

    const g1 = ctx.createGain();
    const g2 = ctx.createGain();
    const g3 = ctx.createGain();
    g1.gain.value = 0.65;
    g2.gain.value = 0.25 + edgeBrightness * 0.15;
    g3.gain.value = 0.12 * velocity;

    const peak = 0.2 + velocity * 0.52;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(peak * 0.35, now + 0.45);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + 3.4);

    osc1.connect(g1).connect(filter);
    osc2.connect(g2).connect(filter);
    osc3.connect(g3).connect(filter);
    filter.connect(gain).connect(dest);

    let alive = true;
    osc1.onended = () => {
      alive = false;
      try {
        dest.disconnect();
      } catch {
        // ignore
      }
    };

    osc1.start(now);
    osc2.start(now);
    osc3.start(now);
    osc1.stop(now + 3.6);
    osc2.stop(now + 3.6);
    osc3.stop(now + 3.6);

    return this.makeOscVoiceHandle(id, [
      { osc: osc1, mult: 1 },
      { osc: osc2, mult: 2 },
      { osc: osc3, mult: 1.0015 },
    ], gain, () => alive, (v) => { alive = v; });
  }

  private playConcertHarp(
    freq: number,
    velocity: number,
    edgeBrightness: number,
    dest: AudioNode
  ): ActiveVoiceHandle {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const id = `v-${++this.voiceCounter}`;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 1.6;
    filter.frequency.setValueAtTime(Math.min(14000, freq * (6 + edgeBrightness * 5 + velocity * 4)), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(350, freq * 1.8), now + 1.4);

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const osc3 = ctx.createOscillator();
    osc1.type = 'triangle';
    osc2.type = 'sine';
    osc3.type = 'sine';
    osc1.frequency.setValueAtTime(freq, now);
    osc2.frequency.setValueAtTime(freq * 2, now);
    osc3.frequency.setValueAtTime(freq * 3, now);

    const g1 = ctx.createGain();
    const g2 = ctx.createGain();
    const g3 = ctx.createGain();
    g1.gain.value = 0.7;
    g2.gain.value = 0.28;
    g3.gain.value = 0.1 + edgeBrightness * 0.18;

    // Brief finger-pluck transient
    const noiseLen = Math.floor(ctx.sampleRate * 0.018);
    const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < noiseLen; i++) {
      nd[i] = (Math.random() * 2 - 1) * (1 - i / noiseLen);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuf;
    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.16 * velocity;
    noise.connect(noiseGain).connect(filter);
    noise.start(now);

    const gain = ctx.createGain();
    const peak = 0.22 + velocity * 0.56;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + 3.8);

    osc1.connect(g1).connect(filter);
    osc2.connect(g2).connect(filter);
    osc3.connect(g3).connect(filter);
    filter.connect(gain).connect(dest);

    let alive = true;
    osc1.onended = () => {
      alive = false;
      try { dest.disconnect(); } catch { /* ignore */ }
    };

    osc1.start(now);
    osc2.start(now);
    osc3.start(now);
    osc1.stop(now + 4.0);
    osc2.stop(now + 4.0);
    osc3.stop(now + 4.0);

    return this.makeOscVoiceHandle(id, [
      { osc: osc1, mult: 1 },
      { osc: osc2, mult: 2 },
      { osc: osc3, mult: 3 },
    ], gain, () => alive, (v) => { alive = v; });
  }

  private playRhodes(
    freq: number,
    velocity: number,
    edgeBrightness: number,
    dest: AudioNode
  ): ActiveVoiceHandle {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const id = `v-${++this.voiceCounter}`;

    const carrier = ctx.createOscillator();
    const modulator = ctx.createOscillator();
    const tine = ctx.createOscillator();

    carrier.type = 'sine';
    modulator.type = 'sine';
    tine.type = 'sine';

    carrier.frequency.setValueAtTime(freq, now);
    modulator.frequency.setValueAtTime(freq * 2, now);
    tine.frequency.setValueAtTime(freq * 4, now);

    const modGain = ctx.createGain();
    modGain.gain.setValueAtTime(freq * (0.4 + velocity * 1.4 + edgeBrightness * 0.8), now);
    modGain.gain.exponentialRampToValueAtTime(0.01, now + 0.55);

    const tineGain = ctx.createGain();
    tineGain.gain.setValueAtTime(0.08 * velocity, now);
    tineGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.25);

    const gain = ctx.createGain();
    const peak = 0.22 + velocity * 0.48;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + 3.6);

    modulator.connect(modGain).connect(carrier.frequency);
    carrier.connect(gain);
    tine.connect(tineGain).connect(gain);
    gain.connect(dest);

    let alive = true;
    carrier.onended = () => {
      alive = false;
      try { dest.disconnect(); } catch { /* ignore */ }
    };

    carrier.start(now);
    modulator.start(now);
    tine.start(now);
    carrier.stop(now + 3.8);
    modulator.stop(now + 3.8);
    tine.stop(now + 3.8);

    return this.makeOscVoiceHandle(id, [
      { osc: carrier, mult: 1 },
      { osc: modulator, mult: 2 },
      { osc: tine, mult: 4 },
    ], gain, () => alive, (v) => { alive = v; });
  }

  private playCello(
    freq: number,
    velocity: number,
    edgeBrightness: number,
    dest: AudioNode
  ): ActiveVoiceHandle {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const id = `v-${++this.voiceCounter}`;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'sawtooth';
    osc1.frequency.setValueAtTime(freq, now);
    osc2.frequency.setValueAtTime(freq * 1.0035, now);

    // Subtle vibrato LFO
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = 5.4;
    lfoGain.gain.value = freq * 0.006;
    lfo.connect(lfoGain);
    lfoGain.connect(osc1.frequency);
    lfoGain.connect(osc2.frequency);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 2.4;
    filter.frequency.setValueAtTime(freq * 1.5, now);
    filter.frequency.linearRampToValueAtTime(Math.min(7000, freq * (3.5 + velocity * 3 + edgeBrightness * 2)), now + 0.25);
    filter.frequency.exponentialRampToValueAtTime(Math.max(300, freq * 1.8), now + 3.2);

    const gain = ctx.createGain();
    const peak = 0.14 + velocity * 0.34;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.14);
    gain.gain.exponentialRampToValueAtTime(peak * 0.72, now + 1.4);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + 3.8);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain).connect(dest);

    let alive = true;
    osc1.onended = () => {
      alive = false;
      try { dest.disconnect(); } catch { /* ignore */ }
    };

    osc1.start(now);
    osc2.start(now);
    lfo.start(now);
    osc1.stop(now + 4.0);
    osc2.stop(now + 4.0);
    lfo.stop(now + 4.0);

    return this.makeOscVoiceHandle(id, [
      { osc: osc1, mult: 1 },
      { osc: osc2, mult: 1.0035 },
    ], gain, () => alive, (v) => { alive = v; });
  }

  private playNylonGuitar(
    freq: number,
    velocity: number,
    edgeBrightness: number,
    dest: AudioNode
  ): ActiveVoiceHandle {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const id = `v-${++this.voiceCounter}`;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, now);
    osc2.frequency.setValueAtTime(freq, now);

    // Body resonance peak
    const body = ctx.createBiquadFilter();
    body.type = 'peaking';
    body.frequency.value = 220;
    body.gain.value = 5.5;
    body.Q.value = 1.2;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(12000, freq * (5 + velocity * 6 + edgeBrightness * 6)), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(320, freq * 1.4), now + 0.9);

    const g1 = ctx.createGain();
    const g2 = ctx.createGain();
    g1.gain.value = 0.35;
    g2.gain.value = 0.65;

    const gain = ctx.createGain();
    const peak = 0.22 + velocity * 0.55;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + 2.5);

    osc1.connect(g1).connect(filter);
    osc2.connect(g2).connect(filter);
    filter.connect(body).connect(gain).connect(dest);

    let alive = true;
    osc1.onended = () => {
      alive = false;
      try { dest.disconnect(); } catch { /* ignore */ }
    };

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 2.7);
    osc2.stop(now + 2.7);

    return this.makeOscVoiceHandle(id, [
      { osc: osc1, mult: 1 },
      { osc: osc2, mult: 1 },
    ], gain, () => alive, (v) => { alive = v; });
  }

  private playEtherealPad(
    freq: number,
    velocity: number,
    edgeBrightness: number,
    dest: AudioNode
  ): ActiveVoiceHandle {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const id = `v-${++this.voiceCounter}`;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const osc3 = ctx.createOscillator();
    osc1.type = 'sine';
    osc2.type = 'triangle';
    osc3.type = 'sine';

    osc1.frequency.setValueAtTime(freq, now);
    osc2.frequency.setValueAtTime(freq * 1.004, now);
    osc3.frequency.setValueAtTime(freq * 1.5, now); // Shimmering fifth

    const g3 = ctx.createGain();
    g3.gain.value = 0.14 + edgeBrightness * 0.12;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(9000, freq * 4.5), now);

    const gain = ctx.createGain();
    const peak = 0.14 + velocity * 0.34;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.22);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + 4.8);

    osc1.connect(filter);
    osc2.connect(filter);
    osc3.connect(g3).connect(filter);
    filter.connect(gain).connect(dest);

    let alive = true;
    osc1.onended = () => {
      alive = false;
      try { dest.disconnect(); } catch { /* ignore */ }
    };

    osc1.start(now);
    osc2.start(now);
    osc3.start(now);
    osc1.stop(now + 5.0);
    osc2.stop(now + 5.0);
    osc3.stop(now + 5.0);

    return this.makeOscVoiceHandle(id, [
      { osc: osc1, mult: 1 },
      { osc: osc2, mult: 1.004 },
      { osc: osc3, mult: 1.5 },
    ], gain, () => alive, (v) => { alive = v; });
  }

  private playKalimba(
    freq: number,
    velocity: number,
    edgeBrightness: number,
    dest: AudioNode
  ): ActiveVoiceHandle {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const id = `v-${++this.voiceCounter}`;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'sine';
    osc2.type = 'sine';
    osc1.frequency.setValueAtTime(freq, now);
    osc2.frequency.setValueAtTime(freq * 2.96, now); // Inharmonic metallic tine overtone

    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.24 + edgeBrightness * 0.2, now);
    g2.gain.exponentialRampToValueAtTime(0.0005, now + 0.14);

    const gain = ctx.createGain();
    const peak = 0.24 + velocity * 0.56;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + 1.8);

    osc1.connect(gain);
    osc2.connect(g2).connect(gain);
    gain.connect(dest);

    let alive = true;
    osc1.onended = () => {
      alive = false;
      try { dest.disconnect(); } catch { /* ignore */ }
    };

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 2.0);
    osc2.stop(now + 2.0);

    return this.makeOscVoiceHandle(id, [
      { osc: osc1, mult: 1 },
      { osc: osc2, mult: 2.96 },
    ], gain, () => alive, (v) => { alive = v; });
  }

  private makeOscVoiceHandle(
    id: string,
    oscs: Array<{ osc: OscillatorNode; mult: number }>,
    gain: GainNode,
    getAlive: () => boolean,
    setAlive: (v: boolean) => void
  ): ActiveVoiceHandle {
    return {
      id,
      setFrequency: (hz: number) => {
        if (!getAlive() || !this.ctx) return;
        const t = this.ctx.currentTime;
        for (const { osc, mult } of oscs) {
          osc.frequency.setTargetAtTime(Math.max(20, hz * mult), t, 0.02);
        }
      },
      dampen: (rate = 0.12) => {
        if (!getAlive() || !this.ctx) return;
        const t = this.ctx.currentTime;
        gain.gain.cancelScheduledValues(t);
        gain.gain.setTargetAtTime(0.0004, t, rate);
        for (const { osc } of oscs) {
          try { osc.stop(t + rate * 5); } catch { /* ignore */ }
        }
      },
      stop: () => {
        if (!getAlive() || !this.ctx) return;
        setAlive(false);
        const t = this.ctx.currentTime;
        gain.gain.cancelScheduledValues(t);
        gain.gain.setTargetAtTime(0.0001, t, 0.025);
        for (const { osc } of oscs) {
          try { osc.stop(t + 0.12); } catch { /* ignore */ }
        }
      },
      isAlive: getAlive,
    };
  }
}
