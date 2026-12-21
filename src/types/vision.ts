export type AppRoute = 'overview' | 'dashboard' | 'playground' | 'studio' | 'scanner' | 'gestures' | 'settings';

export type CameraStatus =
  | 'stopped'
  | 'requesting'
  | 'loading-model'
  | 'active'
  | 'permission-denied'
  | 'no-camera'
  | 'error';

export type TrackingStatus = 'camera-stopped' | 'tracking-lost' | 'hand-detected' | 'gesture-recognized';

export type HandLabel = 'Left' | 'Right';

export type GestureType =
  | 'idle'
  | 'move'
  | 'left-click'
  | 'double-click'
  | 'right-click'
  | 'drag'
  | 'scroll-up'
  | 'scroll-down';

export interface FingerStates {
  thumb: boolean;
  index: boolean;
  middle: boolean;
  ring: boolean;
  pinky: boolean;
}

export interface TrackedHandSummary {
  detected: boolean;
  label: HandLabel;
  confidence: number;
  fingerCount: number;
  fingers: FingerStates;
  palmCenter: { x: number; y: number } | null;
  indexTip: { x: number; y: number } | null;
  pinchRatio: number | null;
}

export interface TelemetrySnapshot {
  trackingStatus: TrackingStatus;
  handsDetected: number;
  leftHand: TrackedHandSummary;
  rightHand: TrackedHandSummary;
  totalFingers: number;
  currentGesture: GestureType;
  cursor: {
    x: number; // viewport px
    y: number; // viewport px
    normX: number; // 0..1
    normY: number; // 0..1
    visible: boolean;
  };
  fps: number;
  modelSource: 'local' | 'cdn' | null;
  activeControlHand: HandLabel | null;
  cameraLabel: string;
}

export interface UserSettings {
  cursorSensitivity: number; // 0.5 to 2.5
  gestureSensitivity: number; // 0.5 to 1.5 (higher = easier pinch)
  smoothing: number; // 0.1 (snappy) to 0.85 (ultra smooth)
  enableLeftClick: boolean;
  enableRightClick: boolean;
  enableScrolling: boolean;
  enableFingerCounter: boolean;
  enableSkeletonOverlay: boolean;
  enableVirtualCursor: boolean;
  mirrorCamera: boolean;
  swapHandedness: boolean;
  scrollTarget: 'panel' | 'page';
  facingMode: 'user' | 'environment';
}

export interface GestureEventLog {
  id: string;
  gesture: GestureType;
  target: string;
  timestamp: string;
  detail?: string;
}

export interface CameraErrorInfo {
  code: 'permission-denied' | 'no-camera' | 'busy' | 'unsupported' | 'model-error' | 'disconnected' | 'unknown';
  title: string;
  message: string;
  suggestion: string;
}

export interface Point2D {
  x: number;
  y: number;
}

export type InputMode = 'webcam' | 'mobile-screen';

export type MobileConnectionStatus =
  | 'disconnected'
  | 'creating-session'
  | 'waiting-for-mobile'
  | 'signaling-connected'
  | 'connecting-webrtc'
  | 'connected'
  | 'reconnecting'
  | 'error';

export interface MobileIceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface MobileSessionInfo {
  sessionId: string;
  mobileToken: string;
  httpUrl: string;
  wsUrl: string;
  expiresAt: number;
  qrDataUrl: string;
  pairingJson: string;
  hasTurn: boolean;
}

export interface MobilePeerMeta {
  deviceName?: string;
  width?: number;
  height?: number;
}

export interface MobileStreamStats {
  width: number;
  height: number;
  fps: number;
  bitrateKbps: number;
  iceState: string;
  connectionState: string;
}

