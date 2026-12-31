import type { PresetId, ScaleId, Vec2 } from '../types';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export interface ScaleDefinition {
  id: ScaleId;
  label: string;
  /** Pitch classes 0..11 allowed in this scale */
  pitchClasses: number[];
}

export const SCALES: Record<ScaleId, ScaleDefinition> = {
  chromatic: {
    id: 'chromatic',
    label: 'Chromatic (Free)',
    pitchClasses: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  },
  'e-major': {
    id: 'e-major',
    label: 'E Major / C#m (Runaway)',
    pitchClasses: [1, 3, 4, 6, 8, 9, 11], // C#, D#, E, F#, G#, A, B
  },
  'c-pentatonic': {
    id: 'c-pentatonic',
    label: 'C Major Pentatonic',
    pitchClasses: [0, 2, 4, 7, 9], // C, D, E, G, A
  },
  'd-minor-pent': {
    id: 'd-minor-pent',
    label: 'D Minor Pentatonic',
    pitchClasses: [0, 2, 5, 7, 9], // D, F, G, A, C
  },
  'f-lydian': {
    id: 'f-lydian',
    label: 'F Lydian (Dreamy)',
    pitchClasses: [0, 2, 4, 5, 7, 9, 11], // F, G, A, B, C, D, E
  },
  'a-minor': {
    id: 'a-minor',
    label: 'A Natural Minor',
    pitchClasses: [0, 2, 4, 5, 7, 9, 11],
  },
  'd-dorian': {
    id: 'd-dorian',
    label: 'D Dorian',
    pitchClasses: [0, 2, 4, 5, 7, 9, 11],
  },
};

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function freqToMidi(freq: number): number {
  return 69 + 12 * Math.log2(Math.max(20, freq) / 440);
}

export function midiToNoteName(midi: number): string {
  const rounded = Math.round(midi);
  const note = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return `${note}${octave}`;
}

export function noteNameToMidi(name: string): number {
  const match = /^([A-G]#?)(-?\d+)$/.exec(name.trim());
  if (!match) return 60;
  const pitch = NOTE_NAMES.indexOf(match[1]);
  const octave = parseInt(match[2], 10);
  return (octave + 1) * 12 + pitch;
}

/**
 * Quantizes a continuous MIDI value to the nearest note in the chosen scale.
 */
export function quantizeMidiToScale(midi: number, scaleId: ScaleId): number {
  const scale = SCALES[scaleId];
  const clamped = Math.max(36, Math.min(96, midi)); // C2 .. C7
  if (scaleId === 'chromatic') {
    return Math.round(clamped);
  }
  const base = Math.floor(clamped);
  let bestMidi = base;
  let bestDist = Infinity;

  for (let offset = -6; offset <= 6; offset++) {
    const candidate = base + offset;
    if (candidate < 36 || candidate > 96) continue;
    const pc = ((candidate % 12) + 12) % 12;
    if (scale.pitchClasses.includes(pc)) {
      const dist = Math.abs(candidate - clamped);
      if (dist < bestDist) {
        bestDist = dist;
        bestMidi = candidate;
      }
    }
  }
  return bestMidi;
}

/**
 * Maps normalized string length (aspect-corrected 0.05..0.85) to MIDI pitch.
 * Longer string = lower pitch (like a real harp/guitar string).
 */
export function lengthToMidi(
  normLength: number,
  scaleId: ScaleId,
  quantize = true
): { midi: number; freq: number; noteName: string } {
  const minLen = 0.06;
  const maxLen = 0.62;
  const clamped = Math.max(minLen, Math.min(maxLen, normLength));
  // Logarithmic mapping feels physically natural (doubling length = -1 octave)
  const t = Math.log(clamped / minLen) / Math.log(maxLen / minLen);
  // Short string (t=0) -> E6 (88), Long string (t=1) -> E3 (52) — 3 full octaves
  const rawMidi = 88 - t * 36;
  const midi = quantize ? quantizeMidiToScale(rawMidi, scaleId) : rawMidi;
  return {
    midi,
    freq: midiToFreq(midi),
    noteName: midiToNoteName(midi),
  };
}

/**
 * Computes continuous pitch bend frequency when an existing string is stretched
 * from its original length to a new length.
 */
export function computeBentPitch(
  baseFreq: number,
  originalLength: number,
  newLength: number
): { freq: number; bendCents: number } {
  const safeOrig = Math.max(0.03, originalLength);
  const safeNew = Math.max(0.03, newLength);
  // Stretching longer lowers pitch (or increasing tension? In the reel:
  // "String length sets the pitch: longer is lower. Stretch a string while it's ringing and the note bends")
  // Ratio of lengths inversely shifts pitch smoothly, capped to +-12 semitones.
  const semitoneShift = Math.max(-12, Math.min(12, 12 * Math.log2(safeOrig / safeNew)));
  const freq = baseFreq * Math.pow(2, semitoneShift / 12);
  return {
    freq,
    bendCents: Math.round(semitoneShift * 100),
  };
}

export interface PresetStringSpec {
  p1: Vec2;
  p2: Vec2;
  note: string;
}

export interface PresetLayout {
  id: PresetId;
  label: string;
  description: string;
  recommendedScale: ScaleId;
  strings: PresetStringSpec[];
}

export const PRESETS: Record<PresetId, PresetLayout> = {
  runaway: {
    id: 'runaway',
    label: 'Runaway (7 Strings)',
    description: 'Exact 3-left / 4-right rack inspired by the reel — E Major',
    recommendedScale: 'e-major',
    strings: [
      // Left 3 strings (top to bottom): E5, D#5, C#5
      { p1: { x: 0.14, y: 0.28 }, p2: { x: 0.36, y: 0.28 }, note: 'E5' },
      { p1: { x: 0.13, y: 0.48 }, p2: { x: 0.38, y: 0.48 }, note: 'D#5' },
      { p1: { x: 0.12, y: 0.68 }, p2: { x: 0.40, y: 0.68 }, note: 'C#5' },
      // Right 4 strings (top to bottom): E6 (high ping!), B4, A4, E4
      { p1: { x: 0.68, y: 0.22 }, p2: { x: 0.84, y: 0.22 }, note: 'E6' },
      { p1: { x: 0.62, y: 0.40 }, p2: { x: 0.86, y: 0.40 }, note: 'B4' },
      { p1: { x: 0.60, y: 0.58 }, p2: { x: 0.88, y: 0.58 }, note: 'A4' },
      { p1: { x: 0.58, y: 0.76 }, p2: { x: 0.90, y: 0.76 }, note: 'E4' },
    ],
  },
  'concert-harp': {
    id: 'concert-harp',
    label: 'Concert Harp (10 Strings)',
    description: 'Sweeping vertical harp in C Major Pentatonic — strum across!',
    recommendedScale: 'c-pentatonic',
    strings: (() => {
      const notes = ['C4', 'D4', 'E4', 'G4', 'A4', 'C5', 'D5', 'E5', 'G5', 'A5'];
      return notes.map((note, i) => {
        const t = i / (notes.length - 1);
        const x = 0.15 + t * 0.70;
        // Harp curve: longer on the left (bass), shorter on the right (treble)
        const yTop = 0.16 + t * 0.18;
        const yBottom = 0.84 - t * 0.08;
        return {
          p1: { x, y: yTop },
          p2: { x, y: yBottom },
          note,
        };
      });
    })(),
  },
  'zen-pentatonic': {
    id: 'zen-pentatonic',
    label: 'Zen Pentatonic (8 Strings)',
    description: 'Symmetric floating rack in D Minor Pentatonic — impossible to miss',
    recommendedScale: 'd-minor-pent',
    strings: [
      { p1: { x: 0.14, y: 0.24 }, p2: { x: 0.36, y: 0.24 }, note: 'D5' },
      { p1: { x: 0.13, y: 0.42 }, p2: { x: 0.38, y: 0.42 }, note: 'C5' },
      { p1: { x: 0.12, y: 0.60 }, p2: { x: 0.40, y: 0.60 }, note: 'A4' },
      { p1: { x: 0.11, y: 0.78 }, p2: { x: 0.42, y: 0.78 }, note: 'G4' },
      { p1: { x: 0.64, y: 0.24 }, p2: { x: 0.86, y: 0.24 }, note: 'A5' },
      { p1: { x: 0.62, y: 0.42 }, p2: { x: 0.87, y: 0.42 }, note: 'G5' },
      { p1: { x: 0.60, y: 0.60 }, p2: { x: 0.88, y: 0.60 }, note: 'F5' },
      { p1: { x: 0.58, y: 0.78 }, p2: { x: 0.89, y: 0.78 }, note: 'D4' },
    ],
  },
  'dreamy-lydian': {
    id: 'dreamy-lydian',
    label: 'Dreamy Lydian (7 Strings)',
    description: 'Lush cinematic film-score intervals in F Lydian',
    recommendedScale: 'f-lydian',
    strings: [
      { p1: { x: 0.16, y: 0.26 }, p2: { x: 0.42, y: 0.20 }, note: 'E5' },
      { p1: { x: 0.15, y: 0.46 }, p2: { x: 0.43, y: 0.40 }, note: 'C5' },
      { p1: { x: 0.14, y: 0.66 }, p2: { x: 0.44, y: 0.60 }, note: 'A4' },
      { p1: { x: 0.58, y: 0.20 }, p2: { x: 0.84, y: 0.26 }, note: 'B5' },
      { p1: { x: 0.57, y: 0.38 }, p2: { x: 0.85, y: 0.44 }, note: 'G5' },
      { p1: { x: 0.56, y: 0.56 }, p2: { x: 0.86, y: 0.62 }, note: 'F4' },
      { p1: { x: 0.55, y: 0.74 }, p2: { x: 0.87, y: 0.80 }, note: 'C4' },
    ],
  },
  blank: {
    id: 'blank',
    label: 'Freeform (Blank Air)',
    description: 'Empty canvas — pinch 3 fingers anywhere to draw your own strings',
    recommendedScale: 'e-major',
    strings: [],
  },
};
