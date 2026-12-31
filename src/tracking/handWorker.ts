/// <reference lib="webworker" />
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

const WASM_URL = `${self.location.origin}/mediapipe/wasm`;
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

let landmarker: HandLandmarker | null = null;
let busy = false;

self.onmessage = async (event: MessageEvent) => {
  const msg = event.data;

  if (msg.type === 'init') {
    try {
      const vision = await FilesetResolver.forVisionTasks(WASM_URL);
      try {
        landmarker = await HandLandmarker.createFromOptions(vision, {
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
      } catch {
        // Fallback to CPU delegate if GPU WebGL is unavailable in Worker
        landmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: MODEL_URL,
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.35,
          minHandPresenceConfidence: 0.35,
          minTrackingConfidence: 0.35,
        });
      }
      self.postMessage({ type: 'ready' });
    } catch (err) {
      self.postMessage({
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (msg.type === 'frame') {
    const bitmap = msg.bitmap as ImageBitmap;
    const timestampMs = msg.timestampMs as number;

    if (!landmarker || busy) {
      bitmap.close();
      return;
    }

    busy = true;
    try {
      const t0 = performance.now();
      const result = landmarker.detectForVideo(bitmap, timestampMs);
      const inferMs = performance.now() - t0;

      const hands = result.landmarks.map((lms, idx) => ({
        landmarks: lms.map((p) => ({ x: p.x, y: p.y, z: p.z })),
        handedness: (result.handedness[idx]?.[0]?.categoryName === 'Left' ? 'Left' : 'Right') as
          | 'Left'
          | 'Right',
      }));

      self.postMessage({
        type: 'results',
        hands,
        timestampMs,
        inferMs,
      });
    } catch (err) {
      self.postMessage({
        type: 'frame-error',
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      bitmap.close();
      busy = false;
    }
  }
};
