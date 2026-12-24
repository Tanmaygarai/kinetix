import { FilesetResolver, HandLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CDN_MODEL_PATH,
  CDN_WASM_PATH,
  createEmptyHand,
  createEmptyTelemetry,
  LOCAL_MODEL_PATH,
  LOCAL_WASM_PATH,
} from '../config/defaults';
import type {
  CameraErrorInfo,
  CameraStatus,
  HandLabel,
  TelemetrySnapshot,
  UserSettings,
} from '../types/vision';
import { renderHandsOverlay, type RenderedHand } from './canvasRenderer';
import {
  countExtendedFingers,
  detectRawFingerStates,
  FingerCountSmoother,
  getPalmCenter,
} from './fingerCounter';
import type { RawHandData } from '../types/studio';
import { VirtualMouseGestureEngine, type GestureActionEvent } from './gestureEngine';

export interface CursorDomState {
  x: number;
  y: number;
  visible: boolean;
  gesture: TelemetrySnapshot['currentGesture'];
  isDragging: boolean;
  isPinching: boolean;
  isRightPinching: boolean;
}

interface UseHandTrackerOptions {
  settings: UserSettings;
  onGestureAction: (event: GestureActionEvent) => void;
  onCursorFrame: (state: CursorDomState) => void;
  onHandsFrame?: (hands: RawHandData[]) => void;
  suppressVirtualMouse?: boolean;
}

export interface VideoDeviceOption {
  deviceId: string;
  label: string;
  isVirtual: boolean;
}

const VIRTUAL_CAMERA_REGEX =
  /ivcam|e2esoft|droidcam|iriun|camo|obs|virtual|epoccam|manycam|snap camera|ndi|splitcam|xsplit|vdo\.ninja|kinoni|reincubate|elgato/i;

function isVirtualCameraLabel(label: string): boolean {
  return VIRTUAL_CAMERA_REGEX.test(label);
}

function isInsideIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

function mapMediaError(error: unknown): CameraErrorInfo {
  if (error instanceof DOMException) {
    const lowerMsg = (error.message || '').toLowerCase();
    switch (error.name) {
      case 'NotAllowedError':
      case 'PermissionDeniedError': {
        const policyBlocked =
          lowerMsg.includes('permissions policy') ||
          lowerMsg.includes('permission policy') ||
          lowerMsg.includes('disallowed');
        if (policyBlocked || isInsideIframe()) {
          return {
            code: 'permission-denied',
            title: 'Camera blocked in preview window',
            message:
              'This embedded preview frame cannot grant camera access directly, or the browser denied permission.',
            suggestion:
              'Copy the app URL and open it in a normal browser tab (Chrome/Edge), allow Camera permission from the address bar icon, and retry.',
          };
        }
        return {
          code: 'permission-denied',
          title: 'Camera permission denied',
          message: 'Access to your webcam or virtual camera app was blocked by the browser.',
          suggestion:
            'Click the camera/site-settings icon in your browser address bar, set Camera to Allow, and verify Camera access is enabled in Windows/macOS Privacy settings.',
        };
      }
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return {
          code: 'no-camera',
          title: 'No camera detected',
          message: 'We could not find an active webcam connected to this device.',
          suggestion: 'Connect a USB webcam or enable your built-in camera, then click Retry.',
        };
      case 'NotReadableError':
      case 'TrackStartError':
        return {
          code: 'busy',
          title: 'Camera is in use',
          message: 'Another application or browser tab is currently using your webcam.',
          suggestion: 'Close Zoom, Meet, or other camera tabs and try starting again.',
        };
      case 'OverconstrainedError':
        return {
          code: 'no-camera',
          title: 'Requested camera unavailable',
          message: 'The selected camera mode is not supported by this hardware.',
          suggestion: 'Switch camera facing mode in Settings or disconnect external adapters.',
        };
      default:
        return {
          code: 'unknown',
          title: 'Camera could not start',
          message: error.message || 'An unexpected media device error occurred.',
          suggestion: 'Check your camera connection and ensure you are running on HTTPS or localhost.',
        };
    }
  }
  return {
    code: 'unknown',
    title: 'Camera could not start',
    message: error instanceof Error ? error.message : 'An unexpected error occurred.',
    suggestion: 'Reload the page and try again.',
  };
}

async function createHandLandmarkerInstance(): Promise<{
  landmarker: HandLandmarker;
  source: 'local' | 'cdn';
}> {
  const attempts: Array<{ source: 'local' | 'cdn'; wasm: string; model: string }> = [
    { source: 'local', wasm: LOCAL_WASM_PATH, model: LOCAL_MODEL_PATH },
    { source: 'cdn', wasm: CDN_WASM_PATH, model: CDN_MODEL_PATH },
  ];

  let lastError: unknown = null;

  for (const attempt of attempts) {
    try {
      const vision = await FilesetResolver.forVisionTasks(attempt.wasm);
      // Try GPU delegate first for high FPS, fall back to CPU automatically
      try {
        const landmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: attempt.model,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.55,
          minHandPresenceConfidence: 0.55,
          minTrackingConfidence: 0.5,
        });
        return { landmarker, source: attempt.source };
      } catch {
        const landmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: attempt.model,
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.55,
          minHandPresenceConfidence: 0.55,
          minTrackingConfidence: 0.5,
        });
        return { landmarker, source: attempt.source };
      }
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError ?? new Error('Unable to load MediaPipe Hand Landmarker model.');
}

export function useHandTracker({
  settings,
  onGestureAction,
  onCursorFrame,
  onHandsFrame,
  suppressVirtualMouse = false,
}: UseHandTrackerOptions) {
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('stopped');
  const [errorInfo, setErrorInfo] = useState<CameraErrorInfo | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(() => createEmptyTelemetry());
  const [availableCameras, setAvailableCameras] = useState<VideoDeviceOption[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [sourceType, setSourceType] = useState<'webcam' | 'window'>('webcam');
  const [permissionState, setPermissionState] = useState<'granted' | 'denied' | 'prompt' | 'unknown'>('unknown');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const landmarkerRef = useRef<HandLandmarker | null>(null);
  const modelSourceRef = useRef<'local' | 'cdn' | null>(null);
  const rafRef = useRef<number | null>(null);
  const activeRef = useRef(false);
  const startInFlightRef = useRef(false);
  const lastVideoTimeRef = useRef(-1);
  const lastUiPushRef = useRef(0);
  const frameTimestampsRef = useRef<number[]>([]);
  const lastSeenHandRef = useRef<number>(0);
  const controlHandLabelRef = useRef<HandLabel | null>(null);
  const cameraLabelRef = useRef<string>('');

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const onGestureActionRef = useRef(onGestureAction);
  onGestureActionRef.current = onGestureAction;

  const onCursorFrameRef = useRef(onCursorFrame);
  onCursorFrameRef.current = onCursorFrame;

  const onHandsFrameRef = useRef(onHandsFrame);
  onHandsFrameRef.current = onHandsFrame;

  const suppressMouseRef = useRef(suppressVirtualMouse);
  suppressMouseRef.current = suppressVirtualMouse;

  const fingerSmootherRef = useRef(new FingerCountSmoother());
  const gestureEngineRef = useRef(new VirtualMouseGestureEngine());

  // Probe camera permission status quietly if Permissions API is available
  useEffect(() => {
    let mounted = true;
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'camera' as PermissionName })
        .then((status) => {
          if (!mounted) return;
          setPermissionState(status.state);
          status.onchange = () => {
            if (mounted) setPermissionState(status.state);
          };
        })
        .catch(() => {
          if (mounted) setPermissionState('unknown');
        });
    }
    return () => {
      mounted = false;
    };
  }, []);

  const refreshDevices = useCallback(async (): Promise<VideoDeviceOption[]> => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      return [];
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices
        .filter((d) => d.kind === 'videoinput')
        .map((d, idx) => {
          const label = d.label || `Camera ${idx + 1}`;
          return {
            deviceId: d.deviceId,
            label,
            isVirtual: isVirtualCameraLabel(label),
          };
        });
      setAvailableCameras(videoInputs);
      return videoInputs;
    } catch {
      return [];
    }
  }, []);

  // Enumerate cameras on mount and auto-refresh when virtual cameras (iVCam, DroidCam, etc.) connect
  useEffect(() => {
    void refreshDevices();
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.addEventListener) {
      return;
    }
    const handleDeviceChange = () => {
      void refreshDevices();
    };
    navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange);
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange);
    };
  }, [refreshDevices]);

  const clearCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }, []);

  const stopCamera = useCallback((preserveError = false) => {
    activeRef.current = false;
    startInFlightRef.current = false;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    // Release any active drag cleanly
    gestureEngineRef.current.handleTrackingLost((evt) => {
      onGestureActionRef.current(evt);
    });
    gestureEngineRef.current.reset();
    fingerSmootherRef.current.reset();
    controlHandLabelRef.current = null;
    lastVideoTimeRef.current = -1;
    frameTimestampsRef.current = [];

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
      streamRef.current = null;
    }

    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }

    clearCanvas();
    onHandsFrameRef.current?.([]);

    onCursorFrameRef.current({
      x: 0,
      y: 0,
      visible: false,
      gesture: 'idle',
      isDragging: false,
      isPinching: false,
      isRightPinching: false,
    });

    if (!preserveError) {
      setErrorInfo(null);
      setCameraStatus('stopped');
    }

    setTelemetry(createEmptyTelemetry());
  }, [clearCanvas]);

  const attachVideoElement = useCallback((video: HTMLVideoElement | null) => {
    videoRef.current = video;
    if (video) {
      video.muted = true;
      video.playsInline = true;
      if (streamRef.current && video.srcObject !== streamRef.current) {
        video.srcObject = streamRef.current;
        video.onloadedmetadata = () => {
          video.play().catch(() => {
            // Autoplay fallback
          });
        };
        video.play().catch(() => {
          // Autoplay promise may resolve once metadata loads
        });
      }
    }
  }, []);

  const runLoop = useCallback(() => {
    if (!activeRef.current) return;

    const video = videoRef.current;
    const canvas = canvasRef.current;
    const landmarker = landmarkerRef.current;
    const cfg = settingsRef.current;

    if (video && canvas && landmarker && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
      // Match canvas backing resolution to video stream dimensions for crisp landmark alignment
      if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
      }

      const nowMs = performance.now();

      if (video.currentTime !== lastVideoTimeRef.current) {
        lastVideoTimeRef.current = video.currentTime;

        let result;
        try {
          result = landmarker.detectForVideo(video, nowMs);
        } catch {
          result = null;
        }

        // Real FPS measurement using rolling 30-frame window
        const timestamps = frameTimestampsRef.current;
        timestamps.push(nowMs);
        while (timestamps.length > 0 && nowMs - timestamps[0] > 1000) {
          timestamps.shift();
        }
        const fps = timestamps.length;

        const leftHand = createEmptyHand('Left');
        const rightHand = createEmptyHand('Right');
        const renderedHands: RenderedHand[] = [];

        const rawLandmarksList = result?.landmarks ?? [];
        const rawHandednessList = result?.handedness ?? [];

        // Track which anatomical labels were observed this frame
        const seenLabels = new Set<HandLabel>();

        // Normalize MediaPipe handedness:
        // MediaPipe assumes a mirrored/selfie input when predicting handedness.
        // Because we pass the raw unflipped <video> stream to detectForVideo,
        // flipping the predicted label maps accurately to the user's true Left & Right hands
        // for front-facing webcams. Users can also flip manually via Settings if needed.
        const shouldFlipLabel = cfg.facingMode === 'user' ? !cfg.swapHandedness : cfg.swapHandedness;

        const parsedHands: Array<{
          label: HandLabel;
          confidence: number;
          landmarks: NormalizedLandmark[];
        }> = [];

        for (let i = 0; i < rawLandmarksList.length && i < 2; i++) {
          const lm = rawLandmarksList[i];
          const category = rawHandednessList[i]?.[0];
          const rawName = category?.categoryName === 'Left' ? 'Left' : 'Right';
          const mappedLabel: HandLabel = shouldFlipLabel ? (rawName === 'Left' ? 'Right' : 'Left') : rawName;
          const confidence = category?.score ?? 0.9;

          parsedHands.push({
            label: mappedLabel,
            confidence,
            landmarks: lm,
          });
        }

        // Edge case: if two hands momentarily receive the same label from MediaPipe,
        // assign left-most on mirrored screen to Left and right-most to Right.
        if (parsedHands.length === 2 && parsedHands[0].label === parsedHands[1].label) {
          const x0 = cfg.mirrorCamera ? 1 - parsedHands[0].landmarks[0].x : parsedHands[0].landmarks[0].x;
          const x1 = cfg.mirrorCamera ? 1 - parsedHands[1].landmarks[0].x : parsedHands[1].landmarks[0].x;
          if (x0 <= x1) {
            parsedHands[0].label = 'Left';
            parsedHands[1].label = 'Right';
          } else {
            parsedHands[0].label = 'Right';
            parsedHands[1].label = 'Left';
          }
        }

        // Pick primary pointer hand (prefer Right hand, keep sticky while visible to avoid jumping)
        let controlHand: (typeof parsedHands)[number] | null = null;
        if (parsedHands.length === 1) {
          controlHand = parsedHands[0];
          controlHandLabelRef.current = controlHand.label;
        } else if (parsedHands.length === 2) {
          const sticky = parsedHands.find((h) => h.label === controlHandLabelRef.current);
          const right = parsedHands.find((h) => h.label === 'Right');
          controlHand = sticky ?? right ?? parsedHands[0];
          controlHandLabelRef.current = controlHand.label;
        } else {
          controlHandLabelRef.current = null;
        }

        let currentGesture: TelemetrySnapshot['currentGesture'] = 'idle';
        let cursorX = 0;
        let cursorY = 0;
        let normX = 0.5;
        let normY = 0.5;
        let cursorVisible = false;
        let isDragging = false;
        let isPinching = false;
        let isRightPinching = false;

        const rawHandsForStudio: RawHandData[] = [];
        const suppressMouse = suppressMouseRef.current;

        for (const h of parsedHands) {
          seenLabels.add(h.label);
          const rawFingers = detectRawFingerStates(h.landmarks);
          const smoothedFingers = fingerSmootherRef.current.update(h.label, rawFingers);
          const count = countExtendedFingers(smoothedFingers);
          const palm = getPalmCenter(h.landmarks);
          const indexTip = h.landmarks[8];
          const thumbTip = h.landmarks[4];

          // Compute normalized pinch ratio independent of hand distance from camera
          const wrist = h.landmarks[0];
          const midMcp = h.landmarks[9];
          const palmScale = Math.max(
            0.04,
            Math.hypot(midMcp.x - wrist.x, midMcp.y - wrist.y)
          );
          const thumbIndexDist = Math.hypot(thumbTip.x - indexTip.x, thumbTip.y - indexTip.y);
          let pinchRatio = thumbIndexDist / palmScale;
          const pinchThreshold = 0.44 * (0.75 + cfg.gestureSensitivity * 0.25);
          let handPinching = pinchRatio < pinchThreshold;
          let handRightPinching = false;

          const isControl = controlHand?.label === h.label;

          if (isControl && !suppressMouse) {
            lastSeenHandRef.current = nowMs;
            const out = gestureEngineRef.current.process(
              h.landmarks,
              smoothedFingers,
              cfg,
              nowMs,
              (deferred) => onGestureActionRef.current(deferred)
            );
            currentGesture = out.gesture;
            cursorX = out.cursorX;
            cursorY = out.cursorY;
            normX = out.normX;
            normY = out.normY;
            pinchRatio = out.pinchRatio;
            cursorVisible = cfg.enableVirtualCursor;
            isDragging = out.isDragging;
            isPinching = out.isPinching;
            isRightPinching = out.isRightPinching;
            handPinching = out.isPinching;
            handRightPinching = out.isRightPinching;

            for (const evt of out.events) {
              onGestureActionRef.current(evt);
            }
          } else if (isControl) {
            lastSeenHandRef.current = nowMs;
          }

          const target = h.label === 'Left' ? leftHand : rightHand;
          target.detected = true;
          target.confidence = h.confidence;
          target.fingerCount = count;
          target.fingers = smoothedFingers;
          target.palmCenter = palm;
          target.indexTip = { x: indexTip.x, y: indexTip.y };
          target.pinchRatio = pinchRatio;

          rawHandsForStudio.push({
            label: h.label,
            confidence: h.confidence,
            landmarks: h.landmarks,
            fingerCount: count,
            fingers: smoothedFingers,
            palmCenter: palm,
            indexTip: { x: indexTip.x, y: indexTip.y },
            thumbTip: { x: thumbTip.x, y: thumbTip.y },
            pinchRatio,
            isPinching: handPinching,
          });

          renderedHands.push({
            label: h.label,
            landmarks: h.landmarks,
            fingerCount: count,
            isControlHand: isControl,
            isPinching: handPinching,
            isRightPinching: handRightPinching,
            pinchRatio,
          });
        }

        // Emit raw 21-landmark hand data to 3D Gesture Studio without React re-renders
        onHandsFrameRef.current?.(rawHandsForStudio);

        // Clear smoother buffers for hands no longer visible
        if (!seenLabels.has('Left')) fingerSmootherRef.current.reset('Left');
        if (!seenLabels.has('Right')) fingerSmootherRef.current.reset('Right');

        if (parsedHands.length === 0 || suppressMouse) {
          if (parsedHands.length === 0 && nowMs - lastSeenHandRef.current > 240) {
            gestureEngineRef.current.handleTrackingLost((evt) => {
              onGestureActionRef.current(evt);
            });
          }
          onCursorFrameRef.current({
            x: cursorX,
            y: cursorY,
            visible: false,
            gesture: 'idle',
            isDragging: false,
            isPinching: false,
            isRightPinching: false,
          });
        } else {
          onCursorFrameRef.current({
            x: cursorX,
            y: cursorY,
            visible: cursorVisible,
            gesture: currentGesture,
            isDragging,
            isPinching,
            isRightPinching,
          });
        }

        // Draw live skeleton overlay
        const ctx = canvas.getContext('2d');
        if (ctx) {
          renderHandsOverlay(ctx, canvas.width, canvas.height, renderedHands, {
            mirror: cfg.mirrorCamera,
            showSkeleton: cfg.enableSkeletonOverlay,
            showFingerLabels: cfg.enableFingerCounter,
            showActiveZone: cfg.enableVirtualCursor,
            gestureSensitivity: cfg.gestureSensitivity,
          });
        }

        // Throttle React state updates to ~18Hz so UI stays silky smooth at 60 FPS video
        if (nowMs - lastUiPushRef.current >= 55) {
          lastUiPushRef.current = nowMs;

          let trackingStatus: TelemetrySnapshot['trackingStatus'] = 'tracking-lost';
          if (parsedHands.length > 0) {
            const hasActiveGesture =
              currentGesture !== 'idle' && currentGesture !== 'move';
            trackingStatus = hasActiveGesture ? 'gesture-recognized' : 'hand-detected';
          }

          setTelemetry({
            trackingStatus,
            handsDetected: parsedHands.length,
            leftHand,
            rightHand,
            totalFingers: leftHand.fingerCount + rightHand.fingerCount,
            currentGesture,
            cursor: {
              x: cursorX,
              y: cursorY,
              normX,
              normY,
              visible: cursorVisible,
            },
            fps,
            modelSource: modelSourceRef.current,
            activeControlHand: controlHand?.label ?? null,
            cameraLabel: cameraLabelRef.current,
          });
        }
      }
    }

    rafRef.current = requestAnimationFrame(runLoop);
  }, []);

  const startCamera = useCallback(
    async (override?: { deviceId?: string; facingMode?: 'user' | 'environment' }) => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setErrorInfo({
          code: 'unsupported',
          title: 'Browser not supported',
          message: 'Your browser does not support webcam access via getUserMedia().',
          suggestion: 'Use a modern version of Chrome, Edge, Safari, or Firefox over HTTPS or localhost.',
        });
        setCameraStatus('error');
        return;
      }

      // Guard against duplicate clicks while camera is already requesting/loading/running
      if (!override && (startInFlightRef.current || activeRef.current)) {
        return;
      }

      // Stop any existing stream first
      stopCamera(false);
      startInFlightRef.current = true;
      setErrorInfo(null);
      setSourceType('webcam');
      setCameraStatus('requesting');

      const deviceId = override?.deviceId !== undefined ? override.deviceId : selectedDeviceId;
      const facing = override?.facingMode ?? settingsRef.current.facingMode;

      const primaryConstraints: MediaTrackConstraints = deviceId
        ? {
            deviceId: { exact: deviceId },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          }
        : {
            facingMode: { ideal: facing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          };

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: primaryConstraints,
          audio: false,
        });
      } catch (err) {
        const canRetryBasic =
          err instanceof DOMException &&
          (err.name === 'OverconstrainedError' ||
            err.name === 'NotFoundError' ||
            err.name === 'DevicesNotFoundError' ||
            err.name === 'TypeError');
        if (canRetryBasic) {
          try {
            // Try simple default video stream (clears stale deviceId or unsupported 720p constraint)
            stream = await navigator.mediaDevices.getUserMedia({
              video: true,
              audio: false,
            });
            if (deviceId) setSelectedDeviceId('');
          } catch (retryErr) {
            startInFlightRef.current = false;
            const info = mapMediaError(retryErr);
            setErrorInfo(info);
            if (info.code === 'permission-denied') setPermissionState('denied');
            setCameraStatus(
              info.code === 'permission-denied'
                ? 'permission-denied'
                : info.code === 'no-camera'
                ? 'no-camera'
                : 'error'
            );
            return;
          }
        } else {
          startInFlightRef.current = false;
          const info = mapMediaError(err);
          setErrorInfo(info);
          if (info.code === 'permission-denied') setPermissionState('denied');
          setCameraStatus(
            info.code === 'permission-denied'
              ? 'permission-denied'
              : info.code === 'no-camera'
              ? 'no-camera'
              : 'error'
          );
          return;
        }
      }

      // User might have stopped camera while waiting for permission dialog
      if (!startInFlightRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      setPermissionState('granted');
      streamRef.current = stream;

      const videoTrack = stream.getVideoTracks()[0];
      cameraLabelRef.current = videoTrack?.label || 'Webcam';
      if (videoTrack) {
        videoTrack.onended = () => {
          setErrorInfo({
            code: 'disconnected',
            title: 'Camera disconnected',
            message: 'The active webcam stream ended unexpectedly.',
            suggestion: 'Reconnect your camera and click Start Camera to resume tracking.',
          });
          setCameraStatus('error');
          stopCamera(true);
        };
      }

      // Attach stream to video element immediately so user sees live preview even while model initializes
      if (videoRef.current) {
        const v = videoRef.current;
        v.muted = true;
        v.playsInline = true;
        v.srcObject = stream;
        v.onloadedmetadata = () => {
          v.play().catch(() => {
            // Safe fallback
          });
        };
        try {
          await v.play();
        } catch {
          // Safe fallback if play awaits metadata
        }
      }

      await refreshDevices();

      // Load MediaPipe Hand Landmarker model once and reuse across camera restarts.
      // Even if model loading fails, KEEP the live camera stream active so camera preview & Sticks mode still work!
      if (!landmarkerRef.current) {
        setCameraStatus('loading-model');
        try {
          const loaded = await createHandLandmarkerInstance();
          landmarkerRef.current = loaded.landmarker;
          modelSourceRef.current = loaded.source;
        } catch {
          modelSourceRef.current = null;
        }
      }

      // Ensure video is still active (user might have clicked Stop while model loaded)
      if (!streamRef.current) {
        startInFlightRef.current = false;
        return;
      }

      startInFlightRef.current = false;
      activeRef.current = true;
      setCameraStatus('active');
      setTelemetry({
        ...createEmptyTelemetry(),
        trackingStatus: 'tracking-lost',
        modelSource: modelSourceRef.current,
        cameraLabel: cameraLabelRef.current,
      });
      rafRef.current = requestAnimationFrame(runLoop);
    },
    [refreshDevices, runLoop, selectedDeviceId, stopCamera]
  );

  const startWindowCapture = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
      setErrorInfo({
        code: 'unsupported',
        title: 'Window capture not supported',
        message: 'Your browser does not support capturing an app window via getDisplayMedia().',
        suggestion: 'Use Chrome or Edge on desktop, or select a virtual camera driver like iVCam or DroidCam instead.',
      });
      setCameraStatus('error');
      return;
    }

    stopCamera(false);
    setErrorInfo(null);
    setSourceType('window');
    setCameraStatus('requesting');

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 30, max: 60 },
        },
        audio: false,
      });
    } catch (err) {
      if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError')) {
        // User cancelled window picker — return quietly to stopped state
        setCameraStatus('stopped');
        setSourceType('webcam');
        return;
      }
      setErrorInfo(mapMediaError(err));
      setCameraStatus('error');
      setSourceType('webcam');
      return;
    }

    streamRef.current = stream;
    const videoTrack = stream.getVideoTracks()[0];
    cameraLabelRef.current = videoTrack?.label || 'App Window';
    if (videoTrack) {
      videoTrack.onended = () => {
        stopCamera(false);
        setSourceType('webcam');
      };
    }

    if (videoRef.current) {
      videoRef.current.srcObject = stream;
      try {
        await videoRef.current.play();
      } catch {
        // Safe fallback if play awaits metadata
      }
    }

    if (!landmarkerRef.current) {
      setCameraStatus('loading-model');
      try {
        const loaded = await createHandLandmarkerInstance();
        landmarkerRef.current = loaded.landmarker;
        modelSourceRef.current = loaded.source;
      } catch (err) {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        if (videoRef.current) videoRef.current.srcObject = null;
        setErrorInfo({
          code: 'model-error',
          title: 'Hand tracking model failed to load',
          message:
            err instanceof Error
              ? err.message
              : 'Could not initialize the MediaPipe Hand Landmarker model.',
          suggestion:
            'Check your network connection or reload the page. WebGL and WebAssembly must be enabled.',
        });
        setCameraStatus('error');
        return;
      }
    }

    if (!streamRef.current) return;

    activeRef.current = true;
    setCameraStatus('active');
    setTelemetry({
      ...createEmptyTelemetry(),
      trackingStatus: 'tracking-lost',
      modelSource: modelSourceRef.current,
      cameraLabel: cameraLabelRef.current,
    });
    rafRef.current = requestAnimationFrame(runLoop);
  }, [runLoop, stopCamera]);

  const selectCamera = useCallback(
    async (deviceId: string) => {
      setSelectedDeviceId(deviceId);
      if (activeRef.current) {
        await startCamera({ deviceId });
      }
    },
    [startCamera]
  );

  // Release camera tracks & MediaPipe resources cleanly on unmount
  useEffect(() => {
    return () => {
      activeRef.current = false;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (landmarkerRef.current) {
        landmarkerRef.current.close();
        landmarkerRef.current = null;
      }
    };
  }, []);

  return {
    cameraStatus,
    errorInfo,
    telemetry,
    availableCameras,
    selectedDeviceId,
    sourceType,
    permissionState,
    attachVideoElement,
    canvasRef,
    startCamera,
    startWindowCapture,
    stopCamera: () => stopCamera(false),
    selectCamera,
    refreshDevices,
  };
}
