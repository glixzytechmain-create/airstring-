import './style.css';
import type {
  DraftString,
  InstrumentId,
  PresetId,
  ScaleId,
  StudioSettings,
  ThemeId,
  Vec2,
} from './types';
import { AudioEngine } from './audio/AudioEngine';
import { HandTracker } from './tracking/HandTracker';
import { StringEngine, aspectDist } from './physics/StringEngine';
import { Renderer } from './visuals/Renderer';
import { TrackingPanel } from './visuals/TrackingPanel';
import { Looper } from './features/Looper';
import { VideoRecorder } from './features/VideoRecorder';
import { PRESETS, computeBentPitch, lengthToMidi } from './music/scales';

const canvas = document.getElementById('stage') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const video = document.getElementById('webcam') as HTMLVideoElement;

// UI Elements
const welcomeOverlay = document.getElementById('welcome-overlay') as HTMLDivElement;
const startWebcamBtn = document.getElementById('start-webcam-btn') as HTMLButtonElement;
const startMouseBtn = document.getElementById('start-mouse-btn') as HTMLButtonElement;
const trackingPill = document.getElementById('tracking-pill') as HTMLSpanElement;
const audioPill = document.getElementById('audio-pill') as HTMLSpanElement;
const noteCallout = document.getElementById('note-callout') as HTMLDivElement;

const presetSelect = document.getElementById('preset-select') as HTMLSelectElement;
const instrumentSelect = document.getElementById('instrument-select') as HTMLSelectElement;
const scaleSelect = document.getElementById('scale-select') as HTMLSelectElement;
const themeSelect = document.getElementById('theme-select') as HTMLSelectElement;

const fxToggleBtn = document.getElementById('fx-toggle-btn') as HTMLButtonElement;
const fxDrawer = document.getElementById('fx-drawer') as HTMLElement;
const fxCloseBtn = document.getElementById('fx-close-btn') as HTMLButtonElement;
const zenBtn = document.getElementById('zen-btn') as HTMLButtonElement;
const zenRestoreBtn = document.getElementById('zen-restore-btn') as HTMLButtonElement;
const hudTop = document.getElementById('hud-top') as HTMLElement;
const hudBottom = document.getElementById('hud-bottom') as HTMLElement;
const gestureStrip = document.getElementById('gesture-strip') as HTMLElement;

const sliderReverb = document.getElementById('slider-reverb') as HTMLInputElement;
const sliderDelay = document.getElementById('slider-delay') as HTMLInputElement;
const sliderDim = document.getElementById('slider-dim') as HTMLInputElement;
const valReverb = document.getElementById('val-reverb') as HTMLSpanElement;
const valDelay = document.getElementById('val-delay') as HTMLSpanElement;
const valDim = document.getElementById('val-dim') as HTMLSpanElement;

const chkLabels = document.getElementById('chk-labels') as HTMLInputElement;
const chkSkeleton = document.getElementById('chk-skeleton') as HTMLInputElement;
const chkResonance = document.getElementById('chk-resonance') as HTMLInputElement;
const chkMetronome = document.getElementById('chk-metronome') as HTMLInputElement;

const loopBtn = document.getElementById('loop-btn') as HTMLButtonElement;
const loopBtnText = document.getElementById('loop-btn-text') as HTMLSpanElement;
const loopUndoBtn = document.getElementById('loop-undo-btn') as HTMLButtonElement;
const loopClearBtn = document.getElementById('loop-clear-btn') as HTMLButtonElement;

const recordBtn = document.getElementById('record-btn') as HTMLButtonElement;
const recordBtnText = document.getElementById('record-btn-text') as HTMLSpanElement;
const strumBtn = document.getElementById('strum-btn') as HTMLButtonElement;
const undoStrBtn = document.getElementById('undo-str-btn') as HTMLButtonElement;
const clearStrBtn = document.getElementById('clear-str-btn') as HTMLButtonElement;
const drawModeBtn = document.getElementById('draw-mode-btn') as HTMLButtonElement;
const camToggleBtn = document.getElementById('cam-toggle-btn') as HTMLButtonElement;

// Studio Settings
const settings: StudioSettings = {
  instrument: 'grand-piano',
  scale: 'e-major',
  theme: 'ivory',
  preset: 'blank',
  reverbMix: 0.48,
  delayMix: 0.22,
  webcamDim: 0.56,
  showSkeleton: false,
  showLabels: true,
  sympatheticResonance: true,
  metronomeEnabled: false,
  bpm: 96,
};

// Core Subsystems
const audio = new AudioEngine((loaded, total) => {
  if (loaded >= total) {
    audioPill.textContent = 'Salamander Piano ✓';
  } else {
    audioPill.textContent = `Piano ${loaded}/${total}`;
  }
});

const tracker = new HandTracker();
const engine = new StringEngine();
const renderer = new Renderer();
const looper = new Looper();
const recorder = new VideoRecorder();

let hasWebcam = false;
let webcamStream: MediaStream | null = null;
let zenMode = false;
let allowDraw = true;
let calloutTimer = 0;

// Canvas Sizing (cap DPR at 1.5 for locked 60fps on Retina displays)
const trackPanelEl = document.getElementById('track-panel') as HTMLDivElement;
const trackPanel = new TrackingPanel(document.getElementById('track-canvas') as HTMLCanvasElement);
let canvasW = window.innerWidth;
let canvasH = window.innerHeight;
let dpr = Math.min(window.devicePixelRatio || 1, 1.5);

function resizeCanvas(): void {
  canvasW = window.innerWidth;
  canvasH = window.innerHeight;
  dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  canvas.width = Math.floor(canvasW * dpr);
  canvas.height = Math.floor(canvasH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  trackPanel.resize(canvasW / Math.max(1, canvasH));
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

function showNoteCallout(text: string): void {
  noteCallout.textContent = text;
  noteCallout.classList.add('visible');
  window.clearTimeout(calloutTimer);
  calloutTimer = window.setTimeout(() => {
    noteCallout.classList.remove('visible');
  }, 1600);
}

// Wire StringEngine Plucks -> Audio + Visual FX + Looper
engine.onPluck = (evt) => {
  const voice = audio.pluck({
    freq: evt.string.currentFreq,
    velocity: evt.velocity,
    pluckT: evt.t,
    pan: evt.pan,
    instrument: settings.instrument,
  });
  if (voice) {
    evt.string.activeVoice = voice;
  }
  renderer.spawnPluckFX(evt.point, evt.velocity, settings.theme, canvasW, canvasH);
  showNoteCallout(`${evt.string.noteName} string`);

  looper.recordNote(
    performance.now(),
    evt.string.id,
    evt.string.midi,
    evt.string.currentFreq,
    evt.velocity,
    evt.t,
    evt.pan,
    settings.instrument
  );
};

engine.onSnip = (point, noteName) => {
  renderer.spawnSnipFX(point, canvasW, canvasH);
  showNoteCallout(`✂ Snipped ${noteName}`);
};

// Wire Looper Replay -> Audio + Visuals
looper.onReplayEvent = (evt) => {
  const s = engine.getStringById(evt.stringId);
  if (s) {
    s.modes[0] = Math.min(1.2, s.modes[0] * 0.3 + evt.velocity * 0.85);
    s.modes[1] = Math.min(0.8, s.modes[1] * 0.3 + evt.velocity * 0.4);
    s.energy = Math.min(1.2, 0.45 + evt.velocity * 0.8);
    const point: Vec2 = {
      x: s.p1.x + (s.p2.x - s.p1.x) * evt.pluckT,
      y: s.p1.y + (s.p2.y - s.p1.y) * evt.pluckT,
    };
    renderer.spawnPluckFX(point, evt.velocity * 0.85, settings.theme, canvasW, canvasH);
  }
  audio.pluck({
    freq: evt.freq,
    velocity: evt.velocity * 0.88,
    pluckT: evt.pluckT,
    pan: evt.pan,
    instrument: evt.instrument,
  });
};

looper.onMetronomeBeat = (accent) => {
  audio.playMetronomeClick(accent);
};

looper.onStateChange = (state, layerCount) => {
  loopBtn.classList.remove('recording', 'playing');
  if (state === 'idle') {
    loopBtnText.textContent = 'LOOP [R]';
  } else if (state === 'recording') {
    loopBtn.classList.add('recording');
    loopBtnText.textContent = 'SET LOOP [R]';
  } else if (state === 'playing') {
    loopBtn.classList.add('playing');
    loopBtnText.textContent = `OVERDUB (${layerCount})`;
  } else if (state === 'overdubbing') {
    loopBtn.classList.add('recording');
    loopBtnText.textContent = `REC LAYER ${layerCount + 1}`;
  }
  loopUndoBtn.disabled = layerCount === 0;
  loopClearBtn.disabled = state === 'idle';
};

tracker.onStatusChange = (status) => {
  trackingPill.textContent = status;
};

// Start with a clean empty canvas (user can pinch to draw or pick a preset anytime)
engine.loadPreset('blank');

// Webcam Management
async function enableWebcam(): Promise<void> {
  try {
    trackingPill.textContent = 'Requesting Camera...';
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: 'user',
        width: { ideal: 960 },
        height: { ideal: 540 },
        frameRate: { ideal: 30 },
      },
      audio: false,
    });
    webcamStream = stream;
    video.srcObject = stream;
    await video.play();
    hasWebcam = true;
    trackPanelEl.classList.add('on');
    camToggleBtn.textContent = 'Cam On';
    camToggleBtn.classList.add('active');

    if (!tracker.isReady()) {
      await tracker.init();
    } else {
      trackingPill.textContent = `Tracking (${tracker.getModeLabel()})`;
    }
  } catch (err) {
    hasWebcam = false;
    camToggleBtn.textContent = 'Cam Off';
    trackingPill.textContent = 'Mouse Mode (No Cam)';
    console.warn('Webcam unavailable:', err);
  }
}

function disableWebcam(): void {
  if (webcamStream) {
    for (const t of webcamStream.getTracks()) t.stop();
    webcamStream = null;
  }
  video.srcObject = null;
  hasWebcam = false;
  trackPanelEl.classList.remove('on');
  camToggleBtn.textContent = 'Cam Off';
  camToggleBtn.classList.remove('active');
  trackingPill.textContent = 'Mouse / Touch Mode';
}

// Start Overlay Actions
async function unlockAudio(): Promise<void> {
  await audio.init();
  audio.setReverbMix(settings.reverbMix);
  audio.setDelayMix(settings.delayMix);
  const st = audio.getPianoSampleStatus();
  audioPill.textContent = st.loaded >= st.total ? 'Salamander Piano ✓' : 'Piano Loading...';
}

startWebcamBtn.addEventListener('click', async () => {
  welcomeOverlay.classList.add('hidden');
  await unlockAudio();
  await enableWebcam();
});

startMouseBtn.addEventListener('click', async () => {
  welcomeOverlay.classList.add('hidden');
  await unlockAudio();
  trackingPill.textContent = 'Mouse / Touch Mode';
  // Play a gentle welcoming arpeggio strum on the Runaway strings!
  demoStrum();
});

// Demo Strum (plays current strings in a lush staggered arpeggio)
function demoStrum(): void {
  const ordered = [...engine.strings].sort((a, b) => a.p1.y - b.p1.y);
  ordered.forEach((s, idx) => {
    window.setTimeout(() => {
      engine.triggerPluck(s, 0.45 + (idx % 3) * 0.08, 0.58, settings.sympatheticResonance);
    }, idx * 115);
  });
}

// UI Event Listeners
presetSelect.addEventListener('change', () => {
  const id = presetSelect.value as PresetId;
  settings.preset = id;
  const preset = PRESETS[id];
  if (preset) {
    settings.scale = preset.recommendedScale;
    scaleSelect.value = preset.recommendedScale;
  }
  engine.loadPreset(id);
});

instrumentSelect.addEventListener('change', () => {
  settings.instrument = instrumentSelect.value as InstrumentId;
});

scaleSelect.addEventListener('change', () => {
  settings.scale = scaleSelect.value as ScaleId;
  engine.retuneAllToScale(settings.scale, canvasW / Math.max(1, canvasH));
});

themeSelect.addEventListener('change', () => {
  settings.theme = themeSelect.value as ThemeId;
});

fxToggleBtn.addEventListener('click', () => {
  fxDrawer.classList.toggle('hidden');
  fxToggleBtn.classList.toggle('active', !fxDrawer.classList.contains('hidden'));
});

fxCloseBtn.addEventListener('click', () => {
  fxDrawer.classList.add('hidden');
  fxToggleBtn.classList.remove('active');
});

function setZenMode(enabled: boolean): void {
  zenMode = enabled;
  hudTop.classList.toggle('zen-hidden', zenMode);
  hudBottom.classList.toggle('zen-hidden', zenMode);
  gestureStrip.classList.toggle('zen-hidden', zenMode);
  trackPanelEl.classList.toggle('zen-hidden', zenMode);
  zenRestoreBtn.classList.toggle('hidden', !zenMode);
  if (zenMode) {
    fxDrawer.classList.add('hidden');
    fxToggleBtn.classList.remove('active');
  }
}

zenBtn.addEventListener('click', () => setZenMode(true));
zenRestoreBtn.addEventListener('click', () => setZenMode(false));

sliderReverb.addEventListener('input', () => {
  const v = Number(sliderReverb.value);
  settings.reverbMix = v / 100;
  valReverb.textContent = `${v}%`;
  audio.setReverbMix(settings.reverbMix);
});

sliderDelay.addEventListener('input', () => {
  const v = Number(sliderDelay.value);
  settings.delayMix = v / 100;
  valDelay.textContent = `${v}%`;
  audio.setDelayMix(settings.delayMix);
});

sliderDim.addEventListener('input', () => {
  const v = Number(sliderDim.value);
  settings.webcamDim = v / 100;
  valDim.textContent = `${v}%`;
});

chkLabels.addEventListener('change', () => {
  settings.showLabels = chkLabels.checked;
});
chkSkeleton.addEventListener('change', () => {
  settings.showSkeleton = chkSkeleton.checked;
});
chkResonance.addEventListener('change', () => {
  settings.sympatheticResonance = chkResonance.checked;
});
chkMetronome.addEventListener('change', () => {
  settings.metronomeEnabled = chkMetronome.checked;
});

loopBtn.addEventListener('click', () => looper.toggleRecord(performance.now()));
loopUndoBtn.addEventListener('click', () => looper.undoLayer());
loopClearBtn.addEventListener('click', () => looper.clear());

recordBtn.addEventListener('click', () => {
  if (recorder.isRecording()) {
    recorder.stop();
    recordBtn.classList.remove('recording');
    recordBtnText.textContent = 'REC';
  } else {
    const ok = recorder.start(canvas, audio.getRecordingStream());
    if (ok) {
      recordBtn.classList.add('recording');
      recordBtnText.textContent = '0:00';
    }
  }
});

strumBtn.addEventListener('click', () => {
  void unlockAudio().then(() => demoStrum());
});
undoStrBtn.addEventListener('click', () => engine.removeLastString());
clearStrBtn.addEventListener('click', () => engine.clearAll());

function toggleDrawMode(): void {
  allowDraw = !allowDraw;
  drawModeBtn.textContent = allowDraw ? 'DRAW + PLAY' : 'PLAY ONLY';
  drawModeBtn.classList.toggle('accent', allowDraw);
}

drawModeBtn.addEventListener('click', toggleDrawMode);

camToggleBtn.addEventListener('click', () => {
  if (hasWebcam) {
    disableWebcam();
  } else {
    void unlockAudio().then(() => enableWebcam());
  }
});

// Keyboard Shortcuts
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  const k = e.key.toLowerCase();
  if (k === 'r') looper.toggleRecord(performance.now());
  else if (k === 'd') toggleDrawMode();
  else if (k === 'z') engine.removeLastString();
  else if (k === 'c') engine.clearAll();
  else if (k === 'h') setZenMode(!zenMode);
  else if (k === ' ') {
    e.preventDefault();
    void unlockAudio().then(() => demoStrum());
  }
});

// ==========================================
// Mouse / Touch Fallback Interaction
// ==========================================
let pointerPos: Vec2 | null = null;
let prevPointerPos: Vec2 | null = null;
let lastPointerTime = 0;
let pointerDown = false;
let mouseDraft: DraftString | null = null;
let mouseGrab: {
  stringId: string;
  endpoint: 1 | 2;
  originalLength: number;
  originalBaseFreq: number;
} | null = null;

function getNormPointer(e: PointerEvent): Vec2 {
  const rect = canvas.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
  };
}

canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const pt: Vec2 = {
    x: (e.clientX - rect.left) / rect.width,
    y: (e.clientY - rect.top) / rect.height,
  };
  engine.removeStringAt(pt, canvasW / Math.max(1, canvasH));
});

canvas.addEventListener('pointerdown', (e) => {
  if (e.button === 2) return;
  void unlockAudio();
  const pos = getNormPointer(e);
  const aspect = canvasW / Math.max(1, canvasH);
  pointerPos = pos;
  prevPointerPos = pos;
  lastPointerTime = performance.now();
  pointerDown = true;

  // Check if grabbing an existing endpoint to stretch/pitch-bend
  const near = engine.findNearestEndpoint(pos, aspect, 0.04);
  if (near) {
    near.string.grabbedEndpoint = near.endpoint;
    mouseGrab = {
      stringId: near.string.id,
      endpoint: near.endpoint,
      originalLength: aspectDist(near.string.p1, near.string.p2, aspect),
      originalBaseFreq: near.string.baseFreq,
    };
    return;
  }

  // Otherwise start drawing a new light string!
  mouseDraft = {
    handKey: 'mouse',
    p1: { ...pos },
    p2: { ...pos },
    midi: 88,
    freq: 1318.5,
    noteName: 'E6',
    startedAt: performance.now(),
    isTwoHand: false,
  };
});

canvas.addEventListener('pointermove', (e) => {
  const pos = getNormPointer(e);
  const now = performance.now();
  const dtSec = Math.max(0.008, (now - lastPointerTime) / 1000);
  const aspect = canvasW / Math.max(1, canvasH);

  if (mouseGrab) {
    const s = engine.getStringById(mouseGrab.stringId);
    if (s) {
      if (mouseGrab.endpoint === 1) s.p1 = { ...pos };
      else s.p2 = { ...pos };
      const newLen = aspectDist(s.p1, s.p2, aspect);

      if (s.activeVoice && s.activeVoice.isAlive()) {
        const { freq, bendCents } = computeBentPitch(
          mouseGrab.originalBaseFreq,
          mouseGrab.originalLength,
          newLen
        );
        s.currentFreq = freq;
        s.bendCents = bendCents;
        s.activeVoice.setFrequency(freq);
        s.energy = Math.max(s.energy, 0.45);
      } else {
        const pitch = lengthToMidi(newLen, settings.scale, true);
        s.midi = pitch.midi;
        s.baseFreq = pitch.freq;
        s.currentFreq = pitch.freq;
        s.bendCents = 0;
        s.noteName = pitch.noteName;
      }
    }
  } else if (mouseDraft) {
    mouseDraft.p2 = { ...pos };
    const len = aspectDist(mouseDraft.p1, mouseDraft.p2, aspect);
    const pitch = lengthToMidi(len, settings.scale, true);
    mouseDraft.midi = pitch.midi;
    mouseDraft.freq = pitch.freq;
    mouseDraft.noteName = pitch.noteName;
  } else if (prevPointerPos && audio.isReady() && !hasWebcam) {
    // Sweeping cursor across strings plucks them in Mouse/Touch mode (disabled when webcam is active!)
    engine.checkPointerPluck(prevPointerPos, pos, aspect, dtSec, settings.sympatheticResonance);
  }

  prevPointerPos = pointerPos;
  pointerPos = pos;
  lastPointerTime = now;
});

function finalizeMouseAction(): void {
  const aspect = canvasW / Math.max(1, canvasH);
  if (mouseGrab) {
    const s = engine.getStringById(mouseGrab.stringId);
    if (s) {
      s.grabbedEndpoint = null;
      const newLen = aspectDist(s.p1, s.p2, aspect);
      const pitch = lengthToMidi(newLen, settings.scale, true);
      s.midi = pitch.midi;
      s.baseFreq = pitch.freq;
      s.currentFreq = pitch.freq;
      s.bendCents = 0;
      s.noteName = pitch.noteName;
    }
    mouseGrab = null;
  }

  if (mouseDraft) {
    const len = aspectDist(mouseDraft.p1, mouseDraft.p2, aspect);
    if (len >= 0.065) {
      const created = engine.addString(mouseDraft.p1, mouseDraft.p2, settings.scale, aspect);
      engine.triggerPluck(created, 0.5, 0.5, settings.sympatheticResonance);
    }
    mouseDraft = null;
  }
  pointerDown = false;
}

window.addEventListener('pointerup', finalizeMouseAction);
window.addEventListener('pointercancel', finalizeMouseAction);

// ==========================================
// Main 60 FPS Studio Loop
// ==========================================
let lastFrameMs = performance.now();
let uiUpdateTimer = 0;

function tick(nowMs: number): void {
  const dtSec = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
  lastFrameMs = nowMs;

  const aspect = canvasW / Math.max(1, canvasH);

  // 1. Submit webcam frame to MediaPipe Web Worker (~30Hz, non-blocking)
  if (hasWebcam && tracker.isReady()) {
    tracker.setProjection(video.videoWidth, video.videoHeight, canvasW, canvasH);
    tracker.submitVideoFrame(video, nowMs);
  }

  // 2. Process hand gestures & plucks
  const hands = hasWebcam ? tracker.getHands(nowMs) : [];
  if (hands.length > 0) {
    engine.updateHands(hands, settings.scale, aspect, dtSec, settings.sympatheticResonance, allowDraw);
  }

  // 3. Step standing-wave string physics & Looper
  engine.stepPhysics(dtSec);
  looper.tick(nowMs, settings.metronomeEnabled, settings.bpm);

  // 4. Collect all active drafts (hand + mouse)
  const drafts: DraftString[] = [];
  if (engine.twoHandDraft) drafts.push(engine.twoHandDraft);
  for (const d of engine.drafts.values()) drafts.push(d);
  if (mouseDraft) drafts.push(mouseDraft);

  // 5. Render Cinema 60fps Stage
  renderer.render(ctx, canvasW, canvasH, {
    video: hasWebcam ? video : null,
    hasWebcam,
    strings: engine.strings,
    drafts,
    hands,
    theme: settings.theme,
    webcamDim: settings.webcamDim,
    showSkeleton: settings.showSkeleton,
    showLabels: settings.showLabels,
    pointerPos,
    pointerActive: pointerDown,
    nowMs,
    dtSec,
  });

  // 5b. Bottom-right live tracking monitor
  if (hasWebcam) {
    trackPanel.draw(video, hands, tracker.getTrackingFps(), tracker.getModeLabel(), nowMs);
  }

  // 6. Periodic lightweight HUD status refresh (~4Hz)
  uiUpdateTimer += dtSec;
  if (uiUpdateTimer >= 0.25) {
    uiUpdateTimer = 0;
    if (hasWebcam && tracker.isReady()) {
      const tfps = Math.round(tracker.getTrackingFps());
      trackingPill.textContent =
        tfps > 0 ? `${tracker.getModeLabel()} · ${tfps} Hz` : `${tracker.getModeLabel()} Ready`;
    }
    if (recorder.isRecording()) {
      const sec = Math.floor(recorder.getElapsedSec());
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      recordBtnText.textContent = `${m}:${s.toString().padStart(2, '0')}`;
    }
  }

  requestAnimationFrame(tick);
}

requestAnimationFrame(tick);
