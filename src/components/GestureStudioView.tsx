import {
  AlertTriangle,
  Box,
  Camera,
  CameraOff,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleDot,
  Copy,
  Download,
  Eraser,
  FileText,
  Hand,
  Highlighter,
  Loader2,
  Maximize2,
  Minimize2,
  MonitorUp,
  Move,
  Music,
  Orbit,
  Pause,
  PenTool,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Shapes,
  SlidersHorizontal,
  Sparkles,
  Square,
  SwitchCamera,
  Swords,
  Trash2,
  Type,
  Undo2,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type RefObject,
} from 'react';
import { AirMusicCanvas } from '../studio/AirMusicCanvas';
import { AirSlashCanvas } from '../studio/AirSlashCanvas';
import {
  AIR_WRITE_COLORS,
  AirWritingCanvas,
  type AirBrushStyle,
  type AirManualTool,
  type AirPageInfo,
  type AirWriteBgMode,
  type AirWriteModeState,
  type AirWritingHandle,
} from '../studio/AirWritingCanvas';
import type { AirOcrResult } from '../studio/airOcrService';
import { GestureTrainerCanvas } from '../studio/GestureTrainerCanvas';
import { StudioCanvas } from '../studio/StudioCanvas';
import { studioSound } from '../studio/soundEffects';
import type {
  DesignerMaterialPreset,
  DesignerObjectSpec,
  DesignerShapeType,
  GalaxyPalette,
  GraphicsQuality,
  LightingPreset,
  ParticleFormation,
  RawHandData,
  StudioActionHandle,
  StudioGestureType,
  StudioHandTelemetry,
  StudioMode,
  StudioSettings,
} from '../types/studio';
import type { CameraErrorInfo, CameraStatus, UserSettings } from '../types/vision';
import type { VideoDeviceOption } from '../vision/useHandTracker';

interface GestureStudioViewProps {
  cameraStatus: CameraStatus;
  errorInfo: CameraErrorInfo | null;
  sourceType: 'webcam' | 'window';
  cameraLabel: string;
  userSettings: UserSettings;
  availableCameras: VideoDeviceOption[];
  selectedDeviceId: string;
  attachVideoElement: (video: HTMLVideoElement | null) => void;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  rawHandsRef: MutableRefObject<RawHandData[]>;
  onStartCamera: () => void;
  onStartWindowCapture: () => void;
  onStopCamera: () => void;
  onFlipFacingMode: () => void;
  onSelectCamera: (deviceId: string) => void;
  onRefreshCameras: () => Promise<VideoDeviceOption[]>;
}

const STUDIO_SETTINGS_KEY = 'kinetix_studio_settings_v1';

const DEFAULT_STUDIO_SETTINGS: StudioSettings = {
  handSensitivity: 1.1,
  gestureSmoothing: 0.45,
  rotationSensitivity: 1.15,
  zoomSensitivity: 1.2,
  particleDensity: 0.85,
  animationSpeed: 1.0,
  graphicsQuality: 'medium',
  enableGestures: true,
  enableSound: true,
};

function loadStudioSettings(): StudioSettings {
  try {
    const raw = localStorage.getItem(STUDIO_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_STUDIO_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<StudioSettings>;
    return { ...DEFAULT_STUDIO_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_STUDIO_SETTINGS };
  }
}

function saveStudioSettings(next: StudioSettings): void {
  try {
    localStorage.setItem(STUDIO_SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

const MODE_TABS: Array<{ id: StudioMode; label: string; icon: typeof Sparkles }> = [
  { id: 'airwrite', label: 'Air Writing', icon: PenTool },
  { id: 'music', label: 'Air Piano & Beats', icon: Music },
  { id: 'slash', label: 'Hand Slash', icon: Swords },
  { id: 'trainer', label: 'Gesture Trainer', icon: Hand },
  { id: 'draw', label: '3D Draw', icon: Pencil },
  { id: 'particles', label: 'Particle Art', icon: Sparkles },
  { id: 'objects', label: '3D Object Designer', icon: Box },
  { id: 'galaxy', label: 'Galaxy Explorer', icon: Orbit },
  { id: 'magic', label: 'Magic Gesture Art', icon: Wand2 },
];

const FORMATIONS: Array<{ id: ParticleFormation; label: string }> = [
  { id: 'sphere', label: 'Sphere' },
  { id: 'waves', label: 'Waves' },
  { id: 'explosion', label: 'Explosion' },
  { id: 'galaxy', label: 'Galaxy' },
  { id: 'heart', label: 'Heart' },
  { id: 'spiral', label: 'Spiral' },
  { id: 'dna', label: 'DNA' },
];

const SHAPES: Array<{ id: DesignerShapeType; label: string }> = [
  { id: 'cube', label: 'Cube' },
  { id: 'sphere', label: 'Sphere' },
  { id: 'torus', label: 'Torus' },
  { id: 'cylinder', label: 'Cylinder' },
  { id: 'cone', label: 'Cone' },
  { id: 'icosahedron', label: 'Icosahedron' },
  { id: 'dodecahedron', label: 'Dodecahedron' },
  { id: 'torusKnot', label: 'Torus Knot' },
];

const MATERIAL_PRESETS: Array<{ id: DesignerMaterialPreset; label: string }> = [
  { id: 'studio', label: 'Studio' },
  { id: 'metallic', label: 'Metallic' },
  { id: 'glass', label: 'Glass' },
  { id: 'neon', label: 'Neon' },
  { id: 'matte', label: 'Matte' },
];

const COLOR_SWATCHES = [
  '#0ea5e9',
  '#06b6d4',
  '#6366f1',
  '#8b5cf6',
  '#ec4899',
  '#10b981',
  '#f59e0b',
  '#334155',
];

const LIGHTING_PRESETS: Array<{ id: LightingPreset; label: string }> = [
  { id: 'studio', label: 'Studio' },
  { id: 'cool', label: 'Cool Rim' },
  { id: 'dramatic', label: 'Dramatic' },
];

const GALAXY_PALETTES: Array<{ id: GalaxyPalette; label: string; dot: string }> = [
  { id: 'cosmic', label: 'Cosmic', dot: 'bg-sky-500' },
  { id: 'amber', label: 'Amber', dot: 'bg-amber-500' },
  { id: 'aurora', label: 'Aurora', dot: 'bg-emerald-500' },
];

const GESTURE_LABELS: Record<StudioGestureType, string> = {
  idle: 'Idle / Tracking',
  'open-palm': 'Open Palm',
  fist: 'Closed Fist',
  pinch: 'Pinch',
  point: 'Index Point',
  peace: 'Peace (V-Sign)',
  'swipe-left': 'Swipe Left',
  'swipe-right': 'Swipe Right',
  'swipe-up': 'Swipe Up',
  'swipe-down': 'Swipe Down',
  'two-hand-expand': 'Two-Hand Expand',
  'two-hand-compress': 'Two-Hand Compress',
};

const MODE_GESTURE_GUIDE: Record<
  StudioMode,
  Array<{ match: StudioGestureType[]; pose: string; action: string }>
> = {
  airwrite: [
    { match: ['point'], pose: '1 Finger (Index)', action: 'Write / Draw ink' },
    { match: ['pinch'], pose: 'Pinch (Thumb+Index)', action: 'Grab & move word' },
    { match: ['peace'], pose: '2 Fingers (V-Sign)', action: 'Pause · Hold to color' },
    { match: ['open-palm'], pose: 'Open Palm (4+)', action: 'Erase ink under ring' },
    { match: ['two-hand-expand', 'two-hand-compress'], pose: 'Two Hands', action: 'Zoom/pan or L-size' },
  ],
  music: [
    { match: ['open-palm', 'point'], pose: '10 Fingertips', action: 'Play keys & drum pads' },
    { match: ['idle'], pose: 'Mouse / Touch', action: 'Click any key or pad' },
  ],
  slash: [
    { match: ['point'], pose: 'Fast Index Swipe', action: 'Slice neon orbs' },
    { match: ['idle'], pose: 'Avoid Red X Bombs', action: 'Keep combo & lives' },
  ],
  trainer: [
    { match: ['open-palm', 'pinch', 'fist', 'peace'], pose: 'Hold Any Pose', action: 'Match saved gesture' },
    { match: ['swipe-left', 'swipe-right', 'swipe-up', 'swipe-down'], pose: 'Fast Hand Swipe', action: 'Triggers swipe HUD' },
  ],
  draw: [
    { match: ['pinch'], pose: 'Pinch (Thumb + Index)', action: 'Draw smooth 3D tube' },
    { match: ['point'], pose: 'Index Finger Up', action: 'Aim glowing nib' },
    { match: ['open-palm'], pose: 'Open Palm (4+ fingers)', action: 'Lift pen / stop stroke' },
    { match: ['two-hand-expand', 'two-hand-compress'], pose: 'Two Hands', action: 'Rotate art & zoom' },
  ],
  particles: [
    { match: ['open-palm'], pose: 'Open Palm', action: 'Expand formation' },
    { match: ['fist'], pose: 'Closed Fist', action: 'Gather tightly' },
    { match: ['pinch'], pose: 'Pinch', action: 'Attract & burst' },
    { match: ['two-hand-expand', 'two-hand-compress'], pose: 'Two Hands', action: 'Scale apart / together' },
  ],
  objects: [
    { match: ['point'], pose: 'Index Finger Up', action: 'Point to select' },
    { match: ['pinch'], pose: 'Pinch', action: 'Grab & move object' },
    { match: ['idle', 'fist'], pose: 'Move Hand', action: 'Rotate selected' },
    { match: ['open-palm'], pose: 'Open Palm', action: 'Release object' },
  ],
  galaxy: [
    { match: ['idle', 'point', 'fist'], pose: 'Move Hand', action: 'Rotate galaxy' },
    { match: ['pinch'], pose: 'Pinch + Up / Down', action: 'Zoom in / out' },
    { match: ['open-palm'], pose: 'Hold Open Palm', action: 'Pause / resume spin' },
    { match: ['two-hand-expand', 'two-hand-compress'], pose: 'Two Hands', action: 'Tilt & zoom view' },
  ],
  magic: [
    { match: ['idle', 'open-palm', 'point'], pose: 'Wave Fingertips', action: 'Trails & neon ribbons' },
    { match: ['pinch'], pose: 'Pinch', action: 'Explosion & wave ring' },
    { match: ['two-hand-expand', 'two-hand-compress'], pose: 'Two Hands', action: 'Dual-hand ribbons' },
  ],
};

function getLiveActionHint(mode: StudioMode, telemetry: StudioHandTelemetry): string {
  if (telemetry.handsDetected === 0) {
    if (mode === 'airwrite') return '1 finger: write · Pinch: grab · 2 fingers: color · Palm: erase · 2 hands: zoom';
    if (mode === 'music') return 'Tap keys or drum pads with all 10 fingertips (or mouse/touch)';
    if (mode === 'slash') return 'Swipe fast with index finger to slice orbs · Avoid red X bombs';
    if (mode === 'trainer') return 'Record any custom hand pose and assign an action';
    if (mode === 'draw') return 'Pinch hand (or drag mouse) to draw in 3D · Two hands rotate · Switch to Orbit to spin';
    if (mode === 'particles') return 'Move hand: interact · Pinch: attract · Fist: gather · Open palm: expand';
    if (mode === 'objects') return 'Point: select · Pinch: grab & move · Move hand: rotate · Two hands: zoom';
    if (mode === 'galaxy') return 'Move hand: rotate · Pinch: zoom · Hold open palm: pause · Two hands: tilt';
    return 'Wave fingertips: trails & ribbons · Pinch or click: burst & energy wave';
  }
  if (telemetry.handsDetected === 2) {
    if (mode === 'airwrite') return 'Two hands — Spread to zoom/pan, or write with Right + size with Left';
    if (mode === 'music') return 'Both hands live — Play chords and beats with all 10 fingers!';
    if (mode === 'slash') return 'Dual blade mode active — Slash with both hands!';
    if (mode === 'trainer') return 'Hand detected — Check wrist twist dial & saved pose matches';
    return mode === 'draw'
      ? 'Two hands active — Move left/right to rotate drawing, apart/together to zoom'
      : 'Two hands active — Move apart/together to zoom or scale';
  }
  switch (mode) {
    case 'airwrite':
      if (telemetry.gesture === 'point') return '1 Finger — Writing smooth ink';
      if (telemetry.gesture === 'pinch') return 'Pinch — Grabbing & moving writing';
      if (telemetry.gesture === 'peace') return '2 Fingers (V) — Hold briefly to switch color';
      if (telemetry.gesture === 'open-palm') return 'Open Palm — Wipe to erase writing';
      if (telemetry.gesture === 'fist') return 'Fist — Pen lifted (Idle)';
      return 'Show 1 finger to draw, pinch to move, palm to erase';
    case 'music':
      return '10-finger touch active — Tap piano keys or drum pads!';
    case 'slash':
      return 'Blade armed — Slash fast across glowing orbs!';
    case 'trainer':
      return 'Tracking hand pose, wrist angle & swipe velocity';
    case 'draw':
      if (telemetry.gesture === 'pinch') return 'Pinch held — Drawing smooth 3D stroke';
      if (telemetry.gesture === 'open-palm') return 'Open palm — Pen lifted';
      if (telemetry.gesture === 'point') return 'Index finger aiming — Pinch thumb + index to draw';
      return 'Hand tracked — Pinch thumb + index to draw';
    case 'particles':
      if (telemetry.gesture === 'pinch') return 'Pinch active — Attracting particles';
      if (telemetry.gesture === 'open-palm') return 'Open palm — Expanding particles';
      if (telemetry.gesture === 'fist') return 'Closed fist — Gathering particles';
      return 'Move hand to push and spin particles';
    case 'objects':
      if (telemetry.gesture === 'pinch') return 'Pinch held — Moving selected object';
      if (telemetry.gesture === 'point') return 'Index finger — Aim at an object to select';
      if (telemetry.gesture === 'open-palm') return 'Open palm — Object released';
      return 'Move hand to rotate selected object';
    case 'galaxy':
      if (telemetry.gesture === 'pinch') return 'Pinch held — Move up/down to zoom';
      if (telemetry.gesture === 'open-palm') return 'Open palm — Hold briefly to pause/resume';
      return 'Move hand to orbit the galaxy';
    case 'magic':
      if (telemetry.gesture === 'pinch') return 'Pinch — Energy burst triggered!';
      return 'Wave fingertips to paint trails & ribbons';
  }
}

const INITIAL_OBJECTS: DesignerObjectSpec[] = [
  {
    id: 'obj-initial-knot',
    name: 'Torus Knot 1',
    shape: 'torusKnot',
    position: [-1.4, 0.1, 0],
    rotation: [0.3, 0.4, 0],
    scale: 1.0,
    color: '#0ea5e9',
    material: 'studio',
    wireframe: false,
  },
  {
    id: 'obj-initial-ico',
    name: 'Icosahedron 1',
    shape: 'icosahedron',
    position: [1.5, -0.05, 0.3],
    rotation: [0.1, 0.6, 0.2],
    scale: 0.95,
    color: '#8b5cf6',
    material: 'metallic',
    wireframe: false,
  },
];

const EMPTY_TELEMETRY: StudioHandTelemetry = {
  handsDetected: 0,
  left: {
    detected: false,
    label: 'Left',
    fingerCount: 0,
    pinchDistance: 0,
    palmX: 0.5,
    palmY: 0.5,
    gesture: 'idle',
  },
  right: {
    detected: false,
    label: 'Right',
    fingerCount: 0,
    pinchDistance: 0,
    palmX: 0.5,
    palmY: 0.5,
    gesture: 'idle',
  },
  gesture: 'idle',
  twoHandDistance: null,
  fps: 0,
  activeParticles: 0,
  paused: false,
  strokeCount: 0,
};

export function GestureStudioView({
  cameraStatus,
  errorInfo,
  sourceType,
  cameraLabel,
  userSettings,
  availableCameras,
  selectedDeviceId,
  attachVideoElement,
  canvasRef,
  rawHandsRef,
  onStartCamera,
  onStartWindowCapture,
  onStopCamera,
  onFlipFacingMode,
  onSelectCamera,
  onRefreshCameras,
}: GestureStudioViewProps) {
  const [mode, setMode] = useState<StudioMode>('airwrite');
  const [formation, setFormation] = useState<ParticleFormation>('galaxy');
  const [objects, setObjects] = useState<DesignerObjectSpec[]>(INITIAL_OBJECTS);
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(INITIAL_OBJECTS[0].id);
  const [lightingPreset, setLightingPreset] = useState<LightingPreset>('studio');
  const [galaxyPalette, setGalaxyPalette] = useState<GalaxyPalette>('cosmic');
  const [galaxySpeed, setGalaxySpeed] = useState<number>(1.0);
  const [drawColor, setDrawColor] = useState<string>('#22d3ee');
  const [drawBrushSize, setDrawBrushSize] = useState<number>(0.08);
  const [drawGlow, setDrawGlow] = useState<boolean>(true);
  const [drawMirror, setDrawMirror] = useState<boolean>(false);
  const [drawTool, setDrawTool] = useState<'draw' | 'orbit'>('draw');
  // Live AR Air Writing Pro controls
  const [airColor, setAirColor] = useState<string>(AIR_WRITE_COLORS[0].hex);
  const [airLineWidth, setAirLineWidth] = useState<number>(5);
  const [airEraserRadius, setAirEraserRadius] = useState<number>(60);
  const [airGlow, setAirGlow] = useState<boolean>(true);
  const [airBgMode, setAirBgMode] = useState<AirWriteBgMode>('ar');
  const [airBrushStyle, setAirBrushStyle] = useState<AirBrushStyle>('pen');
  const [airShapeSnap, setAirShapeSnap] = useState<boolean>(true);
  const [airManualTool, setAirManualTool] = useState<AirManualTool>('draw');
  const [airShowSkeleton, setAirShowSkeleton] = useState<boolean>(true);
  const [airModeState, setAirModeState] = useState<AirWriteModeState>('IDLE');
  const [airPageInfo, setAirPageInfo] = useState<AirPageInfo>({ current: 1, total: 1 });
  const [airZoom, setAirZoom] = useState<number>(1);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recSeconds, setRecSeconds] = useState<number>(0);

  // OCR & Air Math Solver UI state
  const [ocrBusy, setOcrBusy] = useState<boolean>(false);
  const [ocrResult, setOcrResult] = useState<AirOcrResult | null>(null);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [ocrCopied, setOcrCopied] = useState<boolean>(false);

  const [studioSettings, setStudioSettings] = useState<StudioSettings>(() => loadStudioSettings());
  const [telemetry, setTelemetry] = useState<StudioHandTelemetry>(EMPTY_TELEMETRY);

  const [dockOpen, setDockOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [expandedFullscreen, setExpandedFullscreen] = useState(false);
  const activeFullscreen = expandedFullscreen || isFullscreen;
  const [refreshing, setRefreshing] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const webcamVideoRef = useRef<HTMLVideoElement | null>(null);
  const studioRef = useRef<StudioActionHandle | null>(null);
  const airRef = useRef<AirWritingHandle | null>(null);
  const objectCounterRef = useRef(3);

  const handleWebcamVideoRef = useCallback(
    (node: HTMLVideoElement | null) => {
      webcamVideoRef.current = node;
      attachVideoElement(node);
    },
    [attachVideoElement]
  );

  const selectedObject = useMemo(
    () => objects.find((o) => o.id === selectedObjectId) ?? null,
    [objects, selectedObjectId]
  );

  const updateStudioSettings = useCallback((patch: Partial<StudioSettings>) => {
    setStudioSettings((prev) => {
      const next = { ...prev, ...patch };
      saveStudioSettings(next);
      return next;
    });
  }, []);

  const handleResetStudioSettings = useCallback(() => {
    setStudioSettings({ ...DEFAULT_STUDIO_SETTINGS });
    saveStudioSettings(DEFAULT_STUDIO_SETTINGS);
  }, []);

  const handleAddObject = useCallback(
    (shape: DesignerShapeType) => {
      const idx = objectCounterRef.current++;
      const label = SHAPES.find((s) => s.id === shape)?.label ?? 'Object';
      const offsetAngle = (idx * 1.7) % (Math.PI * 2);
      const radius = 0.8 + (idx % 3) * 0.7;
      const newObj: DesignerObjectSpec = {
        id: `obj-${Date.now()}-${idx}`,
        name: `${label} ${idx}`,
        shape,
        position: [
          Number((Math.cos(offsetAngle) * radius).toFixed(2)),
          Number(((idx % 2) * 0.45 - 0.1).toFixed(2)),
          Number((Math.sin(offsetAngle) * radius * 0.6).toFixed(2)),
        ],
        rotation: [0, 0, 0],
        scale: 1.0,
        color: COLOR_SWATCHES[idx % COLOR_SWATCHES.length],
        material: 'studio',
        wireframe: false,
      };
      setObjects((prev) => [...prev, newObj]);
      setSelectedObjectId(newObj.id);
      studioSound.playCreate(studioSettings.enableSound);
    },
    [studioSettings.enableSound]
  );

  const handleDeleteSelected = useCallback(() => {
    if (!selectedObjectId) return;
    setObjects((prev) => {
      const next = prev.filter((o) => o.id !== selectedObjectId);
      setSelectedObjectId(next[0]?.id ?? null);
      return next;
    });
    studioSound.playToggle(studioSettings.enableSound, false);
  }, [selectedObjectId, studioSettings.enableSound]);

  const handleUpdateSelected = useCallback(
    (patch: Partial<DesignerObjectSpec>) => {
      if (!selectedObjectId) return;
      setObjects((prev) =>
        prev.map((obj) => (obj.id === selectedObjectId ? { ...obj, ...patch } : obj))
      );
    },
    [selectedObjectId]
  );

  const handleToggleFullscreen = useCallback(async () => {
    if (activeFullscreen) {
      setExpandedFullscreen(false);
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch {
          // Ignore fullscreen exit errors
        }
      }
      return;
    }
    setExpandedFullscreen(true);
  }, [activeFullscreen]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (!activeFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [activeFullscreen]);

  // Keyboard fallback shortcuts (ignored while typing/adjusting inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      const key = e.key.toLowerCase();
      if (key === 'escape' && expandedFullscreen) {
        setExpandedFullscreen(false);
        return;
      }
      const activeHandle = mode === 'airwrite' ? airRef.current : studioRef.current;
      if (key === 'h') {
        setDockOpen((prev) => !prev);
      } else if (key === 'r' && mode !== 'airwrite') {
        studioRef.current?.resetCamera();
      } else if (key === 'z' && (e.ctrlKey || e.metaKey) && (mode === 'draw' || mode === 'airwrite')) {
        e.preventDefault();
        activeHandle?.undoDrawStroke();
      } else if (key === 'c' && mode === 'airwrite' && !e.ctrlKey && !e.metaKey) {
        airRef.current?.clearDrawing();
      } else if (e.code === 'Space') {
        e.preventDefault();
        if (mode === 'particles' || mode === 'magic' || mode === 'airwrite') {
          activeHandle?.triggerBurst();
        } else if (mode !== 'draw') {
          studioRef.current?.togglePause();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expandedFullscreen, mode]);

  const handleRunOcr = useCallback(async () => {
    const handle = airRef.current;
    if (!handle || ocrBusy) return;
    setOcrBusy(true);
    setOcrError(null);
    try {
      const res = await handle.recognizeOcr();
      if (!res.text && !res.math) {
        setOcrResult(null);
        setOcrError('No readable handwriting detected yet. Write clearly and try again.');
      } else {
        setOcrResult(res);
        studioSound.playCreate(studioSettings.enableSound);
      }
    } catch {
      setOcrError('Could not load local OCR engine. Check internet once to cache it.');
    } finally {
      setOcrBusy(false);
    }
  }, [ocrBusy, studioSettings.enableSound]);

  const handleSpeakOcr = useCallback((res: AirOcrResult) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const spoken = res.math ? `${res.math.expression} equals ${res.math.formatted}` : res.text;
      const u = new SpeechSynthesisUtterance(spoken);
      u.lang = 'en-US';
      window.speechSynthesis.speak(u);
    } catch {
      // Ignore speech synthesis failures
    }
  }, []);

  const handleCopyOcr = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setOcrCopied(true);
      window.setTimeout(() => setOcrCopied(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  }, []);

  const handleRefreshCameras = async () => {
    setRefreshing(true);
    try {
      await onRefreshCameras();
    } finally {
      window.setTimeout(() => setRefreshing(false), 300);
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const isRunning = cameraStatus === 'active';
  const isBusy = cameraStatus === 'requesting' || cameraStatus === 'loading-model';
  const hasError =
    cameraStatus === 'error' ||
    cameraStatus === 'permission-denied' ||
    cameraStatus === 'no-camera';
  const isDarkCanvas = mode !== 'objects';

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-gradient-to-b from-white via-sky-50/50 to-slate-50">
      <div className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6 lg:px-8">
        {/* Top studio header */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
              3D Gesture Studio
            </h1>
            <p className="mt-0.5 text-sm text-slate-600">
              Interactive Three.js workspace powered by real-time two-hand MediaPipe tracking and mouse fallback.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Mode switcher */}
            <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-xs">
              {MODE_TABS.map((tab) => {
                const Icon = tab.icon;
                const active = mode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setMode(tab.id);
                      setExpandedFullscreen(true);
                      studioSound.playSelect(studioSettings.enableSound);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-sky-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-sky-50 hover:text-sky-700'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Main workspace grid: Large 3D Canvas + Companion Webcam/Status Rail */}
        <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_330px]">
          {/* LEFT: Main Interactive 3D Viewport */}
          <section
            ref={viewportRef}
            className={
              activeFullscreen
                ? 'fixed inset-0 z-50 flex h-dvh w-screen flex-col overflow-hidden bg-white'
                : 'relative flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm'
            }
            style={activeFullscreen ? undefined : { minHeight: '610px' }}
          >
            {/* Compact viewport toolbar (above canvas, zero overlap) */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                {mode === 'airwrite' ? (
                  <span
                    className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-bold tracking-wider text-white ${
                      airModeState === 'DRAW'
                        ? 'bg-sky-600'
                        : airModeState === 'ERASE'
                        ? 'bg-rose-600'
                        : airModeState === 'GRAB'
                        ? 'bg-amber-500'
                        : airModeState === 'ZOOM'
                        ? 'bg-violet-600'
                        : 'bg-slate-800'
                    }`}
                  >
                    {airModeState}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                    <span
                      className={`inline-block h-2 w-2 rounded-full ${
                        telemetry.handsDetected > 0
                          ? 'bg-cyan-500'
                          : isRunning
                          ? 'bg-amber-500'
                          : 'bg-slate-300'
                      }`}
                    />
                    {MODE_TABS.find((t) => t.id === mode)?.label}
                  </span>
                )}
                <span className="text-slate-300">·</span>
                <span className="font-mono text-[11px] font-medium text-sky-700">
                  {GESTURE_LABELS[telemetry.gesture]}
                </span>
                <span className="hidden sm:inline text-slate-300">·</span>
                <span className="hidden sm:inline font-mono text-[11px] text-slate-600 tabular-nums">
                  {telemetry.fps > 0 ? `${telemetry.fps} FPS` : 'Measuring FPS'}
                </span>
                {telemetry.activeParticles > 0 && (
                  <>
                    <span className="hidden md:inline text-slate-300">·</span>
                    <span className="hidden md:inline font-mono text-[11px] text-slate-500 tabular-nums">
                      {telemetry.activeParticles.toLocaleString()} pts
                    </span>
                  </>
                )}
                {(mode === 'draw' || mode === 'airwrite') && (
                  <>
                    <span className="hidden md:inline text-slate-300">·</span>
                    <span className="hidden md:inline font-mono text-[11px] text-slate-500 tabular-nums">
                      {telemetry.strokeCount} stroke{telemetry.strokeCount === 1 ? '' : 's'}
                    </span>
                  </>
                )}
                {mode === 'airwrite' && Math.abs(airZoom - 1) > 0.04 && (
                  <span className="rounded bg-violet-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-violet-700 border border-violet-200">
                    {airZoom.toFixed(1)}x
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {mode === 'airwrite' && (
                  <>
                    {/* Multi-page stepper */}
                    <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50">
                      <button
                        type="button"
                        onClick={() => airRef.current?.prevPage()}
                        disabled={airPageInfo.current <= 1}
                        className="p-1.5 text-slate-600 hover:text-sky-700 disabled:opacity-35 cursor-pointer"
                        title="Previous page"
                        aria-label="Previous page"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                      </button>
                      <span className="px-1 font-mono text-[11px] font-semibold text-slate-800 tabular-nums">
                        {airPageInfo.current}/{airPageInfo.total}
                      </span>
                      <button
                        type="button"
                        onClick={() => airRef.current?.nextPage()}
                        disabled={airPageInfo.current >= airPageInfo.total}
                        className="p-1.5 text-slate-600 hover:text-sky-700 disabled:opacity-35 cursor-pointer"
                        title="Next page"
                        aria-label="Next page"
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => airRef.current?.addPage()}
                        className="border-l border-slate-200 p-1.5 text-sky-600 hover:bg-sky-50 cursor-pointer"
                        title="Add new page"
                        aria-label="Add new page"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {/* OCR + Air Math Solver */}
                    <button
                      type="button"
                      onClick={() => void handleRunOcr()}
                      disabled={ocrBusy || telemetry.strokeCount === 0}
                      className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-45 cursor-pointer"
                      title="Read handwritten text & solve math equations offline"
                    >
                      {ocrBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FileText className="h-3.5 w-3.5" />
                      )}
                      <span className="hidden sm:inline">{ocrBusy ? 'Reading...' : 'OCR / Math'}</span>
                    </button>

                    {/* Real WebM Video Recording */}
                    <button
                      type="button"
                      onClick={() => airRef.current?.toggleRecording()}
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
                        isRecording
                          ? 'bg-rose-600 text-white'
                          : 'border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                      }`}
                      title={isRecording ? 'Stop recording & download video' : 'Record Air Writing video (.webm)'}
                    >
                      {isRecording ? (
                        <Square className="h-3 w-3 fill-current" />
                      ) : (
                        <CircleDot className="h-3.5 w-3.5" />
                      )}
                      <span className="font-mono text-[11px] tabular-nums">
                        {isRecording
                          ? `REC ${String(Math.floor(recSeconds / 60)).padStart(2, '0')}:${String(
                              recSeconds % 60
                            ).padStart(2, '0')}`
                          : 'Rec'}
                      </span>
                    </button>
                  </>
                )}

                {(mode === 'draw' || mode === 'airwrite') && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        (mode === 'airwrite' ? airRef.current : studioRef.current)?.undoDrawStroke()
                      }
                      disabled={telemetry.strokeCount === 0}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-sky-400 hover:text-sky-700 disabled:opacity-45 cursor-pointer"
                      title="Undo last stroke (Ctrl+Z)"
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Undo</span>
                    </button>
                    {mode === 'airwrite' && (
                      <button
                        type="button"
                        onClick={() => airRef.current?.clearDrawing()}
                        disabled={telemetry.strokeCount === 0}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-45 cursor-pointer"
                        title="Clear board (C)"
                      >
                        <Eraser className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        (mode === 'airwrite' ? airRef.current : studioRef.current)?.saveDrawingSnapshot()
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 cursor-pointer"
                      title={mode === 'airwrite' ? 'Save Air Writing as PNG' : 'Save 3D drawing as PNG'}
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">PNG</span>
                    </button>
                  </>
                )}

                {(mode === 'particles' || mode === 'magic') && (
                  <button
                    type="button"
                    onClick={() => studioRef.current?.triggerBurst()}
                    className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-sky-600 to-violet-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:opacity-95 cursor-pointer"
                    title="Trigger explosion burst (Space)"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Burst
                  </button>
                )}

                {mode !== 'music' && mode !== 'slash' && mode !== 'trainer' && (
                  <button
                    type="button"
                    onClick={() =>
                      (mode === 'airwrite' ? airRef.current : studioRef.current)?.togglePause()
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:border-sky-400 hover:text-sky-700 cursor-pointer"
                    title="Pause / Resume"
                  >
                    {telemetry.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                  </button>
                )}

                {mode !== 'airwrite' && mode !== 'music' && mode !== 'slash' && mode !== 'trainer' && (
                  <button
                    type="button"
                    onClick={() => studioRef.current?.resetCamera()}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-sky-400 hover:text-sky-700 cursor-pointer"
                    title="Reset camera view (R)"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Reset</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => updateStudioSettings({ enableSound: !studioSettings.enableSound })}
                  className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:border-sky-400 hover:text-sky-700 cursor-pointer"
                  title={studioSettings.enableSound ? 'Mute studio audio' : 'Enable studio audio'}
                  aria-label="Toggle sound effects"
                >
                  {studioSettings.enableSound ? (
                    <Volume2 className="h-3.5 w-3.5 text-sky-600" />
                  ) : (
                    <VolumeX className="h-3.5 w-3.5" />
                  )}
                </button>

                {mode !== 'music' && mode !== 'slash' && mode !== 'trainer' && (
                  <button
                    type="button"
                    onClick={() => setDockOpen((prev) => !prev)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:border-sky-400 hover:text-sky-700 cursor-pointer"
                    title="Toggle bottom controls (H)"
                  >
                    {dockOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
                    <span className="hidden sm:inline">Controls</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleToggleFullscreen()}
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold cursor-pointer ${
                    activeFullscreen
                      ? 'bg-slate-900 text-white hover:bg-slate-800'
                      : 'border border-slate-200 bg-white text-slate-700 hover:border-sky-400 hover:text-sky-700'
                  }`}
                  title={activeFullscreen ? 'Exit fullscreen (Esc)' : 'Fullscreen workspace'}
                  aria-label={activeFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                >
                  {activeFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                  {activeFullscreen && <span className="hidden sm:inline">Exit</span>}
                </button>
              </div>
            </div>

            {activeFullscreen && (
              <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50/90 px-3 py-1.5">
                {MODE_TABS.map((tab) => {
                  const Icon = tab.icon;
                  const active = mode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setMode(tab.id);
                        studioSound.playSelect(studioSettings.enableSound);
                      }}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-sky-600 text-white shadow-xs'
                          : 'text-slate-600 hover:bg-white hover:text-sky-700'
                      }`}
                    >
                      <Icon className="h-3 w-3" />
                      {tab.label}
                    </button>
                  );
                })}
                <span className="ml-auto hidden shrink-0 pl-2 font-mono text-[10px] text-slate-400 md:inline">
                  Press Esc to exit
                </span>
              </div>
            )}

            {/* Active Canvas: Live AR Air Writing OR 3D WebGL Canvas */}
            <div className={`relative flex-1 ${activeFullscreen ? 'min-h-0' : 'min-h-[460px]'}`}>
              {mode === 'airwrite' ? (
                <AirWritingCanvas
                  ref={airRef}
                  videoRef={webcamVideoRef}
                  rawHandsRef={rawHandsRef}
                  settings={studioSettings}
                  mirrorCamera={userSettings.mirrorCamera}
                  cameraActive={isRunning}
                  activeColor={airColor}
                  lineWidth={airLineWidth}
                  eraserRadius={airEraserRadius}
                  glowEnabled={airGlow}
                  bgMode={airBgMode}
                  brushStyle={airBrushStyle}
                  shapeSnapEnabled={airShapeSnap}
                  manualTool={airManualTool}
                  showSkeleton={airShowSkeleton}
                  onChangeColor={setAirColor}
                  onChangeLineWidth={setAirLineWidth}
                  onStartCamera={onStartCamera}
                  onTelemetry={setTelemetry}
                  onAirModeChange={setAirModeState}
                  onPageInfoChange={setAirPageInfo}
                  onRecordingChange={(rec, secs) => {
                    setIsRecording(rec);
                    setRecSeconds(secs);
                  }}
                  onZoomChange={setAirZoom}
                />
              ) : mode === 'music' ? (
                <AirMusicCanvas
                  videoRef={webcamVideoRef}
                  rawHandsRef={rawHandsRef}
                  settings={studioSettings}
                  mirrorCamera={userSettings.mirrorCamera}
                  cameraActive={isRunning}
                  onStartCamera={onStartCamera}
                  onTelemetry={setTelemetry}
                />
              ) : mode === 'slash' ? (
                <AirSlashCanvas
                  videoRef={webcamVideoRef}
                  rawHandsRef={rawHandsRef}
                  settings={studioSettings}
                  mirrorCamera={userSettings.mirrorCamera}
                  cameraActive={isRunning}
                  onStartCamera={onStartCamera}
                  onTelemetry={setTelemetry}
                />
              ) : mode === 'trainer' ? (
                <GestureTrainerCanvas
                  videoRef={webcamVideoRef}
                  rawHandsRef={rawHandsRef}
                  settings={studioSettings}
                  mirrorCamera={userSettings.mirrorCamera}
                  cameraActive={isRunning}
                  onStartCamera={onStartCamera}
                  onNextMode={() => {
                    const idx = MODE_TABS.findIndex((t) => t.id === mode);
                    const nextTab = MODE_TABS[(idx + 1) % MODE_TABS.length];
                    setMode(nextTab.id);
                  }}
                  onTelemetry={setTelemetry}
                />
              ) : (
                <>
                  <StudioCanvas
                    ref={studioRef}
                    mode={mode}
                    formation={formation}
                    objects={objects}
                    selectedObjectId={selectedObjectId}
                    lightingPreset={lightingPreset}
                    galaxyPalette={galaxyPalette}
                    galaxySpeed={galaxySpeed}
                    drawColor={drawColor}
                    drawBrushSize={drawBrushSize}
                    drawGlow={drawGlow}
                    drawMirror={drawMirror}
                    drawTool={drawTool}
                    settings={studioSettings}
                    mirrorCamera={userSettings.mirrorCamera}
                    rawHandsRef={rawHandsRef}
                    onSelectObject={setSelectedObjectId}
                    onTelemetry={setTelemetry}
                  />

                  {/* Live corner instruction badge (solid/translucent background, NO backdrop-filter) */}
                  <div
                    className={`pointer-events-none absolute left-3 top-3 flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11px] font-medium ${
                      isDarkCanvas
                        ? telemetry.gesture === 'pinch'
                          ? 'bg-cyan-950/85 text-cyan-100 border border-cyan-400/50'
                          : 'bg-slate-950/80 text-sky-100 border border-sky-400/25'
                        : telemetry.gesture === 'pinch'
                        ? 'bg-sky-600 text-white border border-sky-700 shadow-xs'
                        : 'bg-white/95 text-slate-700 border border-slate-200 shadow-xs'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full shrink-0 ${
                        telemetry.handsDetected === 0
                          ? 'bg-slate-400'
                          : telemetry.gesture === 'pinch'
                          ? 'bg-emerald-400'
                          : telemetry.gesture === 'open-palm'
                          ? 'bg-amber-400'
                          : 'bg-cyan-400'
                      }`}
                    />
                    <span>{getLiveActionHint(mode, telemetry)}</span>
                  </div>
                </>
              )}

              {/* Visible camera status / error overlay during fullscreen AR modes */}
              {activeFullscreen && (isBusy || (hasError && errorInfo)) && (
                <div className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
                  <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 text-center shadow-2xl">
                    {isBusy ? (
                      <>
                        <Loader2 className="mx-auto h-7 w-7 animate-spin text-sky-600" />
                        <p className="mt-3 text-sm font-semibold text-slate-900">
                          {cameraStatus === 'requesting'
                            ? 'Opening camera...'
                            : 'Loading hand tracking model...'}
                        </p>
                        <p className="mt-1 text-xs text-slate-500">
                          Allow Camera access in your browser popup if prompted.
                        </p>
                      </>
                    ) : (
                      errorInfo && (
                        <>
                          <AlertTriangle className="mx-auto h-7 w-7 text-rose-600" />
                          <p className="mt-2.5 text-sm font-semibold text-slate-900">
                            {errorInfo.title}
                          </p>
                          <p className="mt-1 text-xs text-slate-600">{errorInfo.message}</p>
                          {errorInfo.suggestion && (
                            <p className="mt-1.5 text-[11px] text-slate-500">
                              {errorInfo.suggestion}
                            </p>
                          )}
                          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                            <button
                              type="button"
                              onClick={onStartCamera}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 cursor-pointer"
                            >
                              <Camera className="h-3.5 w-3.5" />
                              Retry Camera
                            </button>
                            <button
                              type="button"
                              onClick={onStartWindowCapture}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-sky-400 cursor-pointer"
                            >
                              <MonitorUp className="h-3.5 w-3.5 text-sky-600" />
                              Window
                            </button>
                            {errorInfo.code === 'permission-denied' && (
                              <button
                                type="button"
                                onClick={() => void handleCopyUrl()}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-sky-400 cursor-pointer"
                              >
                                {copiedUrl ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                                {copiedUrl ? 'Copied' : 'Copy URL'}
                              </button>
                            )}
                          </div>
                        </>
                      )
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* OCR & Air Math Result Strip */}
            {mode === 'airwrite' && (ocrResult || ocrError) && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-emerald-200 bg-emerald-50/90 px-4 py-2 text-xs">
                {ocrError ? (
                  <span className="font-medium text-rose-700">{ocrError}</span>
                ) : ocrResult ? (
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700 border border-emerald-200">
                      OCR · {ocrResult.confidence}%
                    </span>
                    <span className="font-display text-sm font-semibold text-slate-900">
                      {ocrResult.text || '(Math detected)'}
                    </span>
                    {ocrResult.math && (
                      <span className="rounded-lg bg-emerald-600 px-2.5 py-0.5 font-mono text-xs font-bold text-white">
                        {ocrResult.math.expression} = {ocrResult.math.formatted}
                      </span>
                    )}
                  </div>
                ) : null}

                <div className="flex items-center gap-1.5">
                  {ocrResult && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyOcr(
                            ocrResult.math
                              ? `${ocrResult.math.expression} = ${ocrResult.math.formatted}`
                              : ocrResult.text
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-sky-400 cursor-pointer"
                      >
                        {ocrCopied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                        {ocrCopied ? 'Copied' : 'Copy'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSpeakOcr(ocrResult)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-sky-400 cursor-pointer"
                      >
                        <Volume2 className="h-3 w-3" />
                        Speak
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const label = ocrResult.math
                            ? `= ${ocrResult.math.formatted}`
                            : ocrResult.text;
                          airRef.current?.stampTextOnBoard(label, ocrResult.math ? '#22c55e' : airColor);
                        }}
                        className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-sky-700 cursor-pointer"
                      >
                        <Type className="h-3 w-3" />
                        Place on Board
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setOcrResult(null);
                      setOcrError(null);
                    }}
                    className="rounded-md p-1 text-slate-500 hover:bg-white hover:text-slate-900 cursor-pointer"
                    aria-label="Close OCR result"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Collapsible Bottom Mode Control Dock (below canvas so 3D view stays clear) */}
            {dockOpen && mode !== 'music' && mode !== 'slash' && mode !== 'trainer' && (
              <div className="border-t border-slate-200 bg-slate-50/95 px-4 py-3">
                {mode === 'airwrite' && (
                  <div className="space-y-2.5">
                    {/* Row 1: Manual Tools, Brush Styles, Colors */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        {/* Tool Toggle: Draw / Grab / Erase */}
                        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                          {(
                            [
                              ['draw', 'Draw', PenTool, 'bg-sky-600 text-white'],
                              ['grab', 'Move', Move, 'bg-amber-500 text-white'],
                              ['erase', 'Erase', Eraser, 'bg-rose-600 text-white'],
                            ] as const
                          ).map(([id, label, Icon, activeCls]) => (
                            <button
                              key={id}
                              type="button"
                              onClick={() => setAirManualTool(id)}
                              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                                airManualTool === id
                                  ? activeCls
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              <Icon className="h-3 w-3" />
                              {label}
                            </button>
                          ))}
                        </div>

                        {/* Brush Style Selector */}
                        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                          {(
                            [
                              ['pen', 'Pen', PenTool],
                              ['highlighter', 'Highlight', Highlighter],
                              ['calligraphy', 'Calligraphy', Wand2],
                              ['laser', 'Laser', Sparkles],
                            ] as const
                          ).map(([id, label, Icon]) => (
                            <button
                              key={id}
                              type="button"
                              onClick={() => {
                                setAirBrushStyle(id);
                                setAirManualTool('draw');
                              }}
                              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold cursor-pointer ${
                                airBrushStyle === id
                                  ? id === 'laser'
                                    ? 'bg-rose-600 text-white'
                                    : 'bg-slate-900 text-white'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              <Icon className="h-3 w-3" />
                              <span className="hidden sm:inline">{label}</span>
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Ink Color Swatches */}
                      <div className="flex items-center gap-1">
                        {AIR_WRITE_COLORS.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => setAirColor(c.hex)}
                            className={`h-5 w-5 rounded-full border-2 cursor-pointer transition-transform hover:scale-110 ${
                              airColor.toLowerCase() === c.hex.toLowerCase()
                                ? 'border-slate-900 scale-110'
                                : 'border-slate-300'
                            }`}
                            style={{ backgroundColor: c.hex }}
                            title={c.name}
                            aria-label={`Ink color ${c.name}`}
                          />
                        ))}
                      </div>
                    </div>

                    {/* Row 2: Sliders, Board Mode, Smart Toggles */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1 border-t border-slate-200/70">
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                          Line
                          <input
                            type="range"
                            min={2}
                            max={20}
                            step={1}
                            value={airLineWidth}
                            onChange={(e) => setAirLineWidth(Number(e.target.value))}
                            className="w-16 accent-sky-600"
                          />
                          <span className="font-mono text-[11px] text-slate-800 w-4 tabular-nums">
                            {airLineWidth}
                          </span>
                        </label>

                        <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                          Eraser
                          <input
                            type="range"
                            min={30}
                            max={120}
                            step={5}
                            value={airEraserRadius}
                            onChange={(e) => setAirEraserRadius(Number(e.target.value))}
                            className="w-16 accent-rose-600"
                          />
                          <span className="font-mono text-[11px] text-slate-800 w-7 tabular-nums">
                            {airEraserRadius}
                          </span>
                        </label>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {/* Background mode: Live AR / Dark / Light */}
                        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                          {(
                            [
                              ['ar', 'Live AR'],
                              ['dark', 'Dark'],
                              ['light', 'Light'],
                            ] as const
                          ).map(([id, label]) => (
                            <button
                              key={id}
                              type="button"
                              onClick={() => setAirBgMode(id)}
                              className={`rounded-md px-2 py-1 text-[11px] font-semibold cursor-pointer ${
                                airBgMode === id
                                  ? 'bg-slate-900 text-white'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>

                        <button
                          type="button"
                          onClick={() => setAirShapeSnap((prev) => !prev)}
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                            airShapeSnap
                              ? 'bg-emerald-600 text-white'
                              : 'border border-slate-200 bg-white text-slate-700'
                          }`}
                          title="Auto-snap drawn circles, squares, triangles, lines & arrows"
                        >
                          <Shapes className="h-3 w-3" />
                          Shapes
                        </button>

                        <button
                          type="button"
                          onClick={() => setAirGlow((prev) => !prev)}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                            airGlow
                              ? 'bg-violet-600 text-white'
                              : 'border border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          Glow
                        </button>

                        <button
                          type="button"
                          onClick={() => setAirShowSkeleton((prev) => !prev)}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                            airShowSkeleton
                              ? 'bg-cyan-600 text-white'
                              : 'border border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          Skeleton
                        </button>

                        {Math.abs(airZoom - 1) > 0.04 && (
                          <button
                            type="button"
                            onClick={() => airRef.current?.resetBoardView()}
                            className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-2 py-1 text-[11px] font-semibold text-violet-700 hover:bg-violet-100 cursor-pointer"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Reset View
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {mode === 'draw' && (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {/* Draw vs Orbit tool toggle */}
                      <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                        <button
                          type="button"
                          onClick={() => setDrawTool('draw')}
                          className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                            drawTool === 'draw'
                              ? 'bg-sky-600 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Pencil className="h-3 w-3" />
                          Draw
                        </button>
                        <button
                          type="button"
                          onClick={() => setDrawTool('orbit')}
                          className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                            drawTool === 'orbit'
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Orbit className="h-3 w-3" />
                          Orbit
                        </button>
                      </div>

                      {/* Color swatches */}
                      <div className="flex items-center gap-1">
                        {['#22d3ee', '#38bdf8', '#a855f7', '#f472b6', '#34d399', '#fbbf24', '#ffffff'].map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            onClick={() => setDrawColor(hex)}
                            className={`h-5 w-5 rounded-full border-2 cursor-pointer transition-transform hover:scale-110 ${
                              drawColor === hex ? 'border-slate-900 scale-110' : 'border-slate-300'
                            }`}
                            style={{ backgroundColor: hex }}
                            aria-label={`Brush color ${hex}`}
                          />
                        ))}
                      </div>

                      {/* Brush size slider */}
                      <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                        Size
                        <input
                          type="range"
                          min={0.03}
                          max={0.18}
                          step={0.01}
                          value={drawBrushSize}
                          onChange={(e) => setDrawBrushSize(Number(e.target.value))}
                          className="w-20 accent-sky-600"
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDrawGlow((prev) => !prev)}
                        className={`rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                          drawGlow
                            ? 'bg-violet-600 text-white'
                            : 'border border-slate-200 bg-white text-slate-700'
                        }`}
                      >
                        Neon Glow
                      </button>
                      <button
                        type="button"
                        onClick={() => setDrawMirror((prev) => !prev)}
                        className={`rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                          drawMirror
                            ? 'bg-cyan-600 text-white'
                            : 'border border-slate-200 bg-white text-slate-700'
                        }`}
                      >
                        Mirror X
                      </button>
                      <button
                        type="button"
                        onClick={() => studioRef.current?.clearDrawing()}
                        disabled={telemetry.strokeCount === 0}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-45 cursor-pointer"
                      >
                        <Eraser className="h-3.5 w-3.5" />
                        Clear
                      </button>
                    </div>
                  </div>
                )}

                {mode === 'particles' && (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Formation
                      </span>
                      {FORMATIONS.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setFormation(f.id)}
                          className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                            formation === f.id
                              ? 'bg-sky-600 text-white shadow-xs'
                              : 'border border-slate-200 bg-white text-slate-700 hover:border-sky-400 hover:text-sky-700'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => studioRef.current?.triggerBurst()}
                      className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-semibold text-violet-700 hover:bg-violet-100 cursor-pointer"
                    >
                      Trigger Burst (Space)
                    </button>
                  </div>
                )}

                {mode === 'objects' && (
                  <div className="space-y-2.5">
                    {/* Add shape bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          <Plus className="h-3 w-3" /> Add
                        </span>
                        {SHAPES.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => handleAddObject(s.id)}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-sky-400 hover:bg-sky-50 hover:text-sky-700 cursor-pointer"
                          >
                            {s.label}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          Light
                        </span>
                        {LIGHTING_PRESETS.map((l) => (
                          <button
                            key={l.id}
                            type="button"
                            onClick={() => setLightingPreset(l.id)}
                            className={`rounded-lg px-2 py-1 text-[11px] font-medium cursor-pointer ${
                              lightingPreset === l.id
                                ? 'bg-slate-900 text-white'
                                : 'border border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {l.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Selected object inspector row */}
                    {selectedObject ? (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
                        <div className="flex items-center gap-2">
                          <select
                            value={selectedObjectId ?? ''}
                            onChange={(e) => setSelectedObjectId(e.target.value || null)}
                            aria-label="Select 3D object"
                            className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-semibold text-slate-800"
                          >
                            {objects.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => studioRef.current?.resetSelectedObject()}
                            className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-sky-400 cursor-pointer"
                            title="Reset selected object position"
                          >
                            Reset Pos
                          </button>
                          <button
                            type="button"
                            onClick={handleDeleteSelected}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 cursor-pointer"
                            title="Delete selected object"
                          >
                            <Trash2 className="h-3 w-3" />
                            Delete
                          </button>
                        </div>

                        <div className="flex items-center gap-1">
                          {COLOR_SWATCHES.map((hex) => (
                            <button
                              key={hex}
                              type="button"
                              onClick={() => handleUpdateSelected({ color: hex })}
                              className={`h-5 w-5 rounded-full border-2 cursor-pointer transition-transform hover:scale-110 ${
                                selectedObject.color === hex ? 'border-slate-900 scale-110' : 'border-white'
                              }`}
                              style={{ backgroundColor: hex }}
                              aria-label={`Color ${hex}`}
                            />
                          ))}
                        </div>

                        <div className="flex items-center gap-1">
                          {MATERIAL_PRESETS.map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => handleUpdateSelected({ material: m.id })}
                              className={`rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer ${
                                selectedObject.material === m.id
                                  ? 'bg-sky-600 text-white'
                                  : 'bg-slate-100 text-slate-700 hover:bg-sky-50'
                              }`}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>

                        <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600">
                          Scale
                          <input
                            type="range"
                            min={0.4}
                            max={2.2}
                            step={0.05}
                            value={selectedObject.scale}
                            onChange={(e) => handleUpdateSelected({ scale: Number(e.target.value) })}
                            className="w-20 accent-sky-600"
                          />
                          <span className="font-mono text-slate-800 w-7 tabular-nums">
                            {selectedObject.scale.toFixed(1)}
                          </span>
                        </label>

                        <button
                          type="button"
                          onClick={() => handleUpdateSelected({ wireframe: !selectedObject.wireframe })}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                            selectedObject.wireframe
                              ? 'bg-violet-600 text-white'
                              : 'border border-slate-200 bg-white text-slate-700 hover:border-violet-400'
                          }`}
                        >
                          Wireframe
                        </button>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">
                        Add a shape above or click any 3D object to customize its material, scale, and wireframe.
                      </p>
                    )}
                  </div>
                )}

                {mode === 'galaxy' && (
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Palette
                      </span>
                      {GALAXY_PALETTES.map((pal) => (
                        <button
                          key={pal.id}
                          type="button"
                          onClick={() => setGalaxyPalette(pal.id)}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer ${
                            galaxyPalette === pal.id
                              ? 'bg-sky-600 text-white shadow-xs'
                              : 'border border-slate-200 bg-white text-slate-700 hover:border-sky-400'
                          }`}
                        >
                          <span className={`h-2.5 w-2.5 rounded-full ${pal.dot}`} />
                          {pal.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-4">
                      <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
                        Rotation Speed
                        <input
                          type="range"
                          min={0}
                          max={3}
                          step={0.1}
                          value={galaxySpeed}
                          onChange={(e) => setGalaxySpeed(Number(e.target.value))}
                          className="w-28 accent-sky-600"
                        />
                        <span className="font-mono text-slate-800 tabular-nums w-8">
                          {galaxySpeed.toFixed(1)}x
                        </span>
                      </label>
                      <button
                        type="button"
                        onClick={() => studioRef.current?.togglePause()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-sky-400 cursor-pointer"
                      >
                        {telemetry.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                        {telemetry.paused ? 'Resume Orbit' : 'Pause Orbit'}
                      </button>
                    </div>
                  </div>
                )}

                {mode === 'magic' && (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-xs text-slate-600">
                      Wave fingertips in front of the camera for glowing trails and neon ribbons, or drag/click on the canvas with your mouse for bursts and energy rings.
                    </p>
                    <button
                      type="button"
                      onClick={() => studioRef.current?.triggerBurst()}
                      className="rounded-lg bg-gradient-to-r from-cyan-600 to-violet-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-95 cursor-pointer"
                    >
                      Spawn Energy Wave
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* RIGHT: Shared Webcam Preview, Two-Hand Status & Studio Settings */}
          <aside
            className={
              activeFullscreen
                ? mode === 'airwrite' || mode === 'music' || mode === 'slash' || mode === 'trainer'
                  ? 'pointer-events-none fixed bottom-0 right-0 -z-10 h-12 w-16 overflow-hidden opacity-0'
                  : 'fixed bottom-24 right-3 z-[60] w-40 sm:bottom-20 sm:right-4 sm:w-52'
                : 'flex flex-col gap-4'
            }
          >
            {/* Shared Live Webcam Preview Card */}
            <section
              className={`overflow-hidden border border-slate-200 bg-white ${
                activeFullscreen ? 'rounded-xl shadow-2xl' : 'rounded-2xl shadow-sm'
              }`}
            >
              <div
                className={`flex items-center justify-between border-b border-slate-200 ${
                  activeFullscreen ? 'px-2.5 py-1.5' : 'px-3.5 py-2.5'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                  <span
                    className={`inline-block h-2 w-2 rounded-full ${
                      isRunning ? 'bg-emerald-500' : hasError ? 'bg-rose-500' : 'bg-slate-300'
                    }`}
                  />
                  <span className={activeFullscreen ? 'text-[11px]' : ''}>
                    {activeFullscreen ? 'Cam' : 'Live Webcam'}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void handleRefreshCameras()}
                    className={`rounded-lg border border-slate-200 p-1 text-slate-500 hover:border-sky-400 hover:text-sky-700 cursor-pointer ${
                      activeFullscreen ? 'hidden' : ''
                    }`}
                    title="Refresh cameras"
                    aria-label="Refresh cameras"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={onFlipFacingMode}
                    className={`rounded-lg border border-slate-200 p-1 text-slate-500 hover:border-sky-400 hover:text-sky-700 cursor-pointer ${
                      activeFullscreen ? 'hidden' : ''
                    }`}
                    title="Switch front/rear camera"
                    aria-label="Flip camera"
                  >
                    <SwitchCamera className="h-3.5 w-3.5" />
                  </button>
                  {isRunning || isBusy ? (
                    <button
                      type="button"
                      onClick={onStopCamera}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                    >
                      <CameraOff className="h-3 w-3" />
                      Stop
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={onStartCamera}
                      className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-sky-700 cursor-pointer"
                    >
                      <Camera className="h-3 w-3" />
                      Start
                    </button>
                  )}
                </div>
              </div>

              <div className="relative aspect-[4/3] w-full overflow-hidden bg-slate-950">
                <video
                  ref={handleWebcamVideoRef}
                  playsInline
                  muted
                  autoPlay
                  className={`h-full w-full object-cover ${
                    userSettings.mirrorCamera ? '-scale-x-100' : ''
                  } ${isRunning || isBusy ? 'opacity-100' : 'opacity-0'}`}
                />
                <canvas
                  ref={canvasRef}
                  className="pointer-events-none absolute inset-0 h-full w-full object-cover"
                />

                {isBusy && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/95 p-4 text-center">
                    <Loader2 className="h-6 w-6 animate-spin text-sky-600" />
                    <p className="mt-2 text-xs font-semibold text-slate-900">
                      {cameraStatus === 'requesting'
                        ? 'Requesting camera access...'
                        : 'Loading MediaPipe model...'}
                    </p>
                  </div>
                )}

                {cameraStatus === 'stopped' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-50 p-4 text-center">
                    <Camera className="h-7 w-7 text-sky-600" />
                    <p className="mt-2 text-xs font-semibold text-slate-900">
                      Camera off (mouse fallback active)
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Start your webcam or virtual camera to control 3D scenes with both hands.
                    </p>
                    <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                      <button
                        type="button"
                        onClick={onStartCamera}
                        className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 cursor-pointer"
                      >
                        <Camera className="h-3.5 w-3.5" />
                        Start Camera
                      </button>
                      <button
                        type="button"
                        onClick={onStartWindowCapture}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-sky-400 cursor-pointer"
                      >
                        <MonitorUp className="h-3.5 w-3.5 text-sky-600" />
                        Window
                      </button>
                    </div>
                  </div>
                )}

                {hasError && errorInfo && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center overflow-y-auto bg-white p-4 text-center">
                    <AlertTriangle className="h-6 w-6 text-rose-600" />
                    <p className="mt-1.5 text-xs font-semibold text-slate-900">{errorInfo.title}</p>
                    <p className="mt-1 text-[11px] text-slate-600">{errorInfo.message}</p>
                    <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5">
                      <button
                        type="button"
                        onClick={onStartCamera}
                        className="rounded-lg bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-700 cursor-pointer"
                      >
                        Retry
                      </button>
                      {errorInfo.code === 'permission-denied' && (
                        <button
                          type="button"
                          onClick={() => void handleCopyUrl()}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-sky-400 cursor-pointer"
                        >
                          {copiedUrl ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                          {copiedUrl ? 'Copied' : 'Copy URL'}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Camera Selector */}
              <div className={`border-t border-slate-200 bg-slate-50/70 px-3 py-2 ${activeFullscreen ? 'hidden' : ''}`}>
                <select
                  value={selectedDeviceId}
                  onChange={(e) => onSelectCamera(e.target.value)}
                  aria-label="Select webcam or virtual camera"
                  className="w-full truncate rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-sky-500"
                >
                  <option value="">
                    {availableCameras.length === 0
                      ? 'Auto-detect camera'
                      : `Default camera (${availableCameras.length})`}
                  </option>
                  {availableCameras.map((cam) => (
                    <option key={cam.deviceId} value={cam.deviceId}>
                      {cam.isVirtual ? `${cam.label} (Virtual)` : cam.label}
                    </option>
                  ))}
                </select>
                {isRunning && cameraLabel && (
                  <p className="mt-1 truncate text-[10px] text-slate-500">
                    Active: {sourceType === 'window' ? 'Window Share' : cameraLabel}
                  </p>
                )}
              </div>
            </section>

            {/* Two-Hand Tracking Status */}
            <section className={`rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm space-y-3 ${activeFullscreen ? 'hidden' : ''}`}>
              <div className="flex items-center justify-between">
                <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                  <Hand className="h-3.5 w-3.5 text-sky-600" />
                  Hand Tracking Status
                </h2>
                <span className="font-mono text-xs font-semibold text-sky-700 tabular-nums">
                  {telemetry.handsDetected}/2 Hands
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(['left', 'right'] as const).map((side) => {
                  const hand = telemetry[side];
                  return (
                    <div
                      key={side}
                      className={`rounded-xl border p-2.5 ${
                        hand.detected
                          ? 'border-sky-200 bg-sky-50/70'
                          : 'border-slate-200 bg-slate-50/70'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-slate-800">
                          {side === 'left' ? 'Left Hand' : 'Right Hand'}
                        </span>
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            hand.detected ? 'bg-cyan-500' : 'bg-slate-300'
                          }`}
                        />
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-slate-600">
                        {hand.detected ? `${hand.fingerCount} fingers · ${GESTURE_LABELS[hand.gesture]}` : 'Not detected'}
                      </p>
                      {hand.detected && (
                        <div className="mt-1.5 space-y-0.5">
                          <div className="flex items-center justify-between font-mono text-[10px] text-slate-500 tabular-nums">
                            <span>Pinch</span>
                            <span>{hand.pinchDistance.toFixed(2)}</span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                            <div
                              className={`h-full rounded-full transition-all duration-75 ${
                                hand.gesture === 'pinch' ? 'bg-emerald-500' : 'bg-sky-500'
                              }`}
                              style={{
                                width: `${Math.max(8, Math.min(100, Math.round((1 - Math.min(1.2, hand.pinchDistance) / 1.2) * 100)))}%`,
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                <span className="text-slate-600">Current Gesture</span>
                <span className="font-mono font-semibold text-violet-700">
                  {GESTURE_LABELS[telemetry.gesture]}
                </span>
              </div>

              {telemetry.twoHandDistance !== null && (
                <div className="flex items-center justify-between text-[11px] text-slate-600 px-1">
                  <span>Two-Hand Span</span>
                  <span className="font-mono font-medium text-slate-800 tabular-nums">
                    {(telemetry.twoHandDistance * 100).toFixed(0)}%
                  </span>
                </div>
              )}

              {/* Mode-specific live gesture cheat-sheet */}
              <div className="border-t border-slate-100 pt-2.5 space-y-1">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  Gesture Guide · {MODE_TABS.find((t) => t.id === mode)?.label}
                </p>
                {MODE_GESTURE_GUIDE[mode].map((item) => {
                  const isActive =
                    telemetry.handsDetected > 0 && item.match.includes(telemetry.gesture);
                  return (
                    <div
                      key={item.pose}
                      className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-[11px] transition-colors ${
                        isActive
                          ? 'bg-sky-50 text-sky-800 border border-sky-200 font-semibold'
                          : 'text-slate-600 border border-transparent'
                      }`}
                    >
                      <span className="truncate">{item.pose}</span>
                      <span className={`shrink-0 text-[10px] ${isActive ? 'text-sky-700' : 'text-slate-400'}`}>
                        {item.action}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Collapsible Gesture & Performance Settings */}
            <section className={`overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm ${activeFullscreen ? 'hidden' : ''}`}>
              <button
                type="button"
                onClick={() => setSettingsOpen((prev) => !prev)}
                className="flex w-full items-center justify-between px-3.5 py-3 text-xs font-semibold text-slate-900 hover:bg-slate-50 cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-sky-600" />
                  Gesture &amp; Performance Settings
                </span>
                {settingsOpen ? (
                  <ChevronUp className="h-4 w-4 text-slate-500" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-slate-500" />
                )}
              </button>

              {settingsOpen && (
                <div className="border-t border-slate-200 px-3.5 py-3 space-y-3 text-xs">
                  {/* Graphics Quality */}
                  <div>
                    <span className="block text-[11px] font-semibold text-slate-600 mb-1.5">
                      Graphics Quality (8 GB RAM friendly)
                    </span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['low', 'medium', 'high'] as GraphicsQuality[]).map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => updateStudioSettings({ graphicsQuality: q })}
                          className={`rounded-lg py-1.5 text-[11px] font-semibold capitalize cursor-pointer ${
                            studioSettings.graphicsQuality === q
                              ? 'bg-sky-600 text-white'
                              : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-sky-400'
                          }`}
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Sliders */}
                  {(
                    [
                      ['handSensitivity', 'Hand Sensitivity', 0.5, 2.0, 0.05],
                      ['gestureSmoothing', 'Gesture Smoothing', 0.1, 0.85, 0.05],
                      ['rotationSensitivity', 'Rotation Sensitivity', 0.5, 2.5, 0.05],
                      ['zoomSensitivity', 'Zoom Sensitivity', 0.5, 2.5, 0.05],
                      ['particleDensity', 'Particle Density', 0.35, 1.0, 0.05],
                      ['animationSpeed', 'Animation Speed', 0.25, 2.5, 0.05],
                    ] as const
                  ).map(([key, label, min, max, step]) => (
                    <label key={key} className="block space-y-1">
                      <div className="flex justify-between text-[11px] text-slate-600">
                        <span>{label}</span>
                        <span className="font-mono text-slate-900 tabular-nums">
                          {key === 'particleDensity'
                            ? `${Math.round(studioSettings[key] * 100)}%`
                            : studioSettings[key].toFixed(2)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={min}
                        max={max}
                        step={step}
                        value={studioSettings[key]}
                        onChange={(e) => updateStudioSettings({ [key]: Number(e.target.value) })}
                        className="w-full accent-sky-600"
                      />
                    </label>
                  ))}

                  {/* Toggles */}
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] font-medium text-slate-700">Gesture Control</span>
                    <button
                      type="button"
                      onClick={() =>
                        updateStudioSettings({ enableGestures: !studioSettings.enableGestures })
                      }
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                        studioSettings.enableGestures
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-slate-100 text-slate-600 border border-slate-200'
                      }`}
                    >
                      {studioSettings.enableGestures ? 'Enabled' : 'Disabled'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-slate-700">Sound Effects</span>
                    <button
                      type="button"
                      onClick={() =>
                        updateStudioSettings({ enableSound: !studioSettings.enableSound })
                      }
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                        studioSettings.enableSound
                          ? 'bg-sky-50 text-sky-700 border border-sky-200'
                          : 'bg-slate-100 text-slate-600 border border-slate-200'
                      }`}
                    >
                      {studioSettings.enableSound ? 'On' : 'Off'}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleResetStudioSettings}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 text-[11px] font-medium text-slate-700 hover:border-sky-400 hover:text-sky-700 cursor-pointer"
                  >
                    Reset Studio Defaults
                  </button>
                </div>
              )}
            </section>
          </aside>
        </div>
      </div>
    </div>
  );
}
