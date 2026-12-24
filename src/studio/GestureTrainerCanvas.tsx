import {
  Camera,
  CheckCircle2,
  Compass,
  Move,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
  type RefObject,
} from 'react';
import type {
  RawHandData,
  StudioHandTelemetry,
  StudioSettings,
} from '../types/studio';
import { airAudioSynth } from './airAudioSynth';
import {
  AirSwipeDetector,
  averageSignatures,
  computePoseSimilarity,
  computeWristTwistDegrees,
  loadCustomGestures,
  normalizeHandSignature,
  saveCustomGestures,
  type AirSwipeDirection,
  type CustomGestureAction,
  type CustomGesturePreset,
} from './gestureEngine';

const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const POSE_COLORS = ['#0ea5e9', '#8b5cf6', '#10b981', '#f59e0b', '#ec4899', '#06b6d4'];

const ACTION_LABELS: Record<CustomGestureAction, string> = {
  chime: 'Play Chime',
  snapshot: 'Save PNG',
  'next-mode': 'Next Mode',
  speak: 'Speak Text',
  flash: 'Show Alert',
};

interface GestureTrainerCanvasProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  rawHandsRef: MutableRefObject<RawHandData[]>;
  settings: StudioSettings;
  mirrorCamera: boolean;
  cameraActive: boolean;
  onStartCamera: () => void;
  onNextMode: () => void;
  onTelemetry: (telemetry: StudioHandTelemetry) => void;
}

export function GestureTrainerCanvas({
  videoRef,
  rawHandsRef,
  settings,
  mirrorCamera,
  cameraActive,
  onStartCamera,
  onNextMode,
  onTelemetry,
}: GestureTrainerCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [presets, setPresets] = useState<CustomGesturePreset[]>(() => loadCustomGestures());
  const [scores, setScores] = useState<Record<string, number>>({});
  const [wristDeg, setWristDeg] = useState(0);
  const [fingerStates, setFingerStates] = useState<boolean[]>([false, false, false, false, false]);
  const [posesOpenMobile, setPosesOpenMobile] = useState(false);
  const [lastSwipe, setLastSwipe] = useState<AirSwipeDirection | null>(null);
  const [newName, setNewName] = useState('');
  const [newAction, setNewAction] = useState<CustomGestureAction>('chime');
  const [newSpeak, setNewSpeak] = useState('Gesture matched!');
  const [countdown, setCountdown] = useState<number | null>(null);
  const [toast, setToast] = useState<{ text: string; color: string } | null>(null);

  const presetsRef = useRef(presets);
  const mirrorRef = useRef(mirrorCamera);
  const settingsRef = useRef(settings);
  presetsRef.current = presets;
  mirrorRef.current = mirrorCamera;
  settingsRef.current = settings;

  const swipeDetectorRef = useRef(new AirSwipeDetector({ cooldownMs: 650 }));
  const capturingRef = useRef<{ active: boolean; samples: number[][] }>({
    active: false,
    samples: [],
  });
  const lastTriggerAtRef = useRef<Record<string, number>>({});
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((text: string, color: string) => {
    setToast({ text, color });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 1800);
  }, []);

  const executeAction = useCallback(
    (preset: CustomGesturePreset) => {
      if (settingsRef.current.enableSound && preset.action !== 'speak') {
        airAudioSynth.playPoseMatch();
      }
      if (preset.action === 'snapshot') {
        const c = canvasRef.current;
        if (c) {
          const link = document.createElement('a');
          link.download = `kinetix-pose-${Date.now()}.png`;
          link.href = c.toDataURL('image/png');
          link.click();
        }
        showToast(`Saved PNG · ${preset.name}`, preset.color);
      } else if (preset.action === 'next-mode') {
        showToast(`Switching mode · ${preset.name}`, preset.color);
        onNextMode();
      } else if (preset.action === 'speak') {
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          try {
            window.speechSynthesis.cancel();
            const u = new SpeechSynthesisUtterance(preset.speakText || preset.name);
            window.speechSynthesis.speak(u);
          } catch {
            // Ignore speech failure
          }
        }
        showToast(`Speaking · ${preset.name}`, preset.color);
      } else {
        showToast(`Matched: ${preset.name}`, preset.color);
      }
    },
    [onNextMode, showToast]
  );

  const startCapturePose = useCallback(() => {
    const label = newName.trim() || `Pose ${presetsRef.current.length + 1}`;
    if (!cameraActive) {
      onStartCamera();
      showToast('Start camera first, then record your pose', '#f59e0b');
      return;
    }

    setCountdown(3);
    let left = 3;
    const timer = window.setInterval(() => {
      left -= 1;
      if (left > 0) {
        setCountdown(left);
        return;
      }
      window.clearInterval(timer);
      setCountdown(0);
      capturingRef.current = { active: true, samples: [] };

      window.setTimeout(() => {
        const captured = capturingRef.current.samples;
        capturingRef.current = { active: false, samples: [] };
        setCountdown(null);
        if (captured.length < 3) {
          showToast('Hold your hand clearly inside camera frame and try again', '#ef4444');
          return;
        }
        const sig = averageSignatures(captured);
        const color = POSE_COLORS[presetsRef.current.length % POSE_COLORS.length];
        const preset: CustomGesturePreset = {
          id: `pose-${Date.now()}`,
          name: label,
          action: newAction,
          speakText: newAction === 'speak' ? newSpeak.trim() || label : undefined,
          color,
          signature: sig,
          createdAt: new Date().toISOString(),
        };
        setPresets((prev) => {
          const next = [preset, ...prev];
          saveCustomGestures(next);
          return next;
        });
        setNewName('');
        if (settingsRef.current.enableSound) airAudioSynth.playPoseMatch();
        showToast(`Saved pose "${label}"!`, color);
      }, 650);
    }, 850);
  }, [cameraActive, newAction, newName, newSpeak, onStartCamera, showToast]);

  const handleDeletePreset = useCallback((id: string) => {
    setPresets((prev) => {
      const next = prev.filter((p) => p.id !== id);
      saveCustomGestures(next);
      return next;
    });
  }, []);

  // Main render + live pose recognition loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let fpsFrames = 0;
    let fpsTimer = lastTime;
    let currentFps = 0;
    let lastUiPush = 0;

    const loop = (now: number) => {
      rafId = window.requestAnimationFrame(loop);
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w === 0 || h === 0) return;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      fpsFrames++;
      if (now - fpsTimer >= 500) {
        currentFps = Math.round((fpsFrames * 1000) / (now - fpsTimer));
        fpsFrames = 0;
        fpsTimer = now;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      const video = videoRef.current;
      if (video && video.readyState >= 2 && video.videoWidth > 0) {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        const scale = Math.max(w / vw, h / vh);
        const dw = vw * scale;
        const dh = vh * scale;
        const dx = (w - dw) / 2;
        const dy = (h - dh) / 2;

        ctx.save();
        if (mirrorRef.current) {
          ctx.translate(w, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(video, dx, dy, dw, dh);
        ctx.restore();
        ctx.fillStyle = 'rgba(2, 6, 23, 0.25)';
        ctx.fillRect(0, 0, w, h);
      } else {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, w, h);
      }

      const hands = settingsRef.current.enableGestures ? rawHandsRef.current : [];
      const primaryHand = hands[0];

      // Draw skeletons aligned with exact object-cover webcam crop
      const hasCoverVideo = Boolean(
        video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0
      );
      const projectLm = (nx: number, ny: number) => {
        if (hasCoverVideo && video) {
          const vw = video.videoWidth;
          const vh = video.videoHeight;
          const scale = Math.max(w / vw, h / vh);
          const dw = vw * scale;
          const dh = vh * scale;
          const dx = (w - dw) / 2;
          const dy = (h - dh) / 2;
          const sxRaw = dx + nx * dw;
          return { x: mirrorRef.current ? w - sxRaw : sxRaw, y: dy + ny * dh };
        }
        return { x: (mirrorRef.current ? 1 - nx : nx) * w, y: ny * h };
      };

      for (const hand of hands) {
        const lms = hand.landmarks;
        if (!lms || lms.length < 21) continue;
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (const [a, b] of HAND_CONNECTIONS) {
          const pA = projectLm(lms[a].x, lms[a].y);
          const pB = projectLm(lms[b].x, lms[b].y);
          ctx.moveTo(pA.x, pA.y);
          ctx.lineTo(pB.x, pB.y);
        }
        ctx.stroke();

        for (let i = 0; i < lms.length; i++) {
          const pt = projectLm(lms[i].x, lms[i].y);
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, [4, 8, 12, 16, 20].includes(i) ? 5.5 : 3.5, 0, Math.PI * 2);
          ctx.fillStyle = [4, 8, 12, 16, 20].includes(i) ? '#38bdf8' : '#f43f5e';
          ctx.fill();
        }
        ctx.restore();
      }

      const nextScores: Record<string, number> = {};
      let twist = 0;
      let swipeEvent: AirSwipeDirection | null = null;

      if (primaryHand && primaryHand.landmarks.length >= 21) {
        const sig = normalizeHandSignature(primaryHand.landmarks, mirrorRef.current);
        if (capturingRef.current.active && sig.length > 0) {
          capturingRef.current.samples.push(sig);
        }

        twist = Math.round(computeWristTwistDegrees(primaryHand.landmarks, mirrorRef.current));

        const palmX = mirrorRef.current ? 1 - primaryHand.palmCenter.x : primaryHand.palmCenter.x;
        const sw = swipeDetectorRef.current.push(palmX, primaryHand.palmCenter.y, now);
        if (sw) {
          swipeEvent = sw.direction;
        }

        for (const p of presetsRef.current) {
          const sim = computePoseSimilarity(sig, p.signature);
          nextScores[p.id] = sim;
          if (!capturingRef.current.active && sim >= 88) {
            const prevTrig = lastTriggerAtRef.current[p.id] ?? 0;
            if (now - prevTrig > 2000) {
              lastTriggerAtRef.current[p.id] = now;
              executeAction(p);
            }
          }
        }
      } else {
        swipeDetectorRef.current.reset();
      }

      ctx.restore();

      if (swipeEvent) {
        setLastSwipe(swipeEvent);
        window.setTimeout(() => setLastSwipe(null), 900);
      }

      if (now - lastUiPush > 130) {
        lastUiPush = now;
        setWristDeg(twist);
        setScores(nextScores);
        if (primaryHand) {
          setFingerStates([
            primaryHand.fingers.thumb,
            primaryHand.fingers.index,
            primaryHand.fingers.middle,
            primaryHand.fingers.ring,
            primaryHand.fingers.pinky,
          ]);
        } else {
          setFingerStates([false, false, false, false, false]);
        }

        const left = hands.find((x) => x.label === 'Left');
        const right = hands.find((x) => x.label === 'Right');
        onTelemetry({
          handsDetected: hands.length,
          left: {
            detected: Boolean(left),
            label: 'Left',
            fingerCount: left?.fingerCount ?? 0,
            pinchDistance: left?.pinchRatio ?? 0,
            palmX: left?.palmCenter.x ?? 0.5,
            palmY: left?.palmCenter.y ?? 0.5,
            gesture: left ? 'open-palm' : 'idle',
          },
          right: {
            detected: Boolean(right),
            label: 'Right',
            fingerCount: right?.fingerCount ?? 0,
            pinchDistance: right?.pinchRatio ?? 0,
            palmX: right?.palmCenter.x ?? 0.5,
            palmY: right?.palmCenter.y ?? 0.5,
            gesture: right ? 'open-palm' : 'idle',
          },
          gesture: swipeEvent ? (`swipe-${swipeEvent}` as StudioHandTelemetry['gesture']) : hands.length > 0 ? 'open-palm' : 'idle',
          twoHandDistance: null,
          fps: currentFps,
          activeParticles: presetsRef.current.length,
          paused: false,
          strokeCount: 0,
        });
      }
      lastTime = now;
    };

    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [executeAction, onTelemetry, videoRef]);

  const dialPercent = Math.round(((wristDeg + 180) / 360) * 100);

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden bg-slate-950">
      <canvas ref={canvasRef} className="h-full w-full" />

      {/* Live Motion Telemetry HUD (top-left) */}
      <div className="pointer-events-none absolute top-3 left-3 flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-slate-950/80 px-3 py-1.5 text-xs text-white backdrop-blur-xs">
          <Compass className="h-4 w-4 text-sky-400" />
          <span className="text-slate-300">Wrist Twist:</span>
          <span className="font-mono font-bold text-white tabular-nums w-11 text-right">
            {wristDeg > 0 ? `+${wristDeg}°` : `${wristDeg}°`}
          </span>
          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-white/15">
            <div
              className="h-full bg-gradient-to-r from-violet-400 to-sky-400"
              style={{ width: `${dialPercent}%` }}
            />
          </div>
        </div>

        <div
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold backdrop-blur-xs transition-colors ${
            lastSwipe
              ? 'border-emerald-400/60 bg-emerald-600/85 text-white'
              : 'border-white/15 bg-slate-950/80 text-slate-300'
          }`}
        >
          <Move className="h-3.5 w-3.5" />
          {lastSwipe ? `SWIPE ${lastSwipe.toUpperCase()}` : 'Swipe Ready'}
        </div>

        {/* Live 5-finger open/closed indicator */}
        <div className="hidden md:inline-flex items-center gap-1 rounded-xl border border-white/15 bg-slate-950/80 px-2.5 py-1.5 text-[10px] font-mono font-bold text-white backdrop-blur-xs">
          {['T', 'I', 'M', 'R', 'P'].map((lbl, idx) => (
            <span
              key={lbl}
              className={`rounded px-1.5 py-0.5 ${
                fingerStates[idx] ? 'bg-sky-500 text-white' : 'bg-white/10 text-slate-400'
              }`}
            >
              {lbl}
            </span>
          ))}
        </div>

        {/* Mobile toggle button for Saved Poses drawer */}
        <button
          type="button"
          onClick={() => setPosesOpenMobile((v) => !v)}
          className="pointer-events-auto inline-flex sm:hidden items-center gap-1 rounded-xl border border-white/20 bg-slate-950/85 px-2.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
        >
          <Sparkles className="h-3.5 w-3.5 text-violet-400" />
          Poses ({presets.length})
        </button>

        {!cameraActive && (
          <button
            type="button"
            onClick={onStartCamera}
            className="pointer-events-auto inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 cursor-pointer"
          >
            <Camera className="h-3.5 w-3.5" />
            Start Camera
          </button>
        )}
      </div>

      {/* Center countdown overlay */}
      {countdown !== null && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="rounded-3xl border border-white/25 bg-slate-950/80 px-10 py-6 text-center text-white shadow-2xl backdrop-blur-sm">
            <p className="text-xs font-semibold uppercase tracking-widest text-sky-300">
              {countdown === 0 ? 'Hold Steady — Recording!' : 'Get Your Hand Pose Ready'}
            </p>
            <p className="mt-1 font-mono text-6xl font-extrabold text-white">
              {countdown === 0 ? '●' : countdown}
            </p>
          </div>
        </div>
      )}

      {/* Action match toast */}
      {toast && (
        <div
          className="pointer-events-none absolute top-16 left-1/2 -translate-x-1/2 inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold text-white shadow-xl"
          style={{ backgroundColor: toast.color }}
        >
          <CheckCircle2 className="h-4 w-4" />
          {toast.text}
        </div>
      )}

      {/* Saved Poses Overlay Panel (right side on desktop, toggleable drawer on mobile) */}
      <div
        className={`absolute right-3 top-14 bottom-24 w-64 flex-col gap-2 overflow-y-auto rounded-2xl border border-white/15 bg-slate-950/85 p-3 text-white backdrop-blur-sm ${
          posesOpenMobile ? 'flex z-20' : 'hidden sm:flex'
        }`}
      >
        <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-violet-400" />
            Saved Poses ({presets.length})
          </span>
        </div>

        {presets.length === 0 ? (
          <p className="py-6 text-center text-[11px] text-slate-400">
            No poses saved yet. Name a pose below and click <span className="text-white font-semibold">Record Pose</span>.
          </p>
        ) : (
          presets.map((p) => {
            const pct = scores[p.id] ?? 0;
            const matched = pct >= 88;
            return (
              <div
                key={p.id}
                className={`rounded-xl border p-2.5 transition-colors ${
                  matched ? 'border-emerald-400 bg-emerald-500/20' : 'border-white/10 bg-white/5'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-white">{p.name}</p>
                    <p className="text-[10px] text-slate-300">{ACTION_LABELS[p.action]}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="font-mono text-[11px] font-bold tabular-nums" style={{ color: p.color }}>
                      {pct}%
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDeletePreset(p.id)}
                      className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-rose-400 cursor-pointer"
                      aria-label={`Delete ${p.name}`}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full transition-all duration-100"
                    style={{ width: `${pct}%`, backgroundColor: matched ? '#34d399' : p.color }}
                  />
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Bottom Trainer Controls */}
      <div className="absolute bottom-2.5 inset-x-2.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/15 bg-slate-950/90 px-3 py-2 text-xs text-white backdrop-blur-sm">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Pose name (e.g. Thumb Up)"
            className="w-44 rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-400 focus:border-sky-400 focus:outline-none"
          />

          <select
            value={newAction}
            onChange={(e) => setNewAction(e.target.value as CustomGestureAction)}
            aria-label="Action when pose matches"
            className="rounded-lg border border-white/15 bg-slate-900 px-2 py-1.5 text-xs text-white"
          >
            <option value="chime">Play Chime</option>
            <option value="snapshot">Save PNG</option>
            <option value="next-mode">Next Mode</option>
            <option value="speak">Speak Text</option>
            <option value="flash">Show Alert</option>
          </select>

          {newAction === 'speak' && (
            <input
              type="text"
              value={newSpeak}
              onChange={(e) => setNewSpeak(e.target.value)}
              placeholder="Text to speak"
              className="w-36 rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-400"
            />
          )}
        </div>

        <button
          type="button"
          onClick={startCapturePose}
          disabled={countdown !== null}
          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-violet-600 px-3.5 py-1.5 text-xs font-bold text-white hover:opacity-95 disabled:opacity-50 cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          {countdown !== null ? 'Recording...' : 'Record Pose (3s)'}
        </button>
      </div>
    </div>
  );
}
