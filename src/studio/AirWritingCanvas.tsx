import { Camera } from 'lucide-react';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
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
import { studioSound } from './soundEffects';

export type AirWriteModeState = 'IDLE' | 'DRAW' | 'ERASE';
export type AirWriteBgMode = 'ar' | 'dark' | 'light';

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

const HAND_CONNECTIONS: ReadonlyArray<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

interface InkPoint {
  x: number; // normalized 0..1 of canvas width
  y: number; // normalized 0..1 of canvas height
}

interface InkStroke {
  points: InkPoint[];
  color: string;
  width: number;
  glow: boolean;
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
  manualTool: 'draw' | 'erase';
  showSkeleton: boolean;
  onChangeColor: (hex: string) => void;
  onStartCamera: () => void;
  onTelemetry: (telemetry: StudioHandTelemetry) => void;
  onAirModeChange?: (state: AirWriteModeState) => void;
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

/**
 * Reliable, thumb-tolerant posture classification tailored for fast air-writing:
 * - Index only -> DRAW
 * - Index + Middle (Peace / V-sign) -> IDLE + hold to cycle ink color
 * - 4 fingers up (Open palm) -> ERASE with palm-centered eraser ring
 * - Closed fist -> IDLE (pen lifted safely)
 */
function classifyAirGesture(hand: RawHandData): {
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
    points: s.points.map((p) => ({ x: p.x, y: p.y })),
  }));
}

/**
 * True segment-level whiteboard eraser: removes points inside the circular eraser
 * and splits affected strokes cleanly into surviving sub-strokes.
 */
function eraseStrokesWithCircle(
  strokes: InkStroke[],
  cxPx: number,
  cyPx: number,
  radiusPx: number,
  canvasW: number,
  canvasH: number
): { next: InkStroke[]; erasedAny: boolean } {
  const next: InkStroke[] = [];
  let erasedAny = false;
  const rSq = radiusPx * radiusPx;

  for (const stroke of strokes) {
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
          next.push({ ...stroke, points: segment });
          segment = [];
        }
      } else {
        // Also check segment midpoint against previous point so fast wipes don't skip lines
        if (segment.length > 0) {
          const prev = segment[segment.length - 1];
          const mx = ((prev.x + p.x) * 0.5) * canvasW;
          const my = ((prev.y + p.y) * 0.5) * canvasH;
          const mdx = mx - cxPx;
          const mdy = my - cyPx;
          if (mdx * mdx + mdy * mdy <= rSq) {
            erasedAny = true;
            next.push({ ...stroke, points: segment });
            segment = [p];
            continue;
          }
        }
        segment.push(p);
      }
    }
    if (segment.length >= 1) {
      next.push({ ...stroke, points: segment });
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

  const drawPath = () => {
    ctx.beginPath();
    if (pts.length === 1) {
      const x = pts[0].x * canvasW;
      const y = pts[0].y * canvasH;
      ctx.arc(x, y, stroke.width * 0.5, 0, Math.PI * 2);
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
      const mx = ((pts[i].x + pts[i + 1].x) * 0.5) * canvasW;
      const my = ((pts[i].y + pts[i + 1].y) * 0.5) * canvasH;
      ctx.quadraticCurveTo(pts[i].x * canvasW, pts[i].y * canvasH, mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x * canvasW, last.y * canvasH);
    ctx.stroke();
  };

  if (stroke.glow) {
    // Fast dual-pass neon glow (no expensive canvas shadowBlur stutter on 8 GB PCs)
    ctx.globalAlpha = 0.28;
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineWidth = stroke.width * 2.5;
    drawPath();

    ctx.globalAlpha = 0.96;
    ctx.lineWidth = stroke.width;
    drawPath();

    // Subtle bright inner core for crisp readability on bright webcam backgrounds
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

export const AirWritingCanvas = forwardRef<StudioActionHandle, AirWritingCanvasProps>(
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
      manualTool,
      showSkeleton,
      onChangeColor,
      onStartCamera,
      onTelemetry,
      onAirModeChange,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    // Keep latest props in refs so the 60fps render loop never restarts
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
    const manualToolRef = useRef(manualTool);
    manualToolRef.current = manualTool;
    const showSkeletonRef = useRef(showSkeleton);
    showSkeletonRef.current = showSkeleton;
    const onColorRef = useRef(onChangeColor);
    onColorRef.current = onChangeColor;
    const onTelemetryRef = useRef(onTelemetry);
    onTelemetryRef.current = onTelemetry;
    const onAirModeRef = useRef(onAirModeChange);
    onAirModeRef.current = onAirModeChange;

    // Persistent stroke & undo buffers
    const strokesRef = useRef<InkStroke[]>([]);
    const undoStackRef = useRef<InkStroke[][]>([]);
    const activeStrokeRef = useRef<InkStroke | null>(null);
    const pausedRef = useRef(false);
    const exportSignalRef = useRef(0);

    const pushUndoSnapshot = () => {
      const snap = cloneStrokes(strokesRef.current);
      undoStackRef.current.push(snap);
      if (undoStackRef.current.length > 24) {
        undoStackRef.current.shift();
      }
    };

    useImperativeHandle(ref, () => ({
      resetCamera: () => {
        // Not used in 2D AR canvas
      },
      resetSelectedObject: () => {
        // Not used in 2D AR canvas
      },
      triggerBurst: () => {
        // Cycle ink color as a quick action in Air Writing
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
        const prev = undoStackRef.current.pop();
        if (prev) {
          strokesRef.current = prev;
        } else if (strokesRef.current.length > 0) {
          strokesRef.current = strokesRef.current.slice(0, -1);
        }
        studioSound.playToggle(settingsRef.current.enableSound, false);
      },
      clearDrawing: () => {
        if (strokesRef.current.length > 0 || activeStrokeRef.current) {
          pushUndoSnapshot();
        }
        activeStrokeRef.current = null;
        strokesRef.current = [];
        studioSound.playToggle(settingsRef.current.enableSound, false);
      },
      saveDrawingSnapshot: () => {
        exportSignalRef.current += 1;
        studioSound.playSelect(settingsRef.current.enableSound);
      },
    }));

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
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      };
      resize();

      const ro = new ResizeObserver(resize);
      ro.observe(container);

      // Smoothing & state machine memory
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
      let eraseUndoPushed = false;
      let lastDrawSeenMs = 0;
      let lastAirModePushed: AirWriteModeState = 'IDLE';
      let lastExportHandled = 0;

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

      const onPointerDown = (e: PointerEvent) => {
        if (e.button !== 0) return;
        pointerDown = true;
        pointerInside = true;
        const p = toNorm(e);
        pointerX = p.x;
        pointerY = p.y;
        eraseUndoPushed = false;

        if (manualToolRef.current === 'draw') {
          pushUndoSnapshot();
          activeStrokeRef.current = {
            points: [{ x: p.x, y: p.y }],
            color: colorRef.current,
            width: lineWidthRef.current,
            glow: glowRef.current,
          };
        } else {
          const res = eraseStrokesWithCircle(
            strokesRef.current,
            p.x * cssW,
            p.y * cssH,
            eraserRadiusRef.current,
            cssW,
            cssH
          );
          if (res.erasedAny) {
            pushUndoSnapshot();
            eraseUndoPushed = true;
            strokesRef.current = res.next;
          }
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        const p = toNorm(e);
        pointerX = p.x;
        pointerY = p.y;
        pointerInside = true;
        if (!pointerDown) return;

        if (manualToolRef.current === 'draw') {
          const active = activeStrokeRef.current;
          if (!active) return;
          const last = active.points[active.points.length - 1];
          const distPx = Math.hypot((p.x - last.x) * cssW, (p.y - last.y) * cssH);
          if (distPx >= 2.2) {
            active.points.push({ x: p.x, y: p.y });
          }
        } else {
          const res = eraseStrokesWithCircle(
            strokesRef.current,
            p.x * cssW,
            p.y * cssH,
            eraserRadiusRef.current,
            cssW,
            cssH
          );
          if (res.erasedAny) {
            if (!eraseUndoPushed) {
              pushUndoSnapshot();
              eraseUndoPushed = true;
            }
            strokesRef.current = res.next;
          }
        }
      };

      const finishPointerStroke = () => {
        if (!pointerDown) return;
        pointerDown = false;
        if (activeStrokeRef.current) {
          strokesRef.current.push(activeStrokeRef.current);
          activeStrokeRef.current = null;
        }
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

        // Compute object-cover transform so skeleton lines match mirrored video pixel-for-pixel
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

        // Crisp red landmark dots matching the iconic AR air-writing look
        for (let i = 0; i < 21; i++) {
          const p = pt(i);
          const isIndexTip = i === 8;
          ctx.beginPath();
          ctx.fillStyle =
            isIndexTip && activeMode === 'DRAW'
              ? colorRef.current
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

        // 1. Background layer (Live AR Webcam / Dark Board / Light Whiteboard)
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

          // Subtle contrast veil so bright neon ink pops sharply even near windows
          ctx.fillStyle = 'rgba(2, 6, 23, 0.14)';
          ctx.fillRect(0, 0, cssW, cssH);
        } else if (bg === 'light') {
          ctx.fillStyle = '#f8fafc';
          ctx.fillRect(0, 0, cssW, cssH);
          // Subtle studio grid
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

        // Helper to map normalized webcam coords into canvas-space matching object-cover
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

        // 2. Process real MediaPipe hand landmarks
        const hands = cfg.enableGestures && !pausedRef.current ? rawHandsRef.current : [];
        const leftSummary = emptyHandSummary('Left');
        const rightSummary = emptyHandSummary('Right');
        let leftRaw: RawHandData | null = null;
        let rightRaw: RawHandData | null = null;

        for (const h of hands) {
          const classified = classifyAirGesture(h);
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

        let currentGesture: StudioGestureType = 'idle';
        let handModeState: AirWriteModeState = pointerDown
          ? manualToolRef.current === 'draw'
            ? 'DRAW'
            : 'ERASE'
          : 'IDLE';
        let isPeaceHeld = false;

        if (hands.length > 0) {
          // Sticky primary hand selection
          let primary: RawHandData;
          if (primaryHandLabel === 'Right' && rightRaw) {
            primary = rightRaw;
          } else if (primaryHandLabel === 'Left' && leftRaw) {
            primary = leftRaw;
          } else {
            primary = rightRaw ?? leftRaw ?? hands[0];
            primaryHandLabel = primary.label;
          }

          const rawTip = mapVideoPoint(primary.indexTip.x, primary.indexTip.y);
          const rawPalm = mapVideoPoint(primary.palmCenter.x, primary.palmCenter.y);

          // Velocity-adaptive smoothing: steady when writing fine curves, zero lag on quick sweeps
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

          const classified = classifyAirGesture(primary);
          currentGesture = classified.studioGesture;
          isPeaceHeld = classified.isPeace;

          // Debounce mode transitions (2 frames avoids accidental single-frame splits)
          if (hands.length >= 2) {
            stableMode = 'IDLE';
            pendingMode = 'IDLE';
            pendingModeFrames = 0;
            peaceHoldMs = 0;
            peaceTriggeredThisHold = false;
          } else if (classified.mode === stableMode) {
            pendingMode = classified.mode;
            pendingModeFrames = 0;
          } else if (classified.mode === pendingMode) {
            pendingModeFrames += 1;
            const needFrames = classified.mode === 'DRAW' ? 2 : 3;
            if (pendingModeFrames >= needFrames) {
              stableMode = classified.mode;
              pendingModeFrames = 0;
              eraseUndoPushed = false;
            }
          } else {
            pendingMode = classified.mode;
            pendingModeFrames = 1;
          }

          handModeState = stableMode;

          // Hold Peace (2 fingers) for 550ms -> cycle ink color cleanly!
          if (isPeaceHeld && hands.length === 1) {
            peaceHoldMs += dt * 1000;
            if (peaceHoldMs >= 550 && !peaceTriggeredThisHold) {
              peaceTriggeredThisHold = true;
              const idx = AIR_WRITE_COLORS.findIndex(
                (c) => c.hex.toLowerCase() === colorRef.current.toLowerCase()
              );
              const next = AIR_WRITE_COLORS[(idx + 1) % AIR_WRITE_COLORS.length];
              onColorRef.current(next.hex);
              studioSound.playSelect(cfg.enableSound);
            }
          } else {
            peaceHoldMs = 0;
            peaceTriggeredThisHold = false;
          }

          // Execute hand DRAW or ERASE
          if (handModeState === 'DRAW' && hands.length === 1) {
            lastDrawSeenMs = nowMs;
            const active = activeStrokeRef.current;
            if (!active) {
              if (!pointerDown) {
                pushUndoSnapshot();
                activeStrokeRef.current = {
                  points: [{ x: smoothTipX, y: smoothTipY }],
                  color: colorRef.current,
                  width: lineWidthRef.current,
                  glow: glowRef.current,
                };
              }
            } else if (!pointerDown) {
              const last = active.points[active.points.length - 1];
              const distPx = Math.hypot((smoothTipX - last.x) * cssW, (smoothTipY - last.y) * cssH);
              if (distPx >= 2.2) {
                active.points.push({ x: smoothTipX, y: smoothTipY });
              }
            }
          } else if (handModeState === 'ERASE' && hands.length === 1) {
            if (!pointerDown && activeStrokeRef.current) {
              strokesRef.current.push(activeStrokeRef.current);
              activeStrokeRef.current = null;
            }
            const res = eraseStrokesWithCircle(
              strokesRef.current,
              smoothPalmX * cssW,
              smoothPalmY * cssH,
              eraserRadiusRef.current,
              cssW,
              cssH
            );
            if (res.erasedAny) {
              if (!eraseUndoPushed) {
                pushUndoSnapshot();
                eraseUndoPushed = true;
              }
              strokesRef.current = res.next;
            }
          } else {
            if (!pointerDown && activeStrokeRef.current && nowMs - lastDrawSeenMs > 90) {
              strokesRef.current.push(activeStrokeRef.current);
              activeStrokeRef.current = null;
            }
          }
        } else {
          hasTip = false;
          primaryHandLabel = null;
          stableMode = 'IDLE';
          pendingMode = 'IDLE';
          pendingModeFrames = 0;
          peaceHoldMs = 0;
          peaceTriggeredThisHold = false;
          if (!pointerDown && activeStrokeRef.current && nowMs - lastDrawSeenMs > 120) {
            strokesRef.current.push(activeStrokeRef.current);
            activeStrokeRef.current = null;
          }
        }

        // 3. Render ink strokes
        for (const stroke of strokesRef.current) {
          drawSmoothStroke(ctx, stroke, cssW, cssH);
        }
        if (activeStrokeRef.current) {
          drawSmoothStroke(ctx, activeStrokeRef.current, cssW, cssH);
        }

        // 4. Render hand skeleton overlay on top of ink (just like the AR demo video)
        if (showSkeletonRef.current && hands.length > 0) {
          for (const h of hands) {
            drawHandSkeleton(h, mirror, handModeState);
          }
        }

        // 5. Render live cursor / eraser ring / Peace color-cycle ring
        if (hands.length === 1) {
          if (handModeState === 'ERASE') {
            const ex = smoothPalmX * cssW;
            const ey = smoothPalmY * cssH;
            const er = eraserRadiusRef.current;
            ctx.save();
            ctx.beginPath();
            ctx.arc(ex, ey, er, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
            ctx.lineWidth = 2.5;
            ctx.stroke();
            ctx.restore();
          } else if (handModeState === 'DRAW') {
            const dx = smoothTipX * cssW;
            const dy = smoothTipY * cssH;
            ctx.save();
            ctx.beginPath();
            ctx.arc(dx, dy, Math.max(7, lineWidthRef.current * 0.9), 0, Math.PI * 2);
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(dx, dy, Math.max(4, lineWidthRef.current * 0.52), 0, Math.PI * 2);
            ctx.fillStyle = colorRef.current;
            ctx.fill();
            ctx.restore();
          } else if (isPeaceHeld) {
            const px = smoothTipX * cssW;
            const py = smoothTipY * cssH;
            const progress = Math.min(1, peaceHoldMs / 550);
            ctx.save();
            ctx.beginPath();
            ctx.arc(px, py, 20, -Math.PI / 2, -Math.PI / 2 + progress * Math.PI * 2);
            ctx.strokeStyle = peaceTriggeredThisHold ? '#22c55e' : '#facc15';
            ctx.lineWidth = 3.5;
            ctx.lineCap = 'round';
            ctx.stroke();
            ctx.restore();
          }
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

        // 6. Export snapshot (PNG) if requested
        if (exportSignalRef.current !== lastExportHandled) {
          lastExportHandled = exportSignalRef.current;
          try {
            const dataUrl = canvas.toDataURL('image/png');
            const link = document.createElement('a');
            link.download = `kinetix-air-writing-${Date.now()}.png`;
            link.href = dataUrl;
            link.click();
          } catch {
            // Ignore snapshot errors
          }
        }

        // 7. Throttled HUD & telemetry sync
        if (handModeState !== lastAirModePushed) {
          lastAirModePushed = handModeState;
          onAirModeRef.current?.(handModeState);
        }

        if (nowMs - lastTelemetryPushMs >= 140) {
          lastTelemetryPushMs = nowMs;
          onTelemetryRef.current({
            handsDetected: hands.length,
            left: leftSummary,
            right: rightSummary,
            gesture: currentGesture,
            twoHandDistance: null,
            fps: measuredFps,
            activeParticles: 0,
            paused: pausedRef.current,
            strokeCount: strokesRef.current.length + (activeStrokeRef.current ? 1 : 0),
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
            manualTool === 'erase' ? 'cursor-none' : 'cursor-crosshair'
          }`}
          aria-label="Live AR Air Writing Canvas"
        />

        {/* Crisp top status chips mirroring the Air Writing HUD */}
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
          </div>

          <span className="rounded-lg border border-white/15 bg-slate-950/75 px-2.5 py-1 text-[11px] font-medium text-sky-100">
            1 Finger: Draw · 2 Fingers: Pause &amp; Color · Palm: Erase
          </span>
        </div>

        {/* Helpful start-camera CTA when camera isn't running yet */}
        {!cameraActive && bgMode === 'ar' && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
            <div className="pointer-events-auto flex flex-col items-center rounded-2xl border border-white/20 bg-slate-950/85 px-6 py-5 text-center text-white shadow-xl">
              <Camera className="h-8 w-8 text-cyan-400" />
              <p className="mt-2.5 font-display text-base font-semibold">
                Live AR Air Writing Ready
              </p>
              <p className="mt-1 max-w-xs text-xs text-slate-300">
                Start your camera to write in the air with your index finger, switch colors with a Peace sign, and erase with your open palm.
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
