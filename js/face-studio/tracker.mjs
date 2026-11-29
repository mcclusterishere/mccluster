/* FACE CAPTURE STUDIO: the face tracker, running entirely in this browser.

   MediaPipe Face Landmarker (Google, Apache-2.0) as WebAssembly. Two things are downloaded, once, and cached by the
   browser: the library (pinned to tasks-vision 1.2.3 on jsDelivr) and the model file (face_landmarker.task, float16 v1,
   3.76 MB, the same file tools/table-read/prime/face_curves.py uses on Prime). The model's SHA-256 is checked before it
   is used, so a changed file is refused rather than run. Video frames go into the tracker in memory and never leave
   the page: there is no upload, no AI service and no paid generation anywhere in this module. */

export const TASKS_VISION_VERSION = '1.2.3';
export const TASKS_VISION = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${TASKS_VISION_VERSION}`;
export const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
export const MODEL_SHA256 = '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff';
export const MODEL_INFO = Object.freeze({ name: 'face_landmarker.task', variant: 'float16/1', sha256: MODEL_SHA256,
  library: `@mediapipe/tasks-vision@${TASKS_VISION_VERSION}` });

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/* Loads the library and the model and returns { detect(video, nowMs) → result, close(), delegate }. Tries the GPU
   delegate first and falls back to the CPU, which every browser with WebAssembly can run. */
export async function createTracker({ onProgress = () => {} } = {}) {
  onProgress('Loading the face tracker…');
  const vision = await import(`${TASKS_VISION}/vision_bundle.mjs`);
  const fileset = await vision.FilesetResolver.forVisionTasks(`${TASKS_VISION}/wasm`);
  onProgress('Downloading the face model (3.8 MB, once)…');
  const res = await fetch(MODEL_URL, { cache: 'force-cache', credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!res.ok) throw new Error(`The face model did not download (HTTP ${res.status}).`);
  const buffer = await res.arrayBuffer();
  const hash = await sha256Hex(buffer);
  if (hash !== MODEL_SHA256) throw new Error('The face model file did not match its checksum, so it was not used.');
  const options = (delegate) => ({
    baseOptions: { modelAssetBuffer: new Uint8Array(buffer), delegate },
    runningMode: 'VIDEO', numFaces: 1,
    outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true
  });
  let landmarker = null, delegate = 'GPU';
  try { landmarker = await vision.FaceLandmarker.createFromOptions(fileset, options('GPU')); }
  catch (e) { delegate = 'CPU'; landmarker = await vision.FaceLandmarker.createFromOptions(fileset, options('CPU')); }
  let last = -1;
  return {
    delegate,
    detect(video, nowMs) {
      // detectForVideo needs strictly increasing timestamps
      const t = nowMs <= last ? last + 1 : nowMs;
      last = t;
      return landmarker.detectForVideo(video, t);
    },
    close() { try { landmarker.close(); } catch (e) { /* already closed */ } }
  };
}
