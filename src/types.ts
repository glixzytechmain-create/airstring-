export interface Vec2 {
  x: number;
  y: number;
}

export interface Landmark3D {
  x: number;
  y: number;
  z: number;
}

export interface TrackedHand {
  id: number;
  handedness: 'Left' | 'Right';
  landmarks: Landmark3D[];
  /** Normalized 0..1 screen-space fingertip positions (mirrored): [thumb, index, middle, ring, pinky] */
  fingertips: Vec2[];
  /** Which fingertips are genuinely extended (so curled/resting fingers NEVER trigger phantom plucks) */
  extendedFingers: [boolean, boolean, boolean, boolean, boolean];
  /** 3-finger pinch centroid (thumb + index + middle) in normalized 0..1 coords */
  pinchCenter: Vec2;
  /** True when 3-finger pinch is deliberately held & locked */
  isPinching: boolean;
  /** 0..1 hold-charge progress before pinch locks in (prevents accidental traces) */
  pinchCharge: number;
  /** Smooth 0..1 pinch proximity for subtle reticle preview */
  pinchStrength: number;
  /** True when open flat palm is held still (palm-mute gesture) */
  isOpenPalm: boolean;
  /** Palm center in normalized 0..1 coords */
  palmCenter: Vec2;
  /** Palm radius in normalized coords */
  palmRadius: number;
  /** True when Index+Middle are open in a V (scissors ready to cut) */
  isScissorReady: boolean;
  /** True on the exact frame Index+Middle snap shut to snip a string */
  scissorSnip: boolean;
  /** Midpoint between Index & Middle tips for scissor targeting */
  scissorCenter: Vec2;
  /** Smoothed fingertip velocity (normalized units/sec) for render-time extrapolation */
  tipVel: Vec2[];
  /** Smoothed pinch-center velocity (normalized units/sec) */
  pinchVel: Vec2;
  /** performance.now() timestamp when this tracking result arrived */
  resultMs: number;
}

export type InstrumentId =
  | 'grand-piano'
  | 'concert-harp'
  | 'rhodes'
  | 'cello'
  | 'nylon-guitar'
  | 'ethereal-pad'
  | 'kalimba';

export type ScaleId =
  | 'chromatic'
  | 'e-major'
  | 'c-pentatonic'
  | 'd-minor-pent'
  | 'f-lydian'
  | 'a-minor'
  | 'd-dorian';

export type ThemeId = 'ivory' | 'amber' | 'phosphor' | 'glacier';

export type PresetId = 'runaway' | 'concert-harp' | 'zen-pentatonic' | 'dreamy-lydian' | 'blank';

export interface ActiveVoiceHandle {
  id: string;
  setFrequency: (hz: number) => void;
  dampen: (rate?: number) => void;
  stop: () => void;
  isAlive: () => boolean;
}

export interface AirStringModel {
  id: string;
  /** Normalized 0..1 endpoints */
  p1: Vec2;
  p2: Vec2;
  /** Base MIDI note (can be fractional in chromatic continuous mode) */
  midi: number;
  /** Base frequency in Hz */
  baseFreq: number;
  /** Current bent frequency in Hz */
  currentFreq: number;
  /** Pitch bend in cents */
  bendCents: number;
  /** Human-readable note name, e.g. "E6" */
  noteName: string;
  /** Standing wave modal amplitudes (fundamental, 2nd, 3rd harmonic) */
  modes: [number, number, number];
  /** Standing wave modal phases */
  phases: [number, number, number];
  /** Normalized pluck position along string 0..1 */
  pluckT: number;
  /** Visual glow energy 0..1+ */
  energy: number;
  /** Last pluck timestamp (ms) */
  lastPluckTime: number;
  /** Currently ringing audio voice for live pitch-bend & palm-mute */
  activeVoice: ActiveVoiceHandle | null;
  /** Whether an endpoint is currently grabbed for stretching */
  grabbedEndpoint: 1 | 2 | null;
  /** Creation timestamp for entrance animation */
  createdAt: number;
  /** Mute visual flash 0..1 */
  muteFlash: number;
}

export interface DraftString {
  handKey: string;
  p1: Vec2;
  p2: Vec2;
  midi: number;
  freq: number;
  noteName: string;
  startedAt: number;
  isTwoHand: boolean;
}

export interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  hue: number;
  sat: number;
  light: number;
}

export interface ShockwaveRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color: string;
  lineWidth: number;
}

export interface BokehOrb {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
  phase: number;
}

export interface LoopEvent {
  timeMs: number;
  stringId: string;
  midi: number;
  freq: number;
  velocity: number;
  pluckT: number;
  pan: number;
  instrument: InstrumentId;
}

export interface StudioSettings {
  instrument: InstrumentId;
  scale: ScaleId;
  theme: ThemeId;
  preset: PresetId;
  reverbMix: number;
  delayMix: number;
  webcamDim: number;
  showSkeleton: boolean;
  showLabels: boolean;
  sympatheticResonance: boolean;
  metronomeEnabled: boolean;
  bpm: number;
}
