import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

let handLandmarker: HandLandmarker | null = null;
let isInitializing = false;
let lastTimestamp = -1;

/**
 * Checks if the current runtime supports WebAssembly SIMD.
 *
 * We keep this detection local to the worker so the main thread does
 * not need to know anything about MediaPipe's WASM runtime.
 */
async function detectSimd(): Promise<boolean> {
  try {
    const simdWasm = new Uint8Array([
      0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253,
      15, 253, 98, 11,
    ]);

    return WebAssembly.validate(simdWasm);
  } catch {
    return false;
  }
}

/**
 * Safely closes an ImageBitmap.
 *
 * ImageBitmap is transferred to the worker from the main thread, so the
 * worker owns the object after transfer and must release it.
 */
function closeImageBitmap(imageBitmap: ImageBitmap | undefined | null): void {
  try {
    imageBitmap?.close();
  } catch {
    // Ignore cleanup errors.
  }
}

/**
 * Sends a normalized worker error back to the main thread.
 */
function postWorkerError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);

  self.postMessage({
    type: 'error',
    message,
  });
}

/**
 * Initializes MediaPipe Hand Landmarker.
 *
 * Responsibilities of this worker:
 * - Load MediaPipe WASM runtime
 * - Load the hand-landmarker model
 * - Detect up to two hands
 * - Return raw landmark results
 *
 * Gesture interpretation intentionally does NOT happen here.
 */
async function initializeHandLandmarker(): Promise<void> {
  if (handLandmarker) {
    self.postMessage({ type: 'init-completed' });
    return;
  }

  if (isInitializing) {
    return;
  }

  isInitializing = true;

  try {
    console.log('Worker: Initializing FilesetResolver...');

    const wasmUrl = `${self.location.origin}/wasm`;
    const modelUrl = `${self.location.origin}/models/hand_landmarker.task`;

    console.log(`Worker: Loading WASM from: ${wasmUrl}`);
    console.log(`Worker: Loading model from: ${modelUrl}`);

    const useSimd = await detectSimd();

    console.log(`Worker: SIMD support detected: ${useSimd}`);

    const vision = await FilesetResolver.forVisionTasks(wasmUrl, useSimd);

    console.log('Worker: FilesetResolver initialized successfully.');

    /**
     * We intentionally fetch the model ourselves and provide it through
     * modelAssetBuffer.
     *
     * This avoids relying on MediaPipe's internal model URL resolution,
     * which is useful for Nova's Vite/Tauri development setup.
     */
    console.log(`Worker: Fetching model binary from: ${modelUrl}`);

    const response = await fetch(modelUrl);

    if (!response.ok) {
      throw new Error(
        `Failed to fetch hand landmarker model: ${response.status} ${response.statusText}`,
      );
    }

    const modelBuffer = await response.arrayBuffer();

    if (modelBuffer.byteLength === 0) {
      throw new Error('Hand landmarker model is empty.');
    }

    console.log(`Worker: Model binary loaded successfully (${modelBuffer.byteLength} bytes).`);

    /**
     * Nova needs two-hand support for future gestures such as:
     * - Double Pinch
     * - Double Fist
     * - Two-hand interactions
     *
     * We still keep gesture interpretation outside this worker.
     *
     * GPU delegate is preferred for lower latency (~10-20ms vs 40-80ms CPU).
     * Falls back to CPU if GPU is unavailable (e.g. no WebGL in worker).
     */
    try {
      handLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetBuffer: new Uint8Array(modelBuffer.slice(0)),
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        // Gap 6 fix: engine only consumes landmarksArray[0].
        // Keep at 1 until two-hand gestures (double-pinch, two-hand zoom) are implemented.
        // To re-enable: bump back to 2 and update gestureEngine.ts to handle both hands.
        numHands: 1,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
      console.log('Worker: Using GPU delegate.');
    } catch {
      console.warn('Worker: GPU delegate unavailable, falling back to CPU.');
      handLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetBuffer: new Uint8Array(modelBuffer),
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        numHands: 1,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
      console.log('Worker: Using CPU delegate (fallback).');
    }

    lastTimestamp = -1;

    console.log('Worker: HandLandmarker created successfully.');

    self.postMessage({
      type: 'init-completed',
    });
  } catch (error: unknown) {
    handLandmarker = null;

    console.error('Worker initialization error:', error);

    postWorkerError(error);
  } finally {
    isInitializing = false;
  }
}

/**
 * Processes a single video frame.
 *
 * IMPORTANT:
 * This function returns raw MediaPipe results only.
 * Gesture detection is handled later by gestureEngine.ts.
 */
function processFrame(imageBitmap: ImageBitmap | undefined | null, timestamp: number): void {
  if (!imageBitmap) {
    self.postMessage({
      type: 'error',
      message: 'No ImageBitmap received for processing.',
    });

    return;
  }

  if (!handLandmarker) {
    closeImageBitmap(imageBitmap);

    self.postMessage({
      type: 'error',
      message: 'HandLandmarker not initialized.',
    });

    return;
  }

  try {
    /**
     * MediaPipe VIDEO mode requires monotonically increasing timestamps.
     *
     * If a timestamp arrives out of order, clamp it to the next valid
     * millisecond rather than allowing MediaPipe to throw.
     */
    const safeTimestamp =
      Number.isFinite(timestamp) && timestamp >= 0
        ? Math.max(timestamp, lastTimestamp + 1)
        : lastTimestamp + 1;

    const results = handLandmarker.detectForVideo(imageBitmap, safeTimestamp);

    lastTimestamp = safeTimestamp;

    /**
     * IMPORTANT:
     * Close the transferred ImageBitmap after MediaPipe has finished
     * processing the frame.
     */
    closeImageBitmap(imageBitmap);

    /**
     * Keep the result object intact.
     *
     * gestureEngine.ts will consume:
     * - landmarks
     * - worldLandmarks
     * - handedness
     *
     * without making the worker responsible for gesture semantics.
     */
    self.postMessage({
      type: 'results',
      results,
      timestamp: safeTimestamp,
    });
  } catch (error: unknown) {
    closeImageBitmap(imageBitmap);

    console.error('Worker frame processing error:', error);

    postWorkerError(error);
  }
}

self.onmessage = async (event: MessageEvent) => {
  const message = event.data;

  if (!message || typeof message !== 'object') {
    postWorkerError(new Error('Invalid worker message.'));
    return;
  }

  const { type, data } = message;

  switch (type) {
    case 'init': {
      await initializeHandLandmarker();
      break;
    }

    case 'process': {
      const imageBitmap = data?.imageBitmap as ImageBitmap | undefined;
      const timestamp = Number(data?.timestamp);

      processFrame(imageBitmap, timestamp);
      break;
    }

    case 'dispose': {
      try {
        handLandmarker?.close();
      } catch (error) {
        console.warn('Worker: Failed to close HandLandmarker cleanly.', error);
      } finally {
        handLandmarker = null;
        isInitializing = false;
        lastTimestamp = -1;
      }

      self.postMessage({
        type: 'disposed',
      });

      break;
    }

    default: {
      console.warn(`Worker: Unknown message type "${String(type)}".`);

      self.postMessage({
        type: 'error',
        message: `Unknown worker message type: ${String(type)}`,
      });
    }
  }
};
