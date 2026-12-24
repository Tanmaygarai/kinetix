import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { FingerStates, HandLabel } from './vision';

export type StudioMode =
  | 'airwrite'
  | 'music'
  | 'slash'
  | 'trainer'
  | 'draw'
  | 'particles'
  | 'objects'
  | 'galaxy'
  | 'magic';

export type ParticleFormation =
  | 'sphere'
  | 'waves'
  | 'explosion'
  | 'galaxy'
  | 'heart'
  | 'spiral'
  | 'dna';

export type DesignerShapeType =
  | 'cube'
  | 'sphere'
  | 'torus'
  | 'cylinder'
  | 'cone'
  | 'icosahedron'
  | 'dodecahedron'
  | 'torusKnot';

export type DesignerMaterialPreset = 'studio' | 'metallic' | 'glass' | 'neon' | 'matte';

export type LightingPreset = 'studio' | 'cool' | 'dramatic';

export type GalaxyPalette = 'cosmic' | 'amber' | 'aurora';

export type GraphicsQuality = 'low' | 'medium' | 'high';

export type StudioGestureType =
  | 'idle'
  | 'open-palm'
  | 'fist'
  | 'pinch'
  | 'point'
  | 'peace'
  | 'swipe-left'
  | 'swipe-right'
  | 'swipe-up'
  | 'swipe-down'
  | 'two-hand-expand'
  | 'two-hand-compress';

export interface DesignerObjectSpec {
  id: string;
  name: string;
  shape: DesignerShapeType;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: number;
  color: string;
  material: DesignerMaterialPreset;
  wireframe: boolean;
}

export interface RawHandData {
  label: HandLabel;
  confidence: number;
  landmarks: NormalizedLandmark[];
  fingerCount: number;
  fingers: FingerStates;
  palmCenter: { x: number; y: number };
  indexTip: { x: number; y: number };
  thumbTip: { x: number; y: number };
  pinchRatio: number;
  isPinching: boolean;
}

export interface StudioHandSummary {
  detected: boolean;
  label: HandLabel;
  fingerCount: number;
  pinchDistance: number;
  palmX: number;
  palmY: number;
  gesture: StudioGestureType;
}

export interface StudioHandTelemetry {
  handsDetected: number;
  left: StudioHandSummary;
  right: StudioHandSummary;
  gesture: StudioGestureType;
  twoHandDistance: number | null;
  fps: number;
  activeParticles: number;
  paused: boolean;
  strokeCount: number;
}

export interface StudioSettings {
  handSensitivity: number; // 0.5 - 2.0
  gestureSmoothing: number; // 0.1 - 0.85
  rotationSensitivity: number; // 0.5 - 2.5
  zoomSensitivity: number; // 0.5 - 2.5
  particleDensity: number; // 0.35 - 1.0
  animationSpeed: number; // 0.25 - 2.5
  graphicsQuality: GraphicsQuality;
  enableGestures: boolean;
  enableSound: boolean;
}

export interface StudioActionHandle {
  resetCamera: () => void;
  resetSelectedObject: () => void;
  triggerBurst: () => void;
  togglePause: () => void;
  undoDrawStroke: () => void;
  clearDrawing: () => void;
  saveDrawingSnapshot: () => void;
}
