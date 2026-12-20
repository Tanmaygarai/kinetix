import type { FingerStates, GestureType, TelemetrySnapshot, TrackedHandSummary, UserSettings } from '../types/vision';

export const SETTINGS_STORAGE_KEY = 'kinetix_user_settings_v1';

export const DEFAULT_SETTINGS: UserSettings = {
  cursorSensitivity: 1.25,
  gestureSensitivity: 1.0,
  smoothing: 0.48,
  enableLeftClick: true,
  enableRightClick: true,
  enableScrolling: true,
  enableFingerCounter: true,
  enableSkeletonOverlay: true,
  enableVirtualCursor: true,
  mirrorCamera: true,
  swapHandedness: false,
  scrollTarget: 'panel',
  facingMode: 'user',
};

export const EMPTY_FINGERS: FingerStates = {
  thumb: false,
  index: false,
  middle: false,
  ring: false,
  pinky: false,
};

export function createEmptyHand(label: 'Left' | 'Right'): TrackedHandSummary {
  return {
    detected: false,
    label,
    confidence: 0,
    fingerCount: 0,
    fingers: { ...EMPTY_FINGERS },
    palmCenter: null,
    indexTip: null,
    pinchRatio: null,
  };
}

export function createEmptyTelemetry(): TelemetrySnapshot {
  return {
    trackingStatus: 'camera-stopped',
    handsDetected: 0,
    leftHand: createEmptyHand('Left'),
    rightHand: createEmptyHand('Right'),
    totalFingers: 0,
    currentGesture: 'idle',
    cursor: {
      x: 0,
      y: 0,
      normX: 0.5,
      normY: 0.5,
      visible: false,
    },
    fps: 0,
    modelSource: null,
    activeControlHand: null,
    cameraLabel: '',
  };
}

export const GESTURE_LABELS: Record<GestureType, string> = {
  idle: 'Idle',
  move: 'Move Cursor',
  'left-click': 'Left Click',
  'double-click': 'Double Click',
  'right-click': 'Right Click',
  drag: 'Dragging',
  'scroll-up': 'Scroll Up',
  'scroll-down': 'Scroll Down',
};

export function loadSettings(): UserSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<UserSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      cursorSensitivity: clamp(Number(parsed.cursorSensitivity ?? DEFAULT_SETTINGS.cursorSensitivity), 0.5, 2.5),
      gestureSensitivity: clamp(Number(parsed.gestureSensitivity ?? DEFAULT_SETTINGS.gestureSensitivity), 0.5, 1.5),
      smoothing: clamp(Number(parsed.smoothing ?? DEFAULT_SETTINGS.smoothing), 0.1, 0.85),
      scrollTarget: parsed.scrollTarget === 'page' ? 'page' : 'panel',
      facingMode: parsed.facingMode === 'environment' ? 'environment' : 'user',
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: UserSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota or private mode storage restrictions
  }
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export const MEDIAPIPE_VERSION = '1.5.0';
export const LOCAL_WASM_PATH = '/mediapipe/wasm';
export const LOCAL_MODEL_PATH = '/mediapipe/hand_landmarker.task';
export const CDN_WASM_PATH = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`;
export const CDN_MODEL_PATH =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
