import { Camera, Heart, Play, RotateCcw, Swords, Timer, Trophy, Volume2, VolumeX } from 'lucide-react';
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
import { OneEuroFilter2D } from './oneEuroFilter';

type SlashGameMode = 'classic' | 'blitz';
type OrbKind = 'cyan' | 'violet' | 'gold' | 'slow' | 'bomb';

interface GameOrb {
  id: number;
  kind: OrbKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  color: string;
  glow: string;
  points: number;
  sliced: boolean;
}

interface OrbHalf {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  color: string;
  angle: number;
  spin: number;
  alpha: number;
  side: -1 | 1;
}

interface SlashSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  size: number;
  alpha: number;
}

interface FloatingPopup {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  alpha: number;
}

interface BladePoint {
  x: number;
  y: number;
  t: number;
}

const HIGH_SCORE_KEY = 'kinetix_slash_highscore_v1';

function loadHighScore(): number {
  if (typeof window === 'undefined') return 0;
  try {
    return Number(window.localStorage.getItem(HIGH_SCORE_KEY) || '0') || 0;
  } catch {
    return 0;
  }
}

function saveHighScore(score: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HIGH_SCORE_KEY, String(score));
  } catch {
    // Ignore storage errors
  }
}

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

interface AirSlashCanvasProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  rawHandsRef: MutableRefObject<RawHandData[]>;
  settings: StudioSettings;
  mirrorCamera: boolean;
  cameraActive: boolean;
  onStartCamera: () => void;
  onTelemetry: (telemetry: StudioHandTelemetry) => void;
}

export function AirSlashCanvas({
  videoRef,
  rawHandsRef,
  settings,
  mirrorCamera,
  cameraActive,
  onStartCamera,
  onTelemetry,
}: AirSlashCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [gameMode, setGameMode] = useState<SlashGameMode>('classic');
  const [phase, setPhase] = useState<'ready' | 'playing' | 'over'>('ready');
  const [score, setScore] = useState(0);
  const [highScore, setHighScore] = useState(() => loadHighScore());
  const [lives, setLives] = useState(3);
  const [timeLeft, setTimeLeft] = useState(60);
  const [combo, setCombo] = useState(0);
  const [bestCombo, setBestCombo] = useState(() => {
    try {
      return Number(window.localStorage.getItem('kinetix_slash_bestcombo_v1') || '0') || 0;
    } catch {
      return 0;
    }
  });
  const [arBg, setArBg] = useState(true);
  const [sfxMuted, setSfxMuted] = useState(false);

  const phaseRef = useRef(phase);
  const gameModeRef = useRef(gameMode);
  const scoreRef = useRef(score);
  const highScoreRef = useRef(highScore);
  const livesRef = useRef(lives);
  const timeLeftRef = useRef(timeLeft);
  const arBgRef = useRef(arBg);
  const sfxMutedRef = useRef(sfxMuted);
  const mirrorRef = useRef(mirrorCamera);
  const settingsRef = useRef(settings);

  phaseRef.current = phase;
  gameModeRef.current = gameMode;
  scoreRef.current = score;
  highScoreRef.current = highScore;
  livesRef.current = lives;
  timeLeftRef.current = timeLeft;
  arBgRef.current = arBg;
  sfxMutedRef.current = sfxMuted;
  mirrorRef.current = mirrorCamera;
  settingsRef.current = settings;

  const orbsRef = useRef<GameOrb[]>([]);
  const halvesRef = useRef<OrbHalf[]>([]);
  const sparksRef = useRef<SlashSpark[]>([]);
  const popupsRef = useRef<FloatingPopup[]>([]);
  const nextIdRef = useRef(1);
  const spawnTimerRef = useRef(0);
  const slowMoUntilRef = useRef(0);
  const comboRef = useRef({ count: 0, lastSliceAt: 0 });
  const shakeRef = useRef(0);
  const flashRef = useRef<{ color: string; alpha: number }>({ color: '#ef4444', alpha: 0 });

  // Separate One-Euro smoothed blades for Left, Right, and Mouse
  const bladeTrailsRef = useRef<Record<string, BladePoint[]>>({
    Left: [],
    Right: [],
    Mouse: [],
  });
  const filtersRef = useRef<Record<string, OneEuroFilter2D>>({
    Left: new OneEuroFilter2D(2.0, 0.22),
    Right: new OneEuroFilter2D(2.0, 0.22),
  });
  const mouseDownRef = useRef(false);

  const startGame = useCallback((modeToPlay: SlashGameMode) => {
    setGameMode(modeToPlay);
    gameModeRef.current = modeToPlay;
    setScore(0);
    scoreRef.current = 0;
    setLives(3);
    livesRef.current = 3;
    setTimeLeft(60);
    timeLeftRef.current = 60;
    setCombo(0);
    comboRef.current = { count: 0, lastSliceAt: 0 };
    orbsRef.current = [];
    halvesRef.current = [];
    sparksRef.current = [];
    popupsRef.current = [];
    slowMoUntilRef.current = 0;
    spawnTimerRef.current = 0.2;
    setPhase('playing');
    phaseRef.current = 'playing';
  }, []);

  const endGame = useCallback(() => {
    setPhase('over');
    phaseRef.current = 'over';
    if (scoreRef.current > highScoreRef.current) {
      highScoreRef.current = scoreRef.current;
      setHighScore(scoreRef.current);
      saveHighScore(scoreRef.current);
    }
  }, []);

  const spawnOrbWave = useCallback((w: number, h: number) => {
    const count = Math.random() < 0.35 ? 2 : Math.random() < 0.14 ? 3 : 1;
    for (let i = 0; i < count; i++) {
      const roll = Math.random();
      let kind: OrbKind = 'cyan';
      let color = '#22d3ee';
      let glow = '#06b6d4';
      let points = 10;
      let r = Math.max(24, Math.min(34, w * 0.03));

      if (roll < 0.16) {
        kind = 'bomb';
        color = '#ef4444';
        glow = '#dc2626';
        points = 0;
        r = Math.max(22, Math.min(30, w * 0.028));
      } else if (roll < 0.26) {
        kind = 'gold';
        color = '#fbbf24';
        glow = '#f59e0b';
        points = 25;
        r = Math.max(20, Math.min(28, w * 0.025));
      } else if (roll < 0.34) {
        kind = 'slow';
        color = '#34d399';
        glow = '#10b981';
        points = 15;
      } else if (roll < 0.68) {
        kind = 'violet';
        color = '#a855f7';
        glow = '#9333ea';
        points = 10;
      }

      const startX = w * (0.16 + Math.random() * 0.68);
      const targetPeakX = w * (0.2 + Math.random() * 0.6);
      const vy = -(h * (0.98 + Math.random() * 0.28));
      const vx = (targetPeakX - startX) * 0.55;

      orbsRef.current.push({
        id: nextIdRef.current++,
        kind,
        x: startX,
        y: h + r + 10,
        vx,
        vy,
        r,
        color,
        glow,
        points,
        sliced: false,
      });
    }
  }, []);

  const handleMousePointer = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!mouseDownRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const trail = bladeTrailsRef.current.Mouse;
    trail.push({ x, y, t: performance.now() });
    if (trail.length > 16) trail.shift();
  }, []);

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let fpsFrames = 0;
    let fpsTimer = lastTime;
    let currentFps = 0;
    let lastTelemetryPush = 0;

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

      const rawDt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      const isSlow = now < slowMoUntilRef.current;
      const dt = isSlow ? rawDt * 0.45 : rawDt;

      fpsFrames++;
      if (now - fpsTimer >= 500) {
        currentFps = Math.round((fpsFrames * 1000) / (now - fpsTimer));
        fpsFrames = 0;
        fpsTimer = now;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      if (shakeRef.current > 0.5) {
        ctx.translate(
          (Math.random() - 0.5) * shakeRef.current,
          (Math.random() - 0.5) * shakeRef.current
        );
        shakeRef.current *= 0.85;
      }

      // 1. Background
      const video = videoRef.current;
      if (arBgRef.current && video && video.readyState >= 2 && video.videoWidth > 0) {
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
        ctx.fillStyle = isSlow ? 'rgba(6, 78, 59, 0.35)' : 'rgba(2, 6, 23, 0.42)';
        ctx.fillRect(0, 0, w, h);
      } else {
        const grad = ctx.createRadialGradient(w / 2, h / 2, 40, w / 2, h / 2, Math.max(w, h) * 0.7);
        grad.addColorStop(0, isSlow ? '#064e3b' : '#0f172a');
        grad.addColorStop(1, '#020617');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      }

      // 2. Update hand blades
      const hands = settingsRef.current.enableGestures ? rawHandsRef.current : [];
      const activeBladeSegments: Array<{ x1: number; y1: number; x2: number; y2: number; speed: number }> = [];

      for (const side of ['Left', 'Right'] as const) {
        const hand = hands.find((x) => x.label === side);
        const trail = bladeTrailsRef.current[side];
        if (hand && hand.landmarks[8]) {
          const lm = hand.landmarks[8];
          let rx = (mirrorRef.current ? 1 - lm.x : lm.x) * w;
          let ry = lm.y * h;
          if (arBgRef.current && video && video.readyState >= 2 && video.videoWidth > 0) {
            const vw = video.videoWidth;
            const vh = video.videoHeight;
            const scale = Math.max(w / vw, h / vh);
            const dw = vw * scale;
            const dh = vh * scale;
            const dx = (w - dw) / 2;
            const dy = (h - dh) / 2;
            const sxRaw = dx + lm.x * dw;
            rx = mirrorRef.current ? w - sxRaw : sxRaw;
            ry = dy + lm.y * dh;
          }
          const sm = filtersRef.current[side].filter(rx, ry, now);
          trail.push({ x: sm.x, y: sm.y, t: now });
        }
        while (trail.length > 0 && now - trail[0].t > 210) trail.shift();
        if (trail.length >= 2) {
          const a = trail[trail.length - 2];
          const b = trail[trail.length - 1];
          const speed = Math.hypot(b.x - a.x, b.y - a.y) / Math.max(0.01, (b.t - a.t) / 1000);
          activeBladeSegments.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, speed });
        }
      }

      const mouseTrail = bladeTrailsRef.current.Mouse;
      while (mouseTrail.length > 0 && now - mouseTrail[0].t > 210) mouseTrail.shift();
      if (mouseTrail.length >= 2) {
        const a = mouseTrail[mouseTrail.length - 2];
        const b = mouseTrail[mouseTrail.length - 1];
        const speed = Math.hypot(b.x - a.x, b.y - a.y) / Math.max(0.01, (b.t - a.t) / 1000);
        activeBladeSegments.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, speed });
      }

      // 3. Game Simulation
      if (phaseRef.current === 'playing') {
        if (gameModeRef.current === 'blitz') {
          const nextTime = Math.max(0, timeLeftRef.current - rawDt);
          if (Math.ceil(nextTime) !== Math.ceil(timeLeftRef.current)) {
            setTimeLeft(Math.ceil(nextTime));
          }
          timeLeftRef.current = nextTime;
          if (nextTime <= 0) {
            endGame();
          }
        }

        spawnTimerRef.current -= rawDt;
        if (spawnTimerRef.current <= 0) {
          spawnOrbWave(w, h);
          const difficultyBoost = Math.min(0.65, scoreRef.current / 900);
          spawnTimerRef.current = Math.max(0.62, 1.35 - difficultyBoost + Math.random() * 0.45);
        }

        const gravity = h * 0.92;
        for (let i = orbsRef.current.length - 1; i >= 0; i--) {
          const orb = orbsRef.current[i];
          orb.vy += gravity * dt;
          orb.x += orb.vx * dt;
          orb.y += orb.vy * dt;

          // Check slice collision with fast blades
          let wasSliced = false;
          for (const seg of activeBladeSegments) {
            if (seg.speed < 190) continue;
            if (distToSegment(orb.x, orb.y, seg.x1, seg.y1, seg.x2, seg.y2) <= orb.r + 14) {
              wasSliced = true;
              break;
            }
          }

          if (wasSliced) {
            orbsRef.current.splice(i, 1);
            if (orb.kind === 'bomb') {
              if (settingsRef.current.enableSound && !sfxMutedRef.current) airAudioSynth.playBomb();
              shakeRef.current = 18;
              flashRef.current = { color: '#ef4444', alpha: 0.42 };
              comboRef.current = { count: 0, lastSliceAt: 0 };
              setCombo(0);
              popupsRef.current.push({
                x: orb.x,
                y: orb.y,
                vy: -70,
                text: 'BOOM!',
                color: '#fca5a5',
                alpha: 1,
              });
              for (let s = 0; s < 22; s++) {
                const ang = Math.random() * Math.PI * 2;
                const spd = 120 + Math.random() * 260;
                sparksRef.current.push({
                  x: orb.x,
                  y: orb.y,
                  vx: Math.cos(ang) * spd,
                  vy: Math.sin(ang) * spd,
                  color: s % 2 === 0 ? '#ef4444' : '#f97316',
                  size: 4 + Math.random() * 5,
                  alpha: 1,
                });
              }
              if (gameModeRef.current === 'classic') {
                const nextLives = livesRef.current - 1;
                livesRef.current = nextLives;
                setLives(nextLives);
                if (nextLives <= 0) endGame();
              } else {
                const nextScore = Math.max(0, scoreRef.current - 20);
                scoreRef.current = nextScore;
                setScore(nextScore);
              }
              continue;
            }

            // Combo logic
            if (now - comboRef.current.lastSliceAt < 1100) {
              comboRef.current.count += 1;
            } else {
              comboRef.current.count = 1;
            }
            comboRef.current.lastSliceAt = now;
            const c = comboRef.current.count;
            setCombo(c);
            setBestCombo((prev) => {
              if (c > prev) {
                try {
                  window.localStorage.setItem('kinetix_slash_bestcombo_v1', String(c));
                } catch {
                  // ignore
                }
                return c;
              }
              return prev;
            });

            const mult = c >= 5 ? 3 : c >= 3 ? 2 : 1;
            const gained = orb.points * mult;
            const nextScore = scoreRef.current + gained;
            scoreRef.current = nextScore;
            setScore(nextScore);

            if (orb.kind === 'slow') {
              slowMoUntilRef.current = now + 4000;
              flashRef.current = { color: '#10b981', alpha: 0.25 };
              popupsRef.current.push({
                x: orb.x,
                y: orb.y - 24,
                vy: -60,
                text: 'SLOW MO!',
                color: '#6ee7b7',
                alpha: 1,
              });
            }

            if (settingsRef.current.enableSound && !sfxMutedRef.current) {
              airAudioSynth.playSlashSlice(c);
            }

            popupsRef.current.push({
              x: orb.x,
              y: orb.y,
              vy: -90,
              text: c >= 3 ? `+${gained} x${mult}!` : `+${gained}`,
              color: orb.color,
              alpha: 1,
            });

            // Split halves
            for (const side of [-1, 1] as const) {
              halvesRef.current.push({
                x: orb.x + side * 6,
                y: orb.y,
                vx: orb.vx + side * (110 + Math.random() * 60),
                vy: orb.vy - 60,
                r: orb.r,
                color: orb.color,
                angle: 0,
                spin: side * (3 + Math.random() * 3),
                alpha: 1,
                side,
              });
            }

            for (let s = 0; s < 14; s++) {
              const ang = Math.random() * Math.PI * 2;
              const spd = 90 + Math.random() * 220;
              sparksRef.current.push({
                x: orb.x,
                y: orb.y,
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd,
                color: orb.color,
                size: 3 + Math.random() * 4,
                alpha: 1,
              });
            }
            continue;
          }

          // Fell off screen bottom
          if (orb.y > h + orb.r + 40 && orb.vy > 0) {
            orbsRef.current.splice(i, 1);
            if (orb.kind !== 'bomb' && gameModeRef.current === 'classic') {
              const nextLives = livesRef.current - 1;
              livesRef.current = nextLives;
              setLives(nextLives);
              comboRef.current = { count: 0, lastSliceAt: 0 };
              setCombo(0);
              if (nextLives <= 0) endGame();
            }
          }
        }
      }

      // 4. Render Orbs
      for (const orb of orbsRef.current) {
        ctx.save();
        ctx.shadowColor = orb.glow;
        ctx.shadowBlur = 22;
        ctx.beginPath();
        ctx.arc(orb.x, orb.y, orb.r, 0, Math.PI * 2);
        const grad = ctx.createRadialGradient(
          orb.x - orb.r * 0.3,
          orb.y - orb.r * 0.3,
          orb.r * 0.15,
          orb.x,
          orb.y,
          orb.r
        );
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.35, orb.color);
        grad.addColorStop(1, orb.kind === 'bomb' ? '#7f1d1d' : '#0f172a');
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = orb.kind === 'bomb' ? '#fecaca' : 'rgba(255,255,255,0.85)';
        ctx.stroke();

        ctx.shadowBlur = 0;
        ctx.fillStyle = '#ffffff';
        ctx.font = `800 ${Math.round(orb.r * 0.58)}px ui-monospace, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          orb.kind === 'bomb' ? 'X' : orb.kind === 'gold' ? '★' : orb.kind === 'slow' ? '❄' : '',
          orb.x,
          orb.y + 1
        );
        ctx.restore();
      }

      // 5. Render Split Halves
      const halfGravity = h * 1.1;
      for (let i = halvesRef.current.length - 1; i >= 0; i--) {
        const hf = halvesRef.current[i];
        hf.vy += halfGravity * dt;
        hf.x += hf.vx * dt;
        hf.y += hf.vy * dt;
        hf.angle += hf.spin * dt;
        hf.alpha -= rawDt * 1.3;
        if (hf.alpha <= 0) {
          halvesRef.current.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = hf.alpha;
        ctx.translate(hf.x, hf.y);
        ctx.rotate(hf.angle);
        ctx.beginPath();
        ctx.arc(
          0,
          0,
          hf.r,
          hf.side === -1 ? Math.PI * 0.5 : -Math.PI * 0.5,
          hf.side === -1 ? Math.PI * 1.5 : Math.PI * 0.5
        );
        ctx.closePath();
        ctx.fillStyle = hf.color;
        ctx.fill();
        ctx.restore();
      }

      // 6. Sparks
      for (let i = sparksRef.current.length - 1; i >= 0; i--) {
        const sp = sparksRef.current[i];
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.vy += 280 * dt;
        sp.alpha -= rawDt * 1.9;
        if (sp.alpha <= 0) {
          sparksRef.current.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = sp.alpha;
        ctx.fillStyle = sp.color;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 7. Blade Trails
      const bladeColors: Record<string, string> = {
        Left: '#a78bfa',
        Right: '#38bdf8',
        Mouse: '#facc15',
      };
      for (const [key, trail] of Object.entries(bladeTrailsRef.current)) {
        if (trail.length < 2) continue;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const col = bladeColors[key] || '#38bdf8';
        for (let i = 1; i < trail.length; i++) {
          const p0 = trail[i - 1];
          const p1 = trail[i];
          const ratio = i / trail.length;
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.strokeStyle = col;
          ctx.globalAlpha = ratio * 0.9;
          ctx.lineWidth = ratio * 14;
          ctx.shadowColor = col;
          ctx.shadowBlur = 16;
          ctx.stroke();

          ctx.strokeStyle = '#ffffff';
          ctx.globalAlpha = ratio;
          ctx.lineWidth = ratio * 5;
          ctx.stroke();
        }
        ctx.restore();
      }

      // 8. Floating Popups
      for (let i = popupsRef.current.length - 1; i >= 0; i--) {
        const pp = popupsRef.current[i];
        pp.y += pp.vy * rawDt;
        pp.alpha -= rawDt * 1.15;
        if (pp.alpha <= 0) {
          popupsRef.current.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = pp.alpha;
        ctx.fillStyle = pp.color;
        ctx.font = '800 22px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.shadowColor = pp.color;
        ctx.shadowBlur = 12;
        ctx.fillText(pp.text, pp.x, pp.y);
        ctx.restore();
      }

      if (flashRef.current.alpha > 0.01) {
        ctx.save();
        ctx.fillStyle = flashRef.current.color;
        ctx.globalAlpha = flashRef.current.alpha;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
        flashRef.current.alpha *= 0.86;
      }

      ctx.restore();

      if (now - lastTelemetryPush > 150) {
        lastTelemetryPush = now;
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
            gesture: left ? 'point' : 'idle',
          },
          right: {
            detected: Boolean(right),
            label: 'Right',
            fingerCount: right?.fingerCount ?? 0,
            pinchDistance: right?.pinchRatio ?? 0,
            palmX: right?.palmCenter.x ?? 0.5,
            palmY: right?.palmCenter.y ?? 0.5,
            gesture: right ? 'point' : 'idle',
          },
          gesture: hands.length > 0 ? 'point' : 'idle',
          twoHandDistance: null,
          fps: currentFps,
          activeParticles: sparksRef.current.length + orbsRef.current.length,
          paused: phaseRef.current !== 'playing',
          strokeCount: 0,
        });
      }
    };

    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [endGame, onTelemetry, spawnOrbWave, videoRef]);

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden bg-slate-950 select-none">
      <canvas
        ref={canvasRef}
        onPointerDown={(e) => {
          mouseDownRef.current = true;
          handleMousePointer(e);
        }}
        onPointerMove={handleMousePointer}
        onPointerUp={() => {
          mouseDownRef.current = false;
        }}
        onPointerLeave={() => {
          mouseDownRef.current = false;
        }}
        className="h-full w-full touch-none cursor-crosshair"
      />

      {/* HUD Top Bar */}
      <div className="pointer-events-none absolute top-3 inset-x-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-slate-950/80 px-3 py-1.5 text-white backdrop-blur-xs">
            <Swords className="h-4 w-4 text-cyan-400" />
            <span className="font-mono text-base font-extrabold tabular-nums">{score}</span>
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/30 bg-slate-950/80 px-3 py-1.5 text-xs font-semibold text-amber-300 backdrop-blur-xs">
            <Trophy className="h-3.5 w-3.5" />
            <span className="font-mono tabular-nums">{highScore}</span>
            {bestCombo >= 3 && (
              <span className="ml-1 text-[10px] text-fuchsia-300">· Best {bestCombo}x</span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setSfxMuted((m) => !m)}
            className="pointer-events-auto rounded-xl border border-white/15 bg-slate-950/80 p-1.5 text-white hover:bg-white/15 cursor-pointer"
            title={sfxMuted ? 'Unmute game SFX' : 'Mute game SFX'}
            aria-label="Toggle game sound"
          >
            {sfxMuted ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4 text-emerald-400" />}
          </button>

          {combo >= 2 && (
            <div className="rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 px-3 py-1 text-xs font-extrabold text-white shadow-lg">
              {combo} HIT COMBO!
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 pointer-events-auto">
          {phase === 'playing' &&
            (gameMode === 'classic' ? (
              <div className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-slate-950/80 px-3 py-1.5">
                {[0, 1, 2].map((idx) => (
                  <Heart
                    key={idx}
                    className={`h-4 w-4 ${
                      idx < lives ? 'fill-rose-500 text-rose-500' : 'text-slate-600'
                    }`}
                  />
                ))}
              </div>
            ) : (
              <div className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-slate-950/80 px-3 py-1.5 font-mono text-sm font-bold text-emerald-300 tabular-nums">
                <Timer className="h-4 w-4" />
                {timeLeft}s
              </div>
            ))}

          <button
            type="button"
            onClick={() => setArBg((v) => !v)}
            className={`rounded-xl px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
              arBg ? 'bg-cyan-600 text-white' : 'bg-white/15 text-white'
            }`}
          >
            {arBg ? 'Live AR' : 'Dark'}
          </button>

          {phase === 'playing' && (
            <button
              type="button"
              onClick={() => startGame(gameMode)}
              className="rounded-xl bg-white/15 p-1.5 text-white hover:bg-white/25 cursor-pointer"
              title="Restart game"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Start / Game Over Overlay */}
      {phase !== 'playing' && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-slate-900/95 p-6 text-center text-white shadow-2xl">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-500 to-violet-600">
              <Swords className="h-6 w-6 text-white" />
            </div>
            <h2 className="mt-3 font-display text-2xl font-bold tracking-tight">
              {phase === 'over' ? 'Game Over!' : 'Hand Slash Arena'}
            </h2>
            {phase === 'over' ? (
              <div className="mt-2 space-y-1">
                <p className="font-mono text-3xl font-extrabold text-cyan-400">{score}</p>
                <p className="text-xs text-slate-300">
                  Best Score: <span className="font-mono font-bold text-amber-300">{highScore}</span>
                </p>
              </div>
            ) : (
              <p className="mt-1.5 text-xs sm:text-sm text-slate-300">
                Swipe your index finger fast across glowing orbs (or drag with mouse). Avoid red <span className="font-semibold text-rose-400">X</span> bombs!
              </p>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => startGame('classic')}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-sky-600 px-4 py-2.5 text-xs sm:text-sm font-bold text-white hover:opacity-95 cursor-pointer"
              >
                <Play className="h-4 w-4 fill-current" />
                Classic (3 Lives)
              </button>
              <button
                type="button"
                onClick={() => startGame('blitz')}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 px-4 py-2.5 text-xs sm:text-sm font-bold text-white hover:opacity-95 cursor-pointer"
              >
                <Timer className="h-4 w-4" />
                60s Blitz
              </button>
            </div>

            {!cameraActive && (
              <button
                type="button"
                onClick={onStartCamera}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/20 cursor-pointer"
              >
                <Camera className="h-3.5 w-3.5" />
                Enable Camera for Hand Blades
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
