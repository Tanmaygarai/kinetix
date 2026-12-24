import { Camera } from 'lucide-react';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type MutableRefObject,
  type RefObject,
} from 'react';
import type {
  RawHandData,
  StudioActionHandle,
  StudioGestureType,
  StudioHandSummary,
  StudioHandTelemetry,
  StudioSettings,
} from '../types/studio';
import { airOcrService, type AirOcrResult } from './airOcrService';
import { recognizeAndSnapShape } from './shapeRecognizer';
import { studioSound } from './soundEffects';

export type AirWriteModeState = 'IDLE' | 'DRAW' | 'ERASE' | 'GRAB' | 'ZOOM';
export type AirWriteBgMode = 'ar' | 'dark' | 'light';
export type AirBrushStyle = 'pen' | 'highlighter' | 'calligraphy' | 'laser';
export type AirManualTool = 'draw' | 'grab' | 'erase';

export interface AirWriteColorOption {
  id: string;
  name: string;
  hex: string;
}

export const AIR_WRITE_COLORS: AirWriteColorOption[] = [
  { id: 'green', name: 'GREEN', hex: '#22c55e' },
  { id: 'blue', name: 'BLUE', hex: '#38bdf8' },
  { id: 'red', name: 'RED', hex: '#ef4444' },
  { id: 'yellow', name: 'YELLOW', hex: '#facc15' },
  { id: 'purple', name: 'PURPLE', hex: '#a855f7' },
  { id: 'pink', name: 'PINK', hex: '#ec4899' },
  { id: 'white', name: 'WHITE', hex: '#ffffff' },
];

export interface AirWritingHandle extends StudioActionHandle {
  recognizeOcr: () => Promise<AirOcrResult>;
  stampTextOnBoard: (text: string, color?: string) => void;
  toggleRecording: () => void;
  addPage: () => void;
  prevPage: () => void;
  nextPage: () => void;
  deletePage: () => void;
  resetBoardView: () => void;
}

export interface AirPageInfo {
  current: number; // 1-indexed
  total: number;
}

const HAND_CONNECTIONS: ReadonlyArray<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

interface InkPoint {
  x: number; // normalized board coords 0..1
  y: number;
  w?: number; // dynamic width multiplier for calligraphy
}

interface InkStroke {
  id: number;
  points: InkPoint[];
  color: string;
  width: number;
  glow: boolean;
  brush: 'pen' | 'highlighter' | 'calligraphy' | 'text';
  text?: string;
  fontSize?: number;
}

interface LaserDot {
  x: number;
  y: number;
  t: number; // timestamp ms
  color: string;
}

interface AirWritingCanvasProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  rawHandsRef: MutableRefObject<RawHandData[]>;
  settings: StudioSettings;
  mirrorCamera: boolean;
  cameraActive: boolean;
  activeColor: string;
  lineWidth: number;
  eraserRadius: number;
  glowEnabled: boolean;
  bgMode: AirWriteBgMode;
  brushStyle: AirBrushStyle;
  shapeSnapEnabled: boolean;
  manualTool: AirManualTool;
  showSkeleton: boolean;
  onChangeColor: (hex: string) => void;
  onChangeLineWidth: (w: number) => void;
  onStartCamera: () => void;
  onTelemetry: (telemetry: StudioHandTelemetry) => void;
  onAirModeChange?: (state: AirWriteModeState) => void;
  onPageInfoChange?: (info: AirPageInfo) => void;
  onRecordingChange?: (recording: boolean, seconds: number) => void;
  onZoomChange?: (zoom: number) => void;
}

function emptyHandSummary(label: 'Left' | 'Right'): StudioHandSummary {
  return {
    detected: false,
    label,
    fingerCount: 0,
    pinchDistance: 0,
    palmX: 0.5,
    palmY: 0.5,
    gesture: 'idle',
  };
}

function classifyAirGesture(
  hand: RawHandData,
  pinchActive: boolean
): {
  mode: AirWriteModeState;
  studioGesture: StudioGestureType;
  isPeace: boolean;
} {
  const { index, middle, ring, pinky } = hand.fingers;
  const extendedFour =
    (index ? 1 : 0) + (middle ? 1 : 0) + (ring ? 1 : 0) + (pinky ? 1 : 0);

  if (extendedFour >= 4) {
    return { mode: 'ERASE', studioGesture: 'open-palm', isPeace: false };
  }
  if (pinchActive && !(index && middle && ring)) {
    return { mode: 'GRAB', studioGesture: 'pinch', isPeace: false };
  }
  if (index && middle && !ring && !pinky) {
    return { mode: 'IDLE', studioGesture: 'peace', isPeace: true };
  }
  if (index && !middle && !ring && !pinky) {
    return { mode: 'DRAW', studioGesture: 'point', isPeace: false };
  }
  if (extendedFour === 0) {
    return { mode: 'IDLE', studioGesture: 'fist', isPeace: false };
  }
  return { mode: 'IDLE', studioGesture: 'idle', isPeace: false };
}

function cloneStrokes(strokes: InkStroke[]): InkStroke[] {
  return strokes.map((s) => ({
    ...s,
    points: s.points.map((p) => ({ x: p.x, y: p.y, w: p.w })),
  }));
}

function getStrokeBounds(stroke: InkStroke, canvasW: number, canvasH: number) {
  if (stroke.brush === 'text' && stroke.text && stroke.points[0]) {
    const px = stroke.points[0].x * canvasW;
    const py = stroke.points[0].y * canvasH;
    const fs = stroke.fontSize ?? 36;
    const estW = Math.max(48, stroke.text.length * fs * 0.58);
    return {
      minX: px - estW * 0.5,
      maxX: px + estW * 0.5,
      minY: py - fs * 0.7,
      maxY: py + fs * 0.45,
    };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of stroke.points) {
    const px = p.x * canvasW;
    const py = p.y * canvasH;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  const pad = Math.max(10, stroke.width * 1.4);
  return { minX: minX - pad, maxX: maxX + pad, minY: minY - pad, maxY: maxY + pad };
}

function findNearestStrokeIds(
  strokes: InkStroke[],
  bxPx: number,
  byPx: number,
  canvasW: number,
  canvasH: number
): number[] {
  let hitIdx = -1;
  let bestDist = 42;

  for (let i = strokes.length - 1; i >= 0; i--) {
    const s = strokes[i];
    if (s.brush === 'text' && s.points[0]) {
      const b = getStrokeBounds(s, canvasW, canvasH);
      if (bxPx >= b.minX - 10 && bxPx <= b.maxX + 10 && byPx >= b.minY - 10 && byPx <= b.maxY + 10) {
        hitIdx = i;
        break;
      }
      continue;
    }
    for (const p of s.points) {
      const d = Math.hypot(p.x * canvasW - bxPx, p.y * canvasH - byPx);
      if (d < bestDist) {
        bestDist = d;
        hitIdx = i;
      }
    }
  }

  if (hitIdx < 0) return [];

  // Grab just the tapped text item, or cluster nearby strokes gently if part of a word
  const seed = strokes[hitIdx];
  if (seed.brush === 'text') return [seed.id];

  const seedBox = getStrokeBounds(seed, canvasW, canvasH);
  const cluster = new Set<number>([seed.id]);
  let expanded = true;
  let safety = 0;

  // Group strokes whose bounding boxes are very close (within 18px) so a whole drawn word moves easily
  while (expanded && safety < 5) {
    expanded = false;
    safety += 1;
    for (const s of strokes) {
      if (cluster.has(s.id) || s.brush === 'text') continue;
      const b = getStrokeBounds(s, canvasW, canvasH);
      const pad = 16;
      const overlaps =
        b.minX <= seedBox.maxX + pad &&
        b.maxX >= seedBox.minX - pad &&
        b.minY <= seedBox.maxY + pad &&
        b.maxY >= seedBox.minY - pad;
      if (overlaps) {
        cluster.add(s.id);
        seedBox.minX = Math.min(seedBox.minX, b.minX);
        seedBox.maxX = Math.max(seedBox.maxX, b.maxX);
        seedBox.minY = Math.min(seedBox.minY, b.minY);
        seedBox.maxY = Math.max(seedBox.maxY, b.maxY);
        expanded = true;
      }
    }
  }

  return Array.from(cluster);
}

function eraseStrokesWithCircle(
  strokes: InkStroke[],
  cxPx: number,
  cyPx: number,
  radiusPx: number,
  canvasW: number,
  canvasH: number,
  nextId: () => number
): { next: InkStroke[]; erasedAny: boolean } {
  const next: InkStroke[] = [];
  let erasedAny = false;
  const rSq = radiusPx * radiusPx;

  for (const stroke of strokes) {
    if (stroke.brush === 'text' && stroke.points[0]) {
      const b = getStrokeBounds(stroke, canvasW, canvasH);
      const hitText =
        cxPx + radiusPx >= b.minX &&
        cxPx - radiusPx <= b.maxX &&
        cyPx + radiusPx >= b.minY &&
        cyPx - radiusPx <= b.maxY;
      if (hitText) {
        erasedAny = true;
      } else {
        next.push(stroke);
      }
      continue;
    }

    let segment: InkPoint[] = [];
    for (let i = 0; i < stroke.points.length; i++) {
      const p = stroke.points[i];
      const px = p.x * canvasW;
      const py = p.y * canvasH;
      const dx = px - cxPx;
      const dy = py - cyPx;
      const hit = dx * dx + dy * dy <= rSq;

      if (hit) {
        erasedAny = true;
        if (segment.length >= 1) {
          next.push({ ...stroke, id: nextId(), points: segment });
          segment = [];
        }
      } else {
        if (segment.length > 0) {
          const prev = segment[segment.length - 1];
          const mx = (prev.x + p.x) * 0.5 * canvasW;
          const my = (prev.y + p.y) * 0.5 * canvasH;
          const mdx = mx - cxPx;
          const mdy = my - cyPx;
          if (mdx * mdx + mdy * mdy <= rSq) {
            erasedAny = true;
            next.push({ ...stroke, id: nextId(), points: segment });
            segment = [p];
            continue;
          }
        }
        segment.push(p);
      }
    }
    if (segment.length >= 1) {
      next.push({ ...stroke, id: nextId(), points: segment });
    }
  }

  return { next, erasedAny };
}

function drawSmoothStroke(
  ctx: CanvasRenderingContext2D,
  stroke: InkStroke,
  canvasW: number,
  canvasH: number
): void {
  const pts = stroke.points;
  if (pts.length === 0) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (stroke.brush === 'text' && stroke.text) {
    const x = pts[0].x * canvasW;
    const y = pts[0].y * canvasH;
    const fs = stroke.fontSize ?? 36;
    ctx.font = `700 ${fs}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (stroke.glow) {
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 8;
      ctx.strokeStyle = stroke.color;
      ctx.strokeText(stroke.text, x, y);
    }
    ctx.globalAlpha = 0.98;
    ctx.fillStyle = stroke.color;
    ctx.strokeStyle = 'rgba(2, 6, 23, 0.55)';
    ctx.lineWidth = 3;
    ctx.strokeText(stroke.text, x, y);
    ctx.fillText(stroke.text, x, y);
    ctx.restore();
    return;
  }

  if (stroke.brush === 'calligraphy' && pts.length >= 2) {
    // Variable-width dynamic calligraphy segments
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1];
      const p1 = pts[i];
      const wMult = p1.w ?? 1;
      const segW = Math.max(1.5, stroke.width * wMult);
      if (stroke.glow) {
        ctx.globalAlpha = 0.25;
        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = segW * 2.2;
        ctx.beginPath();
        ctx.moveTo(p0.x * canvasW, p0.y * canvasH);
        ctx.lineTo(p1.x * canvasW, p1.y * canvasH);
        ctx.stroke();
      }
      ctx.globalAlpha = 0.96;
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = segW;
      ctx.beginPath();
      ctx.moveTo(p0.x * canvasW, p0.y * canvasH);
      ctx.lineTo(p1.x * canvasW, p1.y * canvasH);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  const drawPath = () => {
    ctx.beginPath();
    if (pts.length === 1) {
      const x = pts[0].x * canvasW;
      const y = pts[0].y * canvasH;
      ctx.arc(x, y, stroke.width * (stroke.brush === 'highlighter' ? 1.4 : 0.5), 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    ctx.moveTo(pts[0].x * canvasW, pts[0].y * canvasH);
    if (pts.length === 2) {
      ctx.lineTo(pts[1].x * canvasW, pts[1].y * canvasH);
      ctx.stroke();
      return;
    }

    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) * 0.5 * canvasW;
      const my = (pts[i].y + pts[i + 1].y) * 0.5 * canvasH;
      ctx.quadraticCurveTo(pts[i].x * canvasW, pts[i].y * canvasH, mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x * canvasW, last.y * canvasH);
    ctx.stroke();
  };

  if (stroke.brush === 'highlighter') {
    ctx.globalAlpha = 0.36;
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineWidth = Math.max(16, stroke.width * 3.4);
    ctx.lineCap = 'square';
    drawPath();
    ctx.restore();
    return;
  }

  if (stroke.glow) {
    ctx.globalAlpha = 0.28;
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineWidth = stroke.width * 2.5;
    drawPath();

    ctx.globalAlpha = 0.96;
    ctx.lineWidth = stroke.width;
    drawPath();

    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(1.5, stroke.width * 0.32);
    if (pts.length > 1) drawPath();
  } else {
    ctx.globalAlpha = 0.98;
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineWidth = stroke.width;
    drawPath();
  }

  ctx.restore();
}

export const AirWritingCanvas = forwardRef<AirWritingHandle, AirWritingCanvasProps>(
  function AirWritingCanvas(
    {
      videoRef,
      rawHandsRef,
      settings,
      mirrorCamera,
      cameraActive,
      activeColor,
      lineWidth,
      eraserRadius,
      glowEnabled,
      bgMode,
      brushStyle,
      shapeSnapEnabled,
      manualTool,
      showSkeleton,
      onChangeColor,
      onChangeLineWidth,
      onStartCamera,
      onTelemetry,
      onAirModeChange,
      onPageInfoChange,
      onRecordingChange,
      onZoomChange,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const [shapeToast, setShapeToast] = useState<string | null>(null);
    const toastTimerRef = useRef<number | null>(null);
    const [leftSizeHud, setLeftSizeHud] = useState<number | null>(null);

    // Keep latest props in refs so the 60fps loop never restarts
    const settingsRef = useRef(settings);
    settingsRef.current = settings;
    const mirrorRef = useRef(mirrorCamera);
    mirrorRef.current = mirrorCamera;
    const colorRef = useRef(activeColor);
    colorRef.current = activeColor;
    const lineWidthRef = useRef(lineWidth);
    lineWidthRef.current = lineWidth;
    const eraserRadiusRef = useRef(eraserRadius);
    eraserRadiusRef.current = eraserRadius;
    const glowRef = useRef(glowEnabled);
    glowRef.current = glowEnabled;
    const bgModeRef = useRef(bgMode);
    bgModeRef.current = bgMode;
    const brushRef = useRef(brushStyle);
    brushRef.current = brushStyle;
    const shapeSnapRef = useRef(shapeSnapEnabled);
    shapeSnapRef.current = shapeSnapEnabled;
    const manualToolRef = useRef(manualTool);
    manualToolRef.current = manualTool;
    const showSkeletonRef = useRef(showSkeleton);
    showSkeletonRef.current = showSkeleton;
    const onColorRef = useRef(onChangeColor);
    onColorRef.current = onChangeColor;
    const onLineWidthRef = useRef(onChangeLineWidth);
    onLineWidthRef.current = onChangeLineWidth;
    const onTelemetryRef = useRef(onTelemetry);
    onTelemetryRef.current = onTelemetry;
    const onAirModeRef = useRef(onAirModeChange);
    onAirModeRef.current = onAirModeChange;
    const onPageInfoRef = useRef(onPageInfoChange);
    onPageInfoRef.current = onPageInfoChange;
    const onRecChangeRef = useRef(onRecordingChange);
    onRecChangeRef.current = onRecordingChange;
    const onZoomRef = useRef(onZoomChange);
    onZoomRef.current = onZoomChange;

    // Multi-page stroke buffers + per-page undo stacks
    const pagesRef = useRef<InkStroke[][]>([[]]);
    const undoStacksRef = useRef<InkStroke[][][]>([[]]);
    const pageIndexRef = useRef(0);
    const activeStrokeRef = useRef<InkStroke | null>(null);
    const laserTrailRef = useRef<LaserDot[]>([]);
    const strokeIdCounterRef = useRef(1);
    const pausedRef = useRef(false);
    const exportSignalRef = useRef(0);

    // Board pan/zoom transform (Two-Hand Power Mode!)
    const transformRef = useRef({ zoom: 1, panX: 0, panY: 0 });
    const dimsRef = useRef({ w: 800, h: 520 });

    // Recording state
    const recorderRef = useRef<MediaRecorder | null>(null);
    const recordChunksRef = useRef<Blob[]>([]);
    const recordTimerRef = useRef<number | null>(null);
    const recordStartRef = useRef<number>(0);

    const nextStrokeId = () => {
      const id = strokeIdCounterRef.current;
      strokeIdCounterRef.current += 1;
      return id;
    };

    const getCurrentStrokes = () => pagesRef.current[pageIndexRef.current];
    const setCurrentStrokes = (next: InkStroke[]) => {
      pagesRef.current[pageIndexRef.current] = next;
    };

    const pushUndoSnapshot = () => {
      const stack = undoStacksRef.current[pageIndexRef.current];
      stack.push(cloneStrokes(getCurrentStrokes()));
      if (stack.length > 24) stack.shift();
    };

    const notifyPageInfo = () => {
      onPageInfoRef.current?.({
        current: pageIndexRef.current + 1,
        total: pagesRef.current.length,
      });
    };

    const showToast = (msg: string) => {
      setShapeToast(msg);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => setShapeToast(null), 1500);
    };

    const finalizeActiveStroke = () => {
      const active = activeStrokeRef.current;
      if (!active) return;
      activeStrokeRef.current = null;

      // Auto Shape Snap when enabled (pen & calligraphy only)
      if (
        shapeSnapRef.current &&
        (active.brush === 'pen' || active.brush === 'calligraphy') &&
        active.points.length >= 8
      ) {
        const aspect = dimsRef.current.w / Math.max(1, dimsRef.current.h);
        const snapped = recognizeAndSnapShape(active.points, aspect);
        if (snapped) {
          active.points = snapped.points.map((p) => ({ x: p.x, y: p.y, w: 1 }));
          active.brush = 'pen';
          showToast(`Snapped: ${snapped.label}`);
          studioSound.playCreate(settingsRef.current.enableSound);
        }
      }

      getCurrentStrokes().push(active);
    };

    const stopRecordingInternal = () => {
      if (recordTimerRef.current !== null) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      const rec = recorderRef.current;
      if (rec && rec.state !== 'inactive') {
        rec.stop();
      }
      recorderRef.current = null;
      onRecChangeRef.current?.(false, 0);
    };

    useImperativeHandle(ref, () => ({
      resetCamera: () => {
        transformRef.current = { zoom: 1, panX: 0, panY: 0 };
        onZoomRef.current?.(1);
      },
      resetBoardView: () => {
        transformRef.current = { zoom: 1, panX: 0, panY: 0 };
        onZoomRef.current?.(1);
        showToast('View reset (1.0x)');
      },
      resetSelectedObject: () => {
        // Unused in 2D canvas
      },
      triggerBurst: () => {
        const idx = AIR_WRITE_COLORS.findIndex(
          (c) => c.hex.toLowerCase() === colorRef.current.toLowerCase()
        );
        const next = AIR_WRITE_COLORS[(idx + 1) % AIR_WRITE_COLORS.length];
        onColorRef.current(next.hex);
        studioSound.playSelect(settingsRef.current.enableSound);
      },
      togglePause: () => {
        pausedRef.current = !pausedRef.current;
        studioSound.playToggle(settingsRef.current.enableSound, !pausedRef.current);
      },
      undoDrawStroke: () => {
        if (activeStrokeRef.current) {
          activeStrokeRef.current = null;
          studioSound.playToggle(settingsRef.current.enableSound, false);
          return;
        }
        const stack = undoStacksRef.current[pageIndexRef.current];
        const prev = stack.pop();
        if (prev) {
          setCurrentStrokes(prev);
        } else {
          const cur = getCurrentStrokes();
          if (cur.length > 0) setCurrentStrokes(cur.slice(0, -1));
        }
        studioSound.playToggle(settingsRef.current.enableSound, false);
      },
      clearDrawing: () => {
        if (getCurrentStrokes().length > 0 || activeStrokeRef.current) {
          pushUndoSnapshot();
        }
        activeStrokeRef.current = null;
        setCurrentStrokes([]);
        laserTrailRef.current = [];
        studioSound.playToggle(settingsRef.current.enableSound, false);
      },
      saveDrawingSnapshot: () => {
        exportSignalRef.current += 1;
        studioSound.playSelect(settingsRef.current.enableSound);
      },
      recognizeOcr: async () => {
        const cur = getCurrentStrokes();
        const combined = activeStrokeRef.current ? [...cur, activeStrokeRef.current] : cur;
        return airOcrService.recognize(combined, dimsRef.current.w, dimsRef.current.h);
      },
      stampTextOnBoard: (text: string, color?: string) => {
        const clean = text.trim();
        if (!clean) return;
        pushUndoSnapshot();
        getCurrentStrokes().push({
          id: nextStrokeId(),
          points: [{ x: 0.5, y: 0.84 }],
          color: color || colorRef.current,
          width: 4,
          glow: glowRef.current,
          brush: 'text',
          text: clean,
          fontSize: Math.max(26, Math.min(48, Math.round(dimsRef.current.w * 0.052))),
        });
        showToast('Text placed on board');
        studioSound.playCreate(settingsRef.current.enableSound);
      },
      toggleRecording: () => {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
          stopRecordingInternal();
          showToast('Video saved!');
          return;
        }
        const canvas = canvasRef.current;
        if (!canvas || typeof MediaRecorder === 'undefined' || !canvas.captureStream) {
          showToast('Video recording unsupported in this browser');
          return;
        }
        try {
          const stream = canvas.captureStream(30);
          const mimeCandidates = [
            'video/webm;codecs=vp9',
            'video/webm;codecs=vp8',
            'video/webm',
          ];
          const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
          const rec = mimeType
            ? new MediaRecorder(stream, { mimeType })
            : new MediaRecorder(stream);

          recordChunksRef.current = [];
          rec.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) recordChunksRef.current.push(ev.data);
          };
          rec.onstop = () => {
            const blob = new Blob(recordChunksRef.current, { type: mimeType || 'video/webm' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `kinetix-air-writing-${Date.now()}.webm`;
            a.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 4000);
          };

          rec.start(250);
          recorderRef.current = rec;
          recordStartRef.current = performance.now();
          onRecChangeRef.current?.(true, 0);
          recordTimerRef.current = window.setInterval(() => {
            const secs = Math.floor((performance.now() - recordStartRef.current) / 1000);
            onRecChangeRef.current?.(true, secs);
          }, 500);
          showToast('Recording started');
          studioSound.playSelect(settingsRef.current.enableSound);
        } catch {
          showToast('Could not start video recording');
        }
      },
      addPage: () => {
        finalizeActiveStroke();
        pagesRef.current.push([]);
        undoStacksRef.current.push([]);
        pageIndexRef.current = pagesRef.current.length - 1;
        transformRef.current = { zoom: 1, panX: 0, panY: 0 };
        onZoomRef.current?.(1);
        notifyPageInfo();
        showToast(`Page ${pageIndexRef.current + 1}`);
        studioSound.playCreate(settingsRef.current.enableSound);
      },
      prevPage: () => {
        if (pageIndexRef.current <= 0) return;
        finalizeActiveStroke();
        pageIndexRef.current -= 1;
        transformRef.current = { zoom: 1, panX: 0, panY: 0 };
        onZoomRef.current?.(1);
        notifyPageInfo();
      },
      nextPage: () => {
        if (pageIndexRef.current >= pagesRef.current.length - 1) return;
        finalizeActiveStroke();
        pageIndexRef.current += 1;
        transformRef.current = { zoom: 1, panX: 0, panY: 0 };
        onZoomRef.current?.(1);
        notifyPageInfo();
      },
      deletePage: () => {
        if (pagesRef.current.length <= 1) {
          if (getCurrentStrokes().length > 0) pushUndoSnapshot();
          setCurrentStrokes([]);
          return;
        }
        activeStrokeRef.current = null;
        pagesRef.current.splice(pageIndexRef.current, 1);
        undoStacksRef.current.splice(pageIndexRef.current, 1);
        pageIndexRef.current = Math.max(0, Math.min(pageIndexRef.current, pagesRef.current.length - 1));
        notifyPageInfo();
        showToast(`Page ${pageIndexRef.current + 1}/${pagesRef.current.length}`);
      },
    }));

    useEffect(() => {
      return () => {
        stopRecordingInternal();
        if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      };
    }, []);

    useEffect(() => {
      const container = containerRef.current;
      const canvas = canvasRef.current;
      if (!container || !canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      let cssW = Math.max(320, container.clientWidth);
      let cssH = Math.max(260, container.clientHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      const resize = () => {
        cssW = Math.max(320, container.clientWidth);
        cssH = Math.max(260, container.clientHeight);
        dimsRef.current = { w: cssW, h: cssH };
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      };
      resize();
      notifyPageInfo();

      const ro = new ResizeObserver(resize);
      ro.observe(container);

      const screenToBoard = (nx: number, ny: number) => {
        const { zoom, panX, panY } = transformRef.current;
        return {
          x: (nx - 0.5 - panX) / zoom + 0.5,
          y: (ny - 0.5 - panY) / zoom + 0.5,
        };
      };

      // Hand tracking smoothing & state machine
      let smoothTipX = 0.5;
      let smoothTipY = 0.5;
      let smoothPalmX = 0.5;
      let smoothPalmY = 0.5;
      let hasTip = false;
      let stableMode: AirWriteModeState = 'IDLE';
      let pendingMode: AirWriteModeState = 'IDLE';
      let pendingModeFrames = 0;
      let peaceHoldMs = 0;
      let peaceTriggeredThisHold = false;
      let primaryHandLabel: 'Left' | 'Right' | null = null;
      let pinchState: Record<'Left' | 'Right', boolean> = { Left: false, Right: false };
      let eraseUndoPushed = false;
      let lastDrawSeenMs = 0;
      let lastCalligPointMs = 0;
      let lastAirModePushed: AirWriteModeState = 'IDLE';
      let lastExportHandled = 0;
      let lastZoomPushMs = 0;

      // Single-hand grab / move cluster state
      let grabbedIds: number[] = [];
      let grabLastBoardX = 0.5;
      let grabLastBoardY = 0.5;
      let grabUndoPushed = false;

      // Two-hand zoom/pan memory
      let prevTwoDist: number | null = null;
      let prevTwoMidX: number | null = null;
      let prevTwoMidY: number | null = null;
      let lastLeftSizeSent = -1;

      // Mouse / touch fallback state
      let pointerDown = false;
      let pointerX = 0.5;
      let pointerY = 0.5;
      let pointerInside = false;

      const toNorm = (e: PointerEvent) => {
        const rect = canvas.getBoundingClientRect();
        return {
          x: Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))),
          y: Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height))),
        };
      };

      const startGrabAt = (bx: number, by: number) => {
        grabbedIds = findNearestStrokeIds(getCurrentStrokes(), bx * cssW, by * cssH, cssW, cssH);
        grabLastBoardX = bx;
        grabLastBoardY = by;
        grabUndoPushed = false;
      };

      const dragGrabTo = (bx: number, by: number) => {
        if (grabbedIds.length === 0) return;
        const dx = bx - grabLastBoardX;
        const dy = by - grabLastBoardY;
        if (Math.hypot(dx, dy) < 0.0008) return;
        if (!grabUndoPushed) {
          pushUndoSnapshot();
          grabUndoPushed = true;
        }
        const idSet = new Set(grabbedIds);
        for (const s of getCurrentStrokes()) {
          if (!idSet.has(s.id)) continue;
          for (const p of s.points) {
            p.x += dx;
            p.y += dy;
          }
        }
        grabLastBoardX = bx;
        grabLastBoardY = by;
      };

      const onPointerDown = (e: PointerEvent) => {
        if (e.button !== 0) return;
        pointerDown = true;
        pointerInside = true;
        const p = toNorm(e);
        pointerX = p.x;
        pointerY = p.y;
        const b = screenToBoard(p.x, p.y);
        eraseUndoPushed = false;

        if (manualToolRef.current === 'grab') {
          startGrabAt(b.x, b.y);
          return;
        }

        if (manualToolRef.current === 'erase') {
          const res = eraseStrokesWithCircle(
            getCurrentStrokes(),
            b.x * cssW,
            b.y * cssH,
            eraserRadiusRef.current / transformRef.current.zoom,
            cssW,
            cssH,
            nextStrokeId
          );
          if (res.erasedAny) {
            pushUndoSnapshot();
            eraseUndoPushed = true;
            setCurrentStrokes(res.next);
          }
          return;
        }

        // Draw tool
        if (brushRef.current === 'laser') {
          laserTrailRef.current.push({ x: p.x, y: p.y, t: performance.now(), color: colorRef.current });
          return;
        }
        pushUndoSnapshot();
        lastCalligPointMs = performance.now();
        activeStrokeRef.current = {
          id: nextStrokeId(),
          points: [{ x: b.x, y: b.y, w: 1 }],
          color: colorRef.current,
          width: lineWidthRef.current,
          glow: glowRef.current,
          brush: brushRef.current,
        };
      };

      const onPointerMove = (e: PointerEvent) => {
        const p = toNorm(e);
        pointerX = p.x;
        pointerY = p.y;
        pointerInside = true;

        if (!pointerDown && brushRef.current === 'laser' && manualToolRef.current === 'draw') {
          return;
        }
        if (!pointerDown) return;
        const b = screenToBoard(p.x, p.y);

        if (manualToolRef.current === 'grab') {
          dragGrabTo(b.x, b.y);
          return;
        }

        if (manualToolRef.current === 'erase') {
          const res = eraseStrokesWithCircle(
            getCurrentStrokes(),
            b.x * cssW,
            b.y * cssH,
            eraserRadiusRef.current / transformRef.current.zoom,
            cssW,
            cssH,
            nextStrokeId
          );
          if (res.erasedAny) {
            if (!eraseUndoPushed) {
              pushUndoSnapshot();
              eraseUndoPushed = true;
            }
            setCurrentStrokes(res.next);
          }
          return;
        }

        if (brushRef.current === 'laser') {
          laserTrailRef.current.push({ x: p.x, y: p.y, t: performance.now(), color: colorRef.current });
          return;
        }

        const active = activeStrokeRef.current;
        if (!active) return;
        const last = active.points[active.points.length - 1];
        const distPx = Math.hypot((b.x - last.x) * cssW, (b.y - last.y) * cssH);
        if (distPx >= 2.2) {
          const now = performance.now();
          const dtMs = Math.max(8, now - lastCalligPointMs);
          lastCalligPointMs = now;
          const speed = distPx / dtMs; // px/ms
          const wMult = Math.max(0.45, Math.min(1.9, 1.55 - speed * 0.8));
          active.points.push({ x: b.x, y: b.y, w: wMult });
        }
      };

      const finishPointerStroke = () => {
        if (!pointerDown) return;
        pointerDown = false;
        finalizeActiveStroke();
        grabbedIds = [];
        grabUndoPushed = false;
        eraseUndoPushed = false;
      };

      const onPointerLeave = () => {
        pointerInside = false;
        finishPointerStroke();
      };

      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', finishPointerStroke);
      canvas.addEventListener('pointerleave', onPointerLeave);

      let frameId = 0;
      let disposed = false;
      let lastTimeMs = performance.now();
      let fpsFrames = 0;
      let fpsTimerMs = performance.now();
      let measuredFps = 0;
      let lastTelemetryPushMs = 0;

      const drawHandSkeleton = (hand: RawHandData, mirror: boolean, activeMode: AirWriteModeState) => {
        const lms = hand.landmarks;
        if (!lms || lms.length < 21) return;

        const video = videoRef.current;
        const hasVideo = video && video.readyState >= 2 && video.videoWidth > 0 && bgModeRef.current === 'ar';
        const vw = hasVideo ? video.videoWidth : cssW;
        const vh = hasVideo ? video.videoHeight : cssH;
        const scale = Math.max(cssW / vw, cssH / vh);
        const renW = vw * scale;
        const renH = vh * scale;
        const offX = (cssW - renW) * 0.5;
        const offY = (cssH - renH) * 0.5;

        const pt = (i: number) => {
          const lm = lms[i];
          const nx = mirror ? 1 - lm.x : lm.x;
          return { x: offX + nx * renW, y: offY + lm.y * renH };
        };

        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (const [a, b] of HAND_CONNECTIONS) {
          const pa = pt(a);
          const pb = pt(b);
          ctx.moveTo(pa.x, pa.y);
          ctx.lineTo(pb.x, pb.y);
        }
        ctx.stroke();

        for (let i = 0; i < 21; i++) {
          const p = pt(i);
          const isIndexTip = i === 8;
          ctx.beginPath();
          ctx.fillStyle =
            isIndexTip && activeMode === 'DRAW'
              ? colorRef.current
              : isIndexTip && activeMode === 'GRAB'
              ? '#f59e0b'
              : isIndexTip
              ? '#38bdf8'
              : '#ef4444';
          ctx.arc(p.x, p.y, isIndexTip ? 5.5 : 3.2, 0, Math.PI * 2);
          ctx.fill();
          if (isIndexTip) {
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.6;
            ctx.stroke();
          }
        }
        ctx.restore();
      };

      const render = () => {
        if (disposed) return;

        const nowMs = performance.now();
        const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastTimeMs) / 1000));
        lastTimeMs = nowMs;

        fpsFrames += 1;
        if (nowMs - fpsTimerMs >= 500) {
          measuredFps = Math.round((fpsFrames * 1000) / (nowMs - fpsTimerMs));
          fpsFrames = 0;
          fpsTimerMs = nowMs;
        }

        const cfg = settingsRef.current;
        const mirror = mirrorRef.current;
        const video = videoRef.current;
        const videoReady = Boolean(video && video.readyState >= 2 && video.videoWidth > 0);
        const bg = bgModeRef.current;

        // 1. Background layer
        if (bg === 'ar' && videoReady && video) {
          const vw = video.videoWidth;
          const vh = video.videoHeight;
          const scale = Math.max(cssW / vw, cssH / vh);
          const renW = vw * scale;
          const renH = vh * scale;
          const offX = (cssW - renW) * 0.5;
          const offY = (cssH - renH) * 0.5;

          ctx.save();
          if (mirror) {
            ctx.translate(cssW, 0);
            ctx.scale(-1, 1);
            ctx.drawImage(video, cssW - offX - renW, offY, renW, renH);
          } else {
            ctx.drawImage(video, offX, offY, renW, renH);
          }
          ctx.restore();
          ctx.fillStyle = 'rgba(2, 6, 23, 0.14)';
          ctx.fillRect(0, 0, cssW, cssH);
        } else if (bg === 'light') {
          ctx.fillStyle = '#f8fafc';
          ctx.fillRect(0, 0, cssW, cssH);
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
          ctx.lineWidth = 1;
          for (let x = 0; x < cssW; x += 36) {
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, cssH);
            ctx.stroke();
          }
          for (let y = 0; y < cssH; y += 36) {
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(cssW, y);
            ctx.stroke();
          }
        } else {
          ctx.fillStyle = '#070d1c';
          ctx.fillRect(0, 0, cssW, cssH);
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
          ctx.lineWidth = 1;
          for (let x = 0; x < cssW; x += 40) {
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, cssH);
            ctx.stroke();
          }
          for (let y = 0; y < cssH; y += 40) {
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(cssW, y);
            ctx.stroke();
          }
        }

        const mapVideoPoint = (nx: number, ny: number) => {
          const xNorm = mirror ? 1 - nx : nx;
          if (bg === 'ar' && videoReady && video) {
            const vw = video.videoWidth;
            const vh = video.videoHeight;
            const scale = Math.max(cssW / vw, cssH / vh);
            const renW = vw * scale;
            const renH = vh * scale;
            const offX = (cssW - renW) * 0.5;
            const offY = (cssH - renH) * 0.5;
            return {
              x: Math.max(0, Math.min(1, (offX + xNorm * renW) / cssW)),
              y: Math.max(0, Math.min(1, (offY + ny * renH) / cssH)),
            };
          }
          return { x: xNorm, y: ny };
        };

        // 2. Process 1-hand & 2-hand MediaPipe landmarks
        const hands = cfg.enableGestures && !pausedRef.current ? rawHandsRef.current : [];
        const leftSummary = emptyHandSummary('Left');
        const rightSummary = emptyHandSummary('Right');
        let leftRaw: RawHandData | null = null;
        let rightRaw: RawHandData | null = null;

        for (const h of hands) {
          const prevP = pinchState[h.label];
          const pActive = prevP ? h.pinchRatio < 0.5 : h.pinchRatio < 0.36;
          pinchState[h.label] = pActive;

          const classified = classifyAirGesture(h, pActive);
          const sum: StudioHandSummary = {
            detected: true,
            label: h.label,
            fingerCount: h.fingerCount,
            pinchDistance: h.pinchRatio,
            palmX: mirror ? 1 - h.palmCenter.x : h.palmCenter.x,
            palmY: h.palmCenter.y,
            gesture: classified.studioGesture,
          };
          if (h.label === 'Left') {
            Object.assign(leftSummary, sum);
            leftRaw = h;
          } else {
            Object.assign(rightSummary, sum);
            rightRaw = h;
          }
        }
        if (!leftRaw) pinchState.Left = false;
        if (!rightRaw) pinchState.Right = false;

        let currentGesture: StudioGestureType = 'idle';
        let handModeState: AirWriteModeState = pointerDown
          ? manualToolRef.current === 'draw'
            ? 'DRAW'
            : manualToolRef.current === 'grab'
            ? 'GRAB'
            : 'ERASE'
          : 'IDLE';
        let isPeaceHeld = false;
        let twoHandSpan: number | null = null;
        let activeLeftSizeVal: number | null = null;

        if (hands.length === 2 && leftRaw && rightRaw) {
          // --- TWO-HAND POWER MODE ---
          const lPt = mapVideoPoint(leftRaw.palmCenter.x, leftRaw.palmCenter.y);
          const rTip = mapVideoPoint(rightRaw.indexTip.x, rightRaw.indexTip.y);
          const rPalm = mapVideoPoint(rightRaw.palmCenter.x, rightRaw.palmCenter.y);

          const rClass = classifyAirGesture(rightRaw, pinchState.Right);

          if (rClass.mode === 'DRAW') {
            // Sub-mode A: Right hand writes while Left hand height controls Brush Size!
            prevTwoDist = null;
            prevTwoMidX = null;
            prevTwoMidY = null;
            const targetW = Math.round(Math.max(2, Math.min(20, (1 - lPt.y) * 20)));
            activeLeftSizeVal = targetW;
            if (Math.abs(targetW - lastLeftSizeSent) >= 1) {
              lastLeftSizeSent = targetW;
              onLineWidthRef.current(targetW);
            }

            if (!hasTip) {
              smoothTipX = rTip.x;
              smoothTipY = rTip.y;
              hasTip = true;
            } else {
              const alpha = 1 - Math.exp(-20 * dt);
              smoothTipX += (rTip.x - smoothTipX) * alpha;
              smoothTipY += (rTip.y - smoothTipY) * alpha;
            }
            handModeState = 'DRAW';
            currentGesture = 'point';
            lastDrawSeenMs = nowMs;

            if (brushRef.current === 'laser') {
              laserTrailRef.current.push({ x: smoothTipX, y: smoothTipY, t: nowMs, color: colorRef.current });
            } else if (!pointerDown) {
              const b = screenToBoard(smoothTipX, smoothTipY);
              const active = activeStrokeRef.current;
              if (!active) {
                pushUndoSnapshot();
                lastCalligPointMs = nowMs;
                activeStrokeRef.current = {
                  id: nextStrokeId(),
                  points: [{ x: b.x, y: b.y, w: 1 }],
                  color: colorRef.current,
                  width: lineWidthRef.current,
                  glow: glowRef.current,
                  brush: brushRef.current,
                };
              } else {
                const last = active.points[active.points.length - 1];
                const distPx = Math.hypot((b.x - last.x) * cssW, (b.y - last.y) * cssH);
                if (distPx >= 2.2) {
                  const dtMs = Math.max(8, nowMs - lastCalligPointMs);
                  lastCalligPointMs = nowMs;
                  const speed = distPx / dtMs;
                  const wMult = Math.max(0.45, Math.min(1.9, 1.55 - speed * 0.8));
                  active.points.push({ x: b.x, y: b.y, w: wMult });
                }
              }
            }
          } else {
            // Sub-mode B: Both hands zoom & pan the whole whiteboard!
            finalizeActiveStroke();
            grabbedIds = [];
            grabUndoPushed = false;
            handModeState = 'ZOOM';
            const dist = Math.hypot(rPalm.x - lPt.x, rPalm.y - lPt.y);
            const midX = (lPt.x + rPalm.x) * 0.5;
            const midY = (lPt.y + rPalm.y) * 0.5;
            twoHandSpan = dist;

            if (prevTwoDist !== null && prevTwoMidX !== null && prevTwoMidY !== null) {
              const dScale = dist - prevTwoDist;
              if (Math.abs(dScale) > 0.002) {
                transformRef.current.zoom = Math.max(
                  0.6,
                  Math.min(2.6, transformRef.current.zoom * (1 + dScale * 2.1))
                );
                currentGesture = dScale > 0 ? 'two-hand-expand' : 'two-hand-compress';
                if (nowMs - lastZoomPushMs > 120) {
                  lastZoomPushMs = nowMs;
                  onZoomRef.current?.(Number(transformRef.current.zoom.toFixed(2)));
                }
              }
              transformRef.current.panX = Math.max(
                -0.65,
                Math.min(0.65, transformRef.current.panX + (midX - prevTwoMidX))
              );
              transformRef.current.panY = Math.max(
                -0.65,
                Math.min(0.65, transformRef.current.panY + (midY - prevTwoMidY))
              );
            }
            prevTwoDist = dist;
            prevTwoMidX = midX;
            prevTwoMidY = midY;
          }
        } else if (hands.length === 1) {
          prevTwoDist = null;
          prevTwoMidX = null;
          prevTwoMidY = null;

          const primary = hands[0];
          primaryHandLabel = primary.label;
          const rawTip = mapVideoPoint(primary.indexTip.x, primary.indexTip.y);
          const rawPalm = mapVideoPoint(primary.palmCenter.x, primary.palmCenter.y);

          const baseRate = 6 + (1 - cfg.gestureSmoothing) * 26;
          if (!hasTip) {
            smoothTipX = rawTip.x;
            smoothTipY = rawTip.y;
            smoothPalmX = rawPalm.x;
            smoothPalmY = rawPalm.y;
            hasTip = true;
          } else {
            const speed = Math.hypot(rawTip.x - smoothTipX, rawTip.y - smoothTipY) / dt;
            const tipAlpha = Math.min(0.95, Math.max(0.18, 1 - Math.exp(-(baseRate + speed * 8.5) * dt)));
            const palmAlpha = 1 - Math.exp(-16 * dt);
            smoothTipX += (rawTip.x - smoothTipX) * tipAlpha;
            smoothTipY += (rawTip.y - smoothTipY) * tipAlpha;
            smoothPalmX += (rawPalm.x - smoothPalmX) * palmAlpha;
            smoothPalmY += (rawPalm.y - smoothPalmY) * palmAlpha;
          }

          const classified = classifyAirGesture(primary, pinchState[primary.label]);
          currentGesture = classified.studioGesture;
          isPeaceHeld = classified.isPeace;

          if (classified.mode === stableMode) {
            pendingMode = classified.mode;
            pendingModeFrames = 0;
          } else if (classified.mode === pendingMode) {
            pendingModeFrames += 1;
            const needFrames = classified.mode === 'DRAW' || classified.mode === 'GRAB' ? 2 : 3;
            if (pendingModeFrames >= needFrames) {
              if (stableMode === 'DRAW' && classified.mode !== 'DRAW' && !pointerDown) {
                finalizeActiveStroke();
              }
              if (stableMode === 'GRAB' && classified.mode !== 'GRAB' && !pointerDown) {
                grabbedIds = [];
                grabUndoPushed = false;
              }
              stableMode = classified.mode;
              pendingModeFrames = 0;
              eraseUndoPushed = false;
            }
          } else {
            pendingMode = classified.mode;
            pendingModeFrames = 1;
          }

          handModeState = stableMode;

          // Hold Peace (2 fingers) 550ms -> cycle ink color
          if (isPeaceHeld) {
            peaceHoldMs += dt * 1000;
            if (peaceHoldMs >= 550 && !peaceTriggeredThisHold) {
              peaceTriggeredThisHold = true;
              const idx = AIR_WRITE_COLORS.findIndex(
                (c) => c.hex.toLowerCase() === colorRef.current.toLowerCase()
              );
              const next = AIR_WRITE_COLORS[(idx + 1) % AIR_WRITE_COLORS.length];
              onColorRef.current(next.hex);
              showToast(`Color: ${next.name}`);
              studioSound.playSelect(cfg.enableSound);
            }
          } else {
            peaceHoldMs = 0;
            peaceTriggeredThisHold = false;
          }

          const boardTip = screenToBoard(smoothTipX, smoothTipY);
          const boardPalm = screenToBoard(smoothPalmX, smoothPalmY);

          if (handModeState === 'DRAW') {
            lastDrawSeenMs = nowMs;
            if (brushRef.current === 'laser') {
              laserTrailRef.current.push({ x: smoothTipX, y: smoothTipY, t: nowMs, color: colorRef.current });
            } else if (!pointerDown) {
              const active = activeStrokeRef.current;
              if (!active) {
                pushUndoSnapshot();
                lastCalligPointMs = nowMs;
                activeStrokeRef.current = {
                  id: nextStrokeId(),
                  points: [{ x: boardTip.x, y: boardTip.y, w: 1 }],
                  color: colorRef.current,
                  width: lineWidthRef.current,
                  glow: glowRef.current,
                  brush: brushRef.current,
                };
              } else {
                const last = active.points[active.points.length - 1];
                const distPx = Math.hypot((boardTip.x - last.x) * cssW, (boardTip.y - last.y) * cssH);
                if (distPx >= 2.2) {
                  const dtMs = Math.max(8, nowMs - lastCalligPointMs);
                  lastCalligPointMs = nowMs;
                  const speed = distPx / dtMs;
                  const wMult = Math.max(0.45, Math.min(1.9, 1.55 - speed * 0.8));
                  active.points.push({ x: boardTip.x, y: boardTip.y, w: wMult });
                }
              }
            }
          } else if (handModeState === 'GRAB') {
            if (!pointerDown) {
              if (grabbedIds.length === 0) {
                startGrabAt(boardTip.x, boardTip.y);
              } else {
                dragGrabTo(boardTip.x, boardTip.y);
              }
            }
          } else if (handModeState === 'ERASE') {
            if (!pointerDown) finalizeActiveStroke();
            const res = eraseStrokesWithCircle(
              getCurrentStrokes(),
              boardPalm.x * cssW,
              boardPalm.y * cssH,
              eraserRadiusRef.current / transformRef.current.zoom,
              cssW,
              cssH,
              nextStrokeId
            );
            if (res.erasedAny) {
              if (!eraseUndoPushed) {
                pushUndoSnapshot();
                eraseUndoPushed = true;
              }
              setCurrentStrokes(res.next);
            }
          } else {
            if (!pointerDown && activeStrokeRef.current && nowMs - lastDrawSeenMs > 90) {
              finalizeActiveStroke();
            }
          }
        } else {
          hasTip = false;
          primaryHandLabel = null;
          prevTwoDist = null;
          prevTwoMidX = null;
          prevTwoMidY = null;
          stableMode = 'IDLE';
          pendingMode = 'IDLE';
          pendingModeFrames = 0;
          peaceHoldMs = 0;
          peaceTriggeredThisHold = false;
          if (!pointerDown) {
            grabbedIds = [];
            grabUndoPushed = false;
            if (activeStrokeRef.current && nowMs - lastDrawSeenMs > 120) {
              finalizeActiveStroke();
            }
          }
        }

        void primaryHandLabel;

        // 3. Render persistent ink strokes inside pan/zoom board transform
        const { zoom, panX, panY } = transformRef.current;
        ctx.save();
        ctx.translate(cssW * (0.5 + panX), cssH * (0.5 + panY));
        ctx.scale(zoom, zoom);
        ctx.translate(-cssW * 0.5, -cssH * 0.5);

        const currentStrokes = getCurrentStrokes();
        for (const stroke of currentStrokes) {
          drawSmoothStroke(ctx, stroke, cssW, cssH);
        }
        if (activeStrokeRef.current) {
          drawSmoothStroke(ctx, activeStrokeRef.current, cssW, cssH);
        }

        // Highlight grabbed cluster bounding box when pinching/dragging
        if (grabbedIds.length > 0) {
          const idSet = new Set(grabbedIds);
          let minX = Infinity;
          let maxX = -Infinity;
          let minY = Infinity;
          let maxY = -Infinity;
          for (const s of currentStrokes) {
            if (!idSet.has(s.id)) continue;
            const b = getStrokeBounds(s, cssW, cssH);
            if (b.minX < minX) minX = b.minX;
            if (b.maxX > maxX) maxX = b.maxX;
            if (b.minY < minY) minY = b.minY;
            if (b.maxY > maxY) maxY = b.maxY;
          }
          if (Number.isFinite(minX)) {
            ctx.save();
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 2 / zoom;
            ctx.setLineDash([6 / zoom, 4 / zoom]);
            ctx.strokeRect(minX - 4, minY - 4, maxX - minX + 8, maxY - minY + 8);
            ctx.restore();
          }
        }
        ctx.restore();

        // 4. Render fading Laser Pointer trail (screen space)
        const LASER_LIFE = 1350;
        if (laserTrailRef.current.length > 0) {
          laserTrailRef.current = laserTrailRef.current.filter((d) => nowMs - d.t < LASER_LIFE);
          const dots = laserTrailRef.current;
          ctx.save();
          ctx.lineCap = 'round';
          for (let i = 1; i < dots.length; i++) {
            const d0 = dots[i - 1];
            const d1 = dots[i];
            const alpha = Math.max(0, 1 - (nowMs - d1.t) / LASER_LIFE);
            if (Math.hypot(d1.x - d0.x, d1.y - d0.y) > 0.14) continue;
            ctx.globalAlpha = alpha * 0.45;
            ctx.strokeStyle = d1.color;
            ctx.lineWidth = 12 * alpha + 2;
            ctx.beginPath();
            ctx.moveTo(d0.x * cssW, d0.y * cssH);
            ctx.lineTo(d1.x * cssW, d1.y * cssH);
            ctx.stroke();

            ctx.globalAlpha = alpha * 0.95;
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 4 * alpha + 0.5;
            ctx.stroke();
          }
          const head = dots[dots.length - 1];
          if (head && nowMs - head.t < 240) {
            ctx.globalAlpha = 0.95;
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(head.x * cssW, head.y * cssH, 5.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = head.color;
            ctx.lineWidth = 3;
            ctx.stroke();
          }
          ctx.restore();
        }

        // 5. Hand skeleton overlay
        if (showSkeletonRef.current && hands.length > 0) {
          for (const h of hands) {
            drawHandSkeleton(h, mirror, handModeState);
          }
        }

        // 6. Live cursor / eraser ring / grab indicator / peace color-cycle arc
        if (hands.length === 1) {
          if (handModeState === 'ERASE') {
            ctx.save();
            ctx.beginPath();
            ctx.arc(smoothPalmX * cssW, smoothPalmY * cssH, eraserRadiusRef.current, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
            ctx.lineWidth = 2.5;
            ctx.stroke();
            ctx.restore();
          } else if (handModeState === 'GRAB') {
            ctx.save();
            ctx.beginPath();
            ctx.arc(smoothTipX * cssW, smoothTipY * cssH, 16, 0, Math.PI * 2);
            ctx.fillStyle = grabbedIds.length > 0 ? 'rgba(245, 158, 11, 0.22)' : 'rgba(56, 189, 248, 0.15)';
            ctx.fill();
            ctx.strokeStyle = grabbedIds.length > 0 ? '#f59e0b' : '#38bdf8';
            ctx.lineWidth = 2.5;
            ctx.stroke();
            ctx.restore();
          } else if (handModeState === 'DRAW') {
            ctx.save();
            ctx.beginPath();
            ctx.arc(smoothTipX * cssW, smoothTipY * cssH, Math.max(7, lineWidthRef.current * 0.9), 0, Math.PI * 2);
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(smoothTipX * cssW, smoothTipY * cssH, Math.max(4, lineWidthRef.current * 0.52), 0, Math.PI * 2);
            ctx.fillStyle = colorRef.current;
            ctx.fill();
            ctx.restore();
          } else if (isPeaceHeld) {
            const progress = Math.min(1, peaceHoldMs / 550);
            ctx.save();
            ctx.beginPath();
            ctx.arc(
              smoothTipX * cssW,
              smoothTipY * cssH,
              20,
              -Math.PI / 2,
              -Math.PI / 2 + progress * Math.PI * 2
            );
            ctx.strokeStyle = peaceTriggeredThisHold ? '#22c55e' : '#facc15';
            ctx.lineWidth = 3.5;
            ctx.lineCap = 'round';
            ctx.stroke();
            ctx.restore();
          }
        } else if (hands.length === 2 && handModeState === 'ZOOM' && leftRaw && rightRaw) {
          const lp = mapVideoPoint(leftRaw.palmCenter.x, leftRaw.palmCenter.y);
          const rp = mapVideoPoint(rightRaw.palmCenter.x, rightRaw.palmCenter.y);
          ctx.save();
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.78)';
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 4]);
          ctx.beginPath();
          ctx.moveTo(lp.x * cssW, lp.y * cssH);
          ctx.lineTo(rp.x * cssW, rp.y * cssH);
          ctx.stroke();
          ctx.restore();
        } else if (pointerInside) {
          const px = pointerX * cssW;
          const py = pointerY * cssH;
          if (manualToolRef.current === 'erase') {
            ctx.save();
            ctx.beginPath();
            ctx.arc(px, py, eraserRadiusRef.current, 0, Math.PI * 2);
            ctx.strokeStyle = bg === 'light' ? 'rgba(15, 23, 42, 0.65)' : 'rgba(255, 255, 255, 0.85)';
            ctx.lineWidth = 2;
            ctx.setLineDash([6, 4]);
            ctx.stroke();
            ctx.restore();
          } else if (manualToolRef.current === 'grab') {
            ctx.save();
            ctx.beginPath();
            ctx.arc(px, py, 12, 0, Math.PI * 2);
            ctx.strokeStyle = '#f59e0b';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.restore();
          } else {
            ctx.save();
            ctx.beginPath();
            ctx.arc(px, py, Math.max(4, lineWidthRef.current * 0.5), 0, Math.PI * 2);
            ctx.fillStyle = colorRef.current;
            ctx.fill();
            ctx.strokeStyle = bg === 'light' ? '#0f172a' : '#ffffff';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.restore();
          }
        }

        // 7. Export PNG snapshot
        if (exportSignalRef.current !== lastExportHandled) {
          lastExportHandled = exportSignalRef.current;
          try {
            const dataUrl = canvas.toDataURL('image/png');
            const link = document.createElement('a');
            link.download = `kinetix-air-writing-p${pageIndexRef.current + 1}-${Date.now()}.png`;
            link.href = dataUrl;
            link.click();
          } catch {
            // Ignore snapshot errors
          }
        }

        // 8. Throttled UI telemetry
        if (handModeState !== lastAirModePushed) {
          lastAirModePushed = handModeState;
          onAirModeRef.current?.(handModeState);
        }

        if (nowMs - lastTelemetryPushMs >= 140) {
          lastTelemetryPushMs = nowMs;
          setLeftSizeHud(activeLeftSizeVal);
          onTelemetryRef.current({
            handsDetected: hands.length,
            left: leftSummary,
            right: rightSummary,
            gesture: currentGesture,
            twoHandDistance: twoHandSpan,
            fps: measuredFps,
            activeParticles: 0,
            paused: pausedRef.current,
            strokeCount: getCurrentStrokes().length + (activeStrokeRef.current ? 1 : 0),
          });
        }

        frameId = requestAnimationFrame(render);
      };

      frameId = requestAnimationFrame(render);

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        ro.disconnect();
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', finishPointerStroke);
        canvas.removeEventListener('pointerleave', onPointerLeave);
      };
    }, [rawHandsRef, videoRef]);

    const colorObj =
      AIR_WRITE_COLORS.find((c) => c.hex.toLowerCase() === activeColor.toLowerCase()) ??
      AIR_WRITE_COLORS[0];

    const handleCycleColor = () => {
      const idx = AIR_WRITE_COLORS.findIndex(
        (c) => c.hex.toLowerCase() === activeColor.toLowerCase()
      );
      const next = AIR_WRITE_COLORS[(idx + 1) % AIR_WRITE_COLORS.length];
      onChangeColor(next.hex);
    };

    return (
      <div
        ref={containerRef}
        className="relative h-full w-full min-h-[460px] select-none overflow-hidden bg-slate-950"
      >
        <canvas
          ref={canvasRef}
          className={`block h-full w-full touch-none ${
            manualTool === 'erase'
              ? 'cursor-none'
              : manualTool === 'grab'
              ? 'cursor-grab active:cursor-grabbing'
              : 'cursor-crosshair'
          }`}
          aria-label="Advanced AR Air Writing Canvas"
        />

        {/* Crisp top HUD chips */}
        <div className="pointer-events-none absolute left-3 right-3 top-3 flex flex-wrap items-center justify-between gap-2">
          <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleCycleColor}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-slate-950/85 px-2.5 py-1 text-[11px] font-bold tracking-wide text-white cursor-pointer hover:bg-slate-900"
              title="Click to cycle ink color (or hold 2-finger Peace sign)"
            >
              <span
                className="h-2.5 w-2.5 rounded-full border border-white/80"
                style={{ backgroundColor: colorObj.hex }}
              />
              {colorObj.name}
            </button>
            <span className="rounded-lg border border-white/20 bg-slate-950/80 px-2.5 py-1 font-mono text-[11px] font-semibold text-slate-100">
              LINE: {lineWidth}
            </span>
            <span className="rounded-lg border border-white/20 bg-slate-950/80 px-2.5 py-1 font-mono text-[11px] font-semibold text-slate-100">
              ERASER: {eraserRadius}
            </span>
            {leftSizeHud !== null && (
              <span className="rounded-lg border border-cyan-400/50 bg-cyan-950/85 px-2.5 py-1 font-mono text-[11px] font-semibold text-cyan-200">
                L-HAND SIZE: {leftSizeHud}
              </span>
            )}
          </div>

          <span className="hidden md:inline rounded-lg border border-white/15 bg-slate-950/75 px-2.5 py-1 text-[11px] font-medium text-sky-100">
            1 Finger: Draw · Pinch: Move · 2 Fingers: Color · Palm: Erase · 2 Hands: Zoom/Size
          </span>
        </div>

        {/* Ephemeral snap / action toast */}
        {shapeToast && (
          <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-xl border border-emerald-400/40 bg-slate-950/90 px-3.5 py-1.5 text-xs font-semibold text-emerald-300 shadow-lg">
            {shapeToast}
          </div>
        )}

        {/* Start camera prompt if camera off & in AR mode */}
        {!cameraActive && bgMode === 'ar' && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
            <div className="pointer-events-auto flex flex-col items-center rounded-2xl border border-white/20 bg-slate-950/85 px-6 py-5 text-center text-white shadow-xl">
              <Camera className="h-8 w-8 text-cyan-400" />
              <p className="mt-2.5 font-display text-base font-semibold">
                Advanced AR Air Writing Ready
              </p>
              <p className="mt-1 max-w-xs text-xs text-slate-300">
                Write with 1 finger, grab words with Pinch, erase with Palm, zoom with 2 hands — plus OCR, Math Solver, Auto-Shapes, Pages &amp; Video Recording.
              </p>
              <button
                type="button"
                onClick={onStartCamera}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 cursor-pointer"
              >
                <Camera className="h-4 w-4" />
                Start Camera
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }
);
