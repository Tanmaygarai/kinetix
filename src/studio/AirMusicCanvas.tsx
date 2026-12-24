import {
  Camera,
  Music,
  Play,
  Square,
  Volume2,
  VolumeX,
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
import { airAudioSynth, type DrumId, type PianoVoice } from './airAudioSynth';
import {
  ColorStickTracker,
  DEFAULT_STICK_PROFILES,
  MotionTipTracker,
  loadStickProfiles,
  saveStickProfiles,
  type HandAnchorInfo,
  type HandExcludeZone,
  type StickProfile,
} from './colorStickTracker';
import { OneEuroFilter2D } from './oneEuroFilter';

type MusicInstrument = 'piano' | 'drums';
type MusicBgMode = 'ar' | 'dark' | 'light';

interface PianoKeyDef {
  id: string;
  label: string;
  midiOffset: number;
  isBlack: boolean;
  whiteIndex: number; // position index among white keys
}

interface DrumPadDef {
  id: DrumId;
  label: string;
  sub: string;
  color: string;
}

interface FloatingNote {
  x: number;
  y: number;
  vy: number;
  label: string;
  color: string;
  alpha: number;
  size: number;
}

interface HitRipple {
  x: number;
  y: number;
  r: number;
  maxR: number;
  color: string;
  alpha: number;
}

const WHITE_LABELS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const WHITE_OFFSETS = [0, 2, 4, 5, 7, 9, 11];
const BLACK_AFTER_WHITE: Record<number, { label: string; offset: number }> = {
  0: { label: 'C#', offset: 1 },
  1: { label: 'D#', offset: 3 },
  3: { label: 'F#', offset: 6 },
  4: { label: 'G#', offset: 8 },
  5: { label: 'A#', offset: 10 },
};

const PIANO_KEYS: PianoKeyDef[] = (() => {
  const keys: PianoKeyDef[] = [];
  for (let oct = 0; oct < 2; oct++) {
    for (let i = 0; i < 7; i++) {
      const whiteIdx = oct * 7 + i;
      keys.push({
        id: `w-${oct}-${i}`,
        label: WHITE_LABELS[i],
        midiOffset: oct * 12 + WHITE_OFFSETS[i],
        isBlack: false,
        whiteIndex: whiteIdx,
      });
      const b = BLACK_AFTER_WHITE[i];
      if (b) {
        keys.push({
          id: `b-${oct}-${i}`,
          label: b.label,
          midiOffset: oct * 12 + b.offset,
          isBlack: true,
          whiteIndex: whiteIdx,
        });
      }
    }
  }
  return keys;
})();

const DRUM_PADS: DrumPadDef[] = [
  { id: 'kick', label: 'KICK', sub: 'Deep Boom', color: '#0ea5e9' },
  { id: 'snare', label: 'SNARE', sub: 'Crisp Hit', color: '#f43f5e' },
  { id: 'hihat', label: 'HI-HAT', sub: 'Closed Hat', color: '#f59e0b' },
  { id: 'clap', label: 'CLAP', sub: 'Hand Clap', color: '#a855f7' },
  { id: 'tom', label: 'TOM', sub: 'Floor Tom', color: '#10b981' },
  { id: 'rim', label: 'RIM', sub: 'Rim Shot', color: '#06b6d4' },
  { id: 'crash', label: 'CRASH', sub: 'Cymbal', color: '#eab308' },
  { id: 'bass', label: 'BASS', sub: 'Sub Drop', color: '#ec4899' },
];

const FINGERTIP_INDICES = [4, 8, 12, 16, 20];
const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

interface AirMusicCanvasProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  rawHandsRef: MutableRefObject<RawHandData[]>;
  settings: StudioSettings;
  mirrorCamera: boolean;
  cameraActive: boolean;
  onStartCamera: () => void;
  onTelemetry: (telemetry: StudioHandTelemetry) => void;
}

export function AirMusicCanvas({
  videoRef,
  rawHandsRef,
  settings,
  mirrorCamera,
  cameraActive,
  onStartCamera,
  onTelemetry,
}: AirMusicCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const controlsBarRef = useRef<HTMLDivElement | null>(null);

  const [instrument, setInstrument] = useState<MusicInstrument>('piano');
  const [voice, setVoice] = useState<PianoVoice>('piano');
  const [octave, setOctave] = useState<number>(4);
  const [bgMode, setBgMode] = useState<MusicBgMode>('ar');
  const [showSkeleton, setShowSkeleton] = useState(true);
  const [muted, setMuted] = useState(false);
  const [metronomeOn, setMetronomeOn] = useState(false);
  const [bpm, setBpm] = useState(110);
  const [groove, setGroove] = useState<'off' | 'lofi' | 'hiphop' | 'house'>('off');
  const [fingerMode, setFingerMode] = useState<'index' | 'all' | 'sticks'>('index');
  const [stickEngine, setStickEngine] = useState<'motion' | 'color'>('motion');
  const [triggerMode, setTriggerMode] = useState<'tap' | 'hover'>('tap');
  const [stickProfiles, setStickProfiles] = useState<[StickProfile, StickProfile]>(() =>
    loadStickProfiles()
  );
  const [pickingStick, setPickingStick] = useState<'S1' | 'S2' | null>(null);
  const [stickTolScale, setStickTolScale] = useState<number>(1.0);
  const [ignoreHands, setIgnoreHands] = useState<boolean>(true);
  const [showStickMask, setShowStickMask] = useState<boolean>(false);
  const [stickLock, setStickLock] = useState<{ S1: boolean; S2: boolean }>({ S1: false, S2: false });
  const [lastPlayed, setLastPlayed] = useState<string>('Aim 1 finger & Pinch or Tap down to play');
  const recentNotesRef = useRef<Array<{ label: string; t: number }>>([]);

  const instrumentRef = useRef(instrument);
  const voiceRef = useRef(voice);
  const octaveRef = useRef(octave);
  const bgModeRef = useRef(bgMode);
  const showSkeletonRef = useRef(showSkeleton);
  const mutedRef = useRef(muted);
  const fingerModeRef = useRef(fingerMode);
  const stickEngineRef = useRef(stickEngine);
  const triggerModeRef = useRef(triggerMode);
  const stickProfilesRef = useRef(stickProfiles);
  const stickTolRef = useRef(stickTolScale);
  const ignoreHandsRef = useRef(ignoreHands);
  const showStickMaskRef = useRef(showStickMask);
  const pickingStickRef = useRef(pickingStick);
  const mirrorRef = useRef(mirrorCamera);
  const settingsRef = useRef(settings);

  instrumentRef.current = instrument;
  voiceRef.current = voice;
  octaveRef.current = octave;
  bgModeRef.current = bgMode;
  showSkeletonRef.current = showSkeleton;
  mutedRef.current = muted;
  fingerModeRef.current = fingerMode;
  stickEngineRef.current = stickEngine;
  triggerModeRef.current = triggerMode;
  stickProfilesRef.current = stickProfiles;
  stickTolRef.current = stickTolScale;
  ignoreHandsRef.current = ignoreHands;
  showStickMaskRef.current = showStickMask;
  pickingStickRef.current = pickingStick;
  mirrorRef.current = mirrorCamera;
  settingsRef.current = settings;

  const activeHitsRef = useRef<Map<string, number>>(new Map());
  const fingerPrevTargetRef = useRef<Map<string, string | null>>(new Map());
  const fingerPrevYRef = useRef<Map<string, { y: number; t: number }>>(new Map());
  const fingerCooldownRef = useRef<Map<string, number>>(new Map());
  const handCooldownRef = useRef<Map<string, number>>(new Map());
  const handPrevPinchRef = useRef<Map<string, boolean>>(new Map());
  const keyCooldownRef = useRef<Map<string, number>>(new Map());
  const fingerFiltersRef = useRef<Map<string, OneEuroFilter2D>>(new Map());
  const stickTrackerRef = useRef<ColorStickTracker | null>(null);
  const motionTrackerRef = useRef<MotionTipTracker | null>(null);
  const loupeRef = useRef<{ x: number; y: number; hex: string } | null>(null);
  const stickTrailsRef = useRef<Record<'S1' | 'S2', Array<{ x: number; y: number; t: number }>>>({
    S1: [],
    S2: [],
  });
  const particlesRef = useRef<FloatingNote[]>([]);
  const ripplesRef = useRef<HitRipple[]>([]);
  const beatFlashRef = useRef<number>(0);

  // Optional BPM metronome & 8-step Groove Loop Sequencer
  useEffect(() => {
    if (!metronomeOn && groove === 'off') return;
    let step = 0;
    const stepMs = Math.max(115, Math.round((60 / bpm / 2) * 1000)); // 8th-note grid

    const PATTERNS: Record<'lofi' | 'hiphop' | 'house', Array<DrumId[]>> = {
      lofi: [['kick', 'hihat'], [], ['hihat'], ['snare'], ['hihat'], ['kick'], ['hihat'], ['snare']],
      hiphop: [['kick', 'hihat'], ['hihat'], ['snare', 'hihat'], ['hihat'], ['kick', 'hihat'], ['kick', 'hihat'], ['snare', 'clap'], ['hihat']],
      house: [['kick'], ['hihat'], ['kick', 'clap'], ['hihat'], ['kick'], ['hihat'], ['kick', 'clap'], ['crash']],
    };

    const tick = () => {
      const idx = step % 8;
      if (groove !== 'off') {
        const hits = PATTERNS[groove][idx];
        if (!mutedRef.current) {
          for (const d of hits) airAudioSynth.playDrum(d);
        }
        if (idx % 2 === 0) beatFlashRef.current = idx === 0 ? 1 : 0.45;
      } else if (metronomeOn && idx % 2 === 0) {
        if (!mutedRef.current) {
          airAudioSynth.playMetronomeTick(idx === 0);
        }
        beatFlashRef.current = idx === 0 ? 1 : 0.55;
      }
      step++;
    };
    tick();
    const id = window.setInterval(tick, stepMs);
    return () => window.clearInterval(id);
  }, [bpm, groove, metronomeOn]);

  const getBottomReserve = useCallback((h: number) => {
    const barH = controlsBarRef.current?.offsetHeight ?? 0;
    if (barH > 0) return barH + 18;
    return Math.max(76, Math.min(110, h * 0.14));
  }, []);

  const computePianoRects = useCallback(
    (w: number, h: number) => {
      const isCompact = w < 540;
      const whiteCount = isCompact ? 7 : 14;
      const padX = Math.max(10, Math.min(40, w * 0.03));
      const boardW = w - padX * 2;
      const bottomReserve = getBottomReserve(h);
      const maxAvailH = Math.max(120, h - bottomReserve - 84);
      const boardH = Math.min(maxAvailH, Math.max(165, h * 0.36), 290);
      const topY = h - boardH - bottomReserve;
      const whiteW = boardW / whiteCount;
      const blackW = whiteW * 0.6;
      const blackH = boardH * 0.58;

      const visibleKeys = PIANO_KEYS.filter((k) => k.whiteIndex < whiteCount);
      return {
        padX,
        topY,
        boardW,
        boardH,
        keys: visibleKeys.map((k) => {
          if (!k.isBlack) {
            return {
              ...k,
              x: padX + k.whiteIndex * whiteW,
              y: topY,
              w: whiteW - 2,
              h: boardH,
            };
          }
          return {
            ...k,
            x: padX + (k.whiteIndex + 1) * whiteW - blackW / 2 - 1,
            y: topY,
            w: blackW,
            h: blackH,
          };
        }),
      };
    },
    [getBottomReserve]
  );

  const computeDrumRects = useCallback(
    (w: number, h: number) => {
      const padX = Math.max(12, Math.min(60, w * 0.045));
      const areaW = w - padX * 2;
      const bottomReserve = getBottomReserve(h);
      const maxAvailH = Math.max(170, h - bottomReserve - 88);
      const isCompact = w < 540;
      const cols = isCompact ? 2 : 4;
      const rows = isCompact ? 4 : 2;
      const desiredH = isCompact ? Math.min(maxAvailH, h * 0.56) : Math.min(maxAvailH, Math.max(220, h * 0.52), 400);
      const areaH = Math.max(160, desiredH);
      const topY = h - areaH - bottomReserve;
      const gap = Math.max(8, Math.min(18, areaW * 0.02));
      const cellW = (areaW - gap * (cols - 1)) / cols;
      const cellH = (areaH - gap * (rows - 1)) / rows;

      return DRUM_PADS.map((pad, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        return {
          ...pad,
          x: padX + col * (cellW + gap),
          y: topY + row * (cellH + gap),
          w: cellW,
          h: cellH,
        };
      });
    },
    [getBottomReserve]
  );

  const triggerHit = useCallback(
    (id: string, x: number, y: number, w: number, h: number, velocity = 0.8) => {
      const now = performance.now();
      activeHitsRef.current.set(id, now);
      ripplesRef.current.push({
        x,
        y,
        r: 8,
        maxR: Math.max(65, Math.min(130, w * 0.1)),
        color: '#38bdf8',
        alpha: 0.9,
      });

      if (instrumentRef.current === 'piano') {
        const key = PIANO_KEYS.find((k) => k.id === id);
        if (!key) return;
        const baseMidi = (octaveRef.current + 1) * 12;
        const midi = baseMidi + key.midiOffset;
        const noteOctave = Math.floor(midi / 12) - 1;
        const label = `${key.label}${noteOctave}`;
        if (!mutedRef.current) {
          airAudioSynth.playNote(midi, voiceRef.current, velocity);
        }
        recentNotesRef.current.push({ label: key.label, t: now });
        recentNotesRef.current = recentNotesRef.current.filter((n) => now - n.t < 420);
        const uniqueChord = Array.from(new Set(recentNotesRef.current.map((n) => n.label)));
        setLastPlayed(
          uniqueChord.length >= 2 ? `Chord: ${uniqueChord.join(' · ')}` : `Note: ${label}`
        );
        particlesRef.current.push({
          x,
          y: Math.min(y, h - 180),
          vy: -1.8 - Math.random() * 1.4,
          label,
          color: key.isBlack ? '#a78bfa' : '#38bdf8',
          alpha: 1,
          size: 16,
        });
      } else {
        const pad = DRUM_PADS.find((d) => d.id === id);
        if (!pad) return;
        if (!mutedRef.current) {
          airAudioSynth.playDrum(pad.id);
        }
        setLastPlayed(`Beat: ${pad.label}`);
        particlesRef.current.push({
          x,
          y,
          vy: -2.2 - Math.random() * 1.1,
          label: pad.label,
          color: pad.color,
          alpha: 1,
          size: 18,
        });
      }
    },
    []
  );

  const hitTestPoint = useCallback(
    (px: number, py: number, w: number, h: number): string | null => {
      if (instrumentRef.current === 'piano') {
        const { keys } = computePianoRects(w, h);
        // Check black keys first since they sit above white keys
        for (const k of keys) {
          if (k.isBlack && px >= k.x && px <= k.x + k.w && py >= k.y && py <= k.y + k.h) {
            return k.id;
          }
        }
        for (const k of keys) {
          if (!k.isBlack && px >= k.x && px <= k.x + k.w && py >= k.y && py <= k.y + k.h) {
            return k.id;
          }
        }
        return null;
      }
      const pads = computeDrumRects(w, h);
      for (const p of pads) {
        if (px >= p.x && px <= p.x + p.w && py >= p.y && py <= p.y + p.h) {
          return p.id;
        }
      }
      return null;
    },
    [computeDrumRects, computePianoRects]
  );

  // Mouse / touch pointer fallback + 1-click stick tip color calibration
  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;

      if (pickingStick && videoRef.current) {
        if (!stickTrackerRef.current) {
          stickTrackerRef.current = new ColorStickTracker();
        }
        const sampled = stickTrackerRef.current.sampleColorAt(
          videoRef.current,
          px / Math.max(1, rect.width),
          py / Math.max(1, rect.height),
          rect.width,
          rect.height,
          mirrorRef.current
        );
        if (sampled) {
          const idx = pickingStick === 'S1' ? 0 : 1;
          const minSat =
            sampled.hsv.s < 0.22
              ? 0
              : Math.max(0.14, Math.min(0.42, sampled.hsv.s * 0.45));
          const minVal = Math.max(0.14, Math.min(0.38, sampled.hsv.v * 0.42));
          setStickProfiles((prev) => {
            const next: [StickProfile, StickProfile] = [prev[0], prev[1]];
            next[idx] = {
              ...prev[idx],
              hex: sampled.hex,
              hsv: sampled.hsv,
              hueTol: 30,
              minSat,
              minVal,
              calibrated: true,
            };
            saveStickProfiles(next);
            return next;
          });
          fingerFiltersRef.current.get(pickingStick)?.reset();
          stickTrailsRef.current[pickingStick] = [];
          setLastPlayed(`${pickingStick} locked (${sampled.hex.toUpperCase()}) — swing tip down to play`);
        } else {
          setLastPlayed('Camera not ready yet — click Start Camera first');
        }
        loupeRef.current = null;
        setPickingStick(null);
        return;
      }

      const hit = hitTestPoint(px, py, rect.width, rect.height);
      if (hit) {
        triggerHit(hit, px, py, rect.width, rect.height, 0.85);
      }
    },
    [hitTestPoint, pickingStick, triggerHit, videoRef]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!pickingStick || !videoRef.current) {
        loupeRef.current = null;
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      if (!stickTrackerRef.current) {
        stickTrackerRef.current = new ColorStickTracker();
      }
      const sampled = stickTrackerRef.current.sampleColorAt(
        videoRef.current,
        px / Math.max(1, rect.width),
        py / Math.max(1, rect.height),
        rect.width,
        rect.height,
        mirrorRef.current
      );
      if (sampled) {
        loupeRef.current = { x: px, y: py, hex: sampled.hex };
      }
    },
    [pickingStick, videoRef]
  );

  // Keyboard playback shortcuts (A-L white keys, W/E/T/Y/U sharps, 1-8 drums)
  useEffect(() => {
    const keyMap: Record<string, string> = {
      a: 'w-0-0', w: 'b-0-0', s: 'w-0-1', e: 'b-0-1', d: 'w-0-2',
      f: 'w-0-3', t: 'b-0-3', g: 'w-0-4', y: 'b-0-4', h: 'w-0-5',
      u: 'b-0-5', j: 'w-0-6', k: 'w-1-0', o: 'b-1-0', l: 'w-1-1',
      p: 'b-1-1', ';': 'w-1-2', "'": 'w-1-3',
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      const k = e.key.toLowerCase();
      const c = canvasRef.current;
      const w = c?.clientWidth || 800;
      const h = c?.clientHeight || 500;
      if (k >= '1' && k <= '8' && instrumentRef.current === 'drums') {
        const pad = DRUM_PADS[Number(k) - 1];
        if (pad) triggerHit(pad.id, w * 0.5, h * 0.55, w, h, 0.9);
        return;
      }
      const keyId = keyMap[k];
      if (keyId && instrumentRef.current === 'piano') {
        triggerHit(keyId, w * 0.5, h * 0.65, w, h, 0.85);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [triggerHit]);

  // Main render & 10-finger tracking loop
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

      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      fpsFrames++;
      if (now - fpsTimer >= 500) {
        currentFps = Math.round((fpsFrames * 1000) / (now - fpsTimer));
        fpsFrames = 0;
        fpsTimer = now;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // 1. Background
      const bg = bgModeRef.current;
      const video = videoRef.current;
      if (bg === 'ar' && video && video.readyState >= 2 && video.videoWidth > 0) {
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

        // Subtle dark scrim so glowing keys/pads pop cleanly
        ctx.fillStyle = 'rgba(2, 6, 23, 0.36)';
        ctx.fillRect(0, 0, w, h);
      } else if (bg === 'light') {
        const grad = ctx.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, '#f8fafc');
        grad.addColorStop(1, '#e0f2fe');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      } else {
        const grad = ctx.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, '#020617');
        grad.addColorStop(1, '#0f172a');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      }

      // Metronome edge pulse
      if (beatFlashRef.current > 0.02) {
        ctx.strokeStyle = `rgba(56, 189, 248, ${beatFlashRef.current * 0.5})`;
        ctx.lineWidth = 6;
        ctx.strokeRect(3, 3, w - 6, h - 6);
        beatFlashRef.current = Math.max(0, beatFlashRef.current - dt * 3.5);
      }

      // 2. Draw Instrument Surface (fade down while calibrating stick color so camera is crystal clear)
      ctx.save();
      if (pickingStickRef.current) {
        ctx.globalAlpha = 0.2;
      }
      if (instrumentRef.current === 'piano') {
        const { keys } = computePianoRects(w, h);
        // White keys
        for (const k of keys) {
          if (k.isBlack) continue;
          const hitTime = activeHitsRef.current.get(k.id) ?? 0;
          const activeAmt = Math.max(0, 1 - (now - hitTime) / 360);
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(k.x, k.y, k.w, k.h, [4, 4, 12, 12]);
          if (activeAmt > 0.02) {
            ctx.fillStyle = `rgba(56, 189, 248, ${0.42 + activeAmt * 0.5})`;
            ctx.shadowColor = '#38bdf8';
            ctx.shadowBlur = 18 * activeAmt;
          } else {
            ctx.fillStyle =
              bg === 'light'
                ? 'rgba(255, 255, 255, 0.94)'
                : 'rgba(248, 250, 252, 0.78)';
          }
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = activeAmt > 0.02 ? '#e0f2fe' : 'rgba(15, 23, 42, 0.25)';
          ctx.stroke();

          ctx.fillStyle = activeAmt > 0.2 ? '#0f172a' : '#334155';
          ctx.font = '700 12px ui-sans-serif, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(k.label, k.x + k.w / 2, k.y + k.h - 14);
          ctx.restore();
        }
        // Black keys on top
        for (const k of keys) {
          if (!k.isBlack) continue;
          const hitTime = activeHitsRef.current.get(k.id) ?? 0;
          const activeAmt = Math.max(0, 1 - (now - hitTime) / 360);
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(k.x, k.y, k.w, k.h, [2, 2, 8, 8]);
          if (activeAmt > 0.02) {
            ctx.fillStyle = `rgba(139, 92, 246, ${0.65 + activeAmt * 0.35})`;
            ctx.shadowColor = '#a855f7';
            ctx.shadowBlur = 18 * activeAmt;
          } else {
            ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
          }
          ctx.fill();
          ctx.lineWidth = 1.2;
          ctx.strokeStyle = activeAmt > 0.02 ? '#f5d0fe' : 'rgba(148, 163, 184, 0.35)';
          ctx.stroke();

          ctx.fillStyle = '#e2e8f0';
          ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(k.label, k.x + k.w / 2, k.y + k.h - 10);
          ctx.restore();
        }
      } else {
        const pads = computeDrumRects(w, h);
        for (const p of pads) {
          const hitTime = activeHitsRef.current.get(p.id) ?? 0;
          const activeAmt = Math.max(0, 1 - (now - hitTime) / 320);
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(p.x, p.y, p.w, p.h, 16);
          ctx.fillStyle =
            activeAmt > 0.02
              ? p.color
              : bg === 'light'
              ? 'rgba(255, 255, 255, 0.85)'
              : 'rgba(15, 23, 42, 0.62)';
          if (activeAmt > 0.02) {
            ctx.shadowColor = p.color;
            ctx.shadowBlur = 26 * activeAmt;
          }
          ctx.fill();
          ctx.lineWidth = activeAmt > 0.02 ? 3 : 2;
          ctx.strokeStyle = activeAmt > 0.02 ? '#ffffff' : p.color;
          ctx.stroke();

          ctx.fillStyle = activeAmt > 0.25 || bg !== 'light' ? '#ffffff' : '#0f172a';
          ctx.font = `800 ${Math.max(14, Math.min(22, p.w * 0.14))}px ui-sans-serif, system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(p.label, p.x + p.w / 2, p.y + p.h / 2 - 8);
          ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
          ctx.fillStyle = activeAmt > 0.25 ? 'rgba(255,255,255,0.9)' : 'rgba(148,163,184,0.95)';
          ctx.fillText(p.sub, p.x + p.w / 2, p.y + p.h / 2 + 14);
          ctx.restore();
        }
      }
      ctx.restore();

      // 3. Process Stick Tip Mode (2 physical drumsticks / colored pens) OR Hand Fingers
      const hands = settingsRef.current.enableGestures ? rawHandsRef.current : [];
      const seenFingerKeys = new Set<string>();

      if (fingerModeRef.current === 'sticks' && video && video.readyState >= 2) {
        if (!stickTrackerRef.current) {
          stickTrackerRef.current = new ColorStickTracker();
        }
        if (!motionTrackerRef.current) {
          motionTrackerRef.current = new MotionTipTracker();
        }

        const excludeHands: HandExcludeZone[] = [];
        const handAnchors: HandAnchorInfo[] = [];

        if (ignoreHandsRef.current) {
          for (const hand of hands) {
            const wrist = hand.landmarks[0];
            const midMcp = hand.landmarks[9];
            if (!wrist || !midMcp) continue;
            const span = Math.hypot(midMcp.x - wrist.x, midMcp.y - wrist.y);
            const palmR = Math.max(0.035, Math.min(0.075, span * 0.48));
            excludeHands.push({
              cx: hand.palmCenter.x,
              cy: hand.palmCenter.y,
              r: palmR,
            });
            // For Motion mode, suppress the whole hand body (palm + knuckles) so ONLY the stick tip extending outward lights up
            const circles: HandExcludeZone[] = [
              { cx: wrist.x, cy: wrist.y, r: palmR * 0.9 },
              { cx: hand.palmCenter.x, cy: hand.palmCenter.y, r: palmR * 1.15 },
            ];
            for (const lmIdx of [4, 8, 12, 16, 20]) {
              const lm = hand.landmarks[lmIdx];
              if (lm) circles.push({ cx: lm.x, cy: lm.y, r: palmR * 0.55 });
            }
            handAnchors.push({
              label: hand.label,
              palmX: hand.palmCenter.x,
              palmY: hand.palmCenter.y,
              palmRadius: palmR,
              excludeCircles: circles,
            });
          }
        } else {
          for (const hand of hands) {
            const wrist = hand.landmarks[0];
            const midMcp = hand.landmarks[9];
            const span = wrist && midMcp ? Math.hypot(midMcp.x - wrist.x, midMcp.y - wrist.y) : 0.1;
            handAnchors.push({
              label: hand.label,
              palmX: hand.palmCenter.x,
              palmY: hand.palmCenter.y,
              palmRadius: Math.max(0.035, Math.min(0.075, span * 0.48)),
              excludeCircles: [],
            });
          }
        }

        const isMotionMode = stickEngineRef.current === 'motion';
        const result = isMotionMode
          ? motionTrackerRef.current.detect(video, w, h, mirrorRef.current, now, {
              sensitivityScale: stickTolRef.current,
              hands: handAnchors,
              ignoreHands: ignoreHandsRef.current,
              collectDebug: showStickMaskRef.current,
              hexS1: stickProfilesRef.current[0].hex,
              hexS2: stickProfilesRef.current[1].hex,
            })
          : stickTrackerRef.current.detect(video, stickProfilesRef.current, w, h, mirrorRef.current, {
              toleranceScale: stickTolRef.current,
              ignoreSkin: true,
              excludeHands,
              collectDebug: showStickMaskRef.current,
            });
        const detected = result.tips;
        const debugPixels = result.debugPixels;

        // Live debug overlay showing exact matched color/motion pixels for S1 & S2
        if (showStickMaskRef.current && debugPixels.length > 0) {
          const s1Hex = isMotionMode ? '#38bdf8' : stickProfilesRef.current[0].hex;
          const s2Hex = stickProfilesRef.current[1].hex;
          ctx.save();
          ctx.globalAlpha = 0.72;
          for (const dp of debugPixels) {
            ctx.fillStyle = dp.id === 'S1' ? s1Hex : s2Hex;
            ctx.beginPath();
            ctx.arc(dp.x * w, dp.y * h, 3, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }

        // Gently draw subtle dashed rings showing masked palm-core exclusion zones
        if (ignoreHandsRef.current && excludeHands.length > 0 && showSkeletonRef.current) {
          const vw = video.videoWidth;
          const vh = video.videoHeight;
          const scale = Math.max(w / vw, h / vh);
          const dw = vw * scale;
          const dh = vh * scale;
          const dx = (w - dw) / 2;
          const dy = (h - dh) / 2;
          for (const hz of excludeHands) {
            const sxRaw = dx + hz.cx * vw * scale;
            const sy = dy + hz.cy * vh * scale;
            const sx = mirrorRef.current ? w - sxRaw : sxRaw;
            ctx.save();
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.arc(sx, sy, hz.r * Math.min(w, h) * 0.72, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(248, 113, 113, 0.35)';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.restore();
          }
        }

        if (now - lastTelemetryPush > 150) {
          setStickLock((prev) =>
            prev.S1 === detected[0].found && prev.S2 === detected[1].found
              ? prev
              : { S1: detected[0].found, S2: detected[1].found }
          );
        }

        const minStrikeVy = isMotionMode ? 85 : 130;

        for (const tip of detected) {
          const trail = stickTrailsRef.current[tip.id];
          if (!tip.found) {
            fingerPrevTargetRef.current.set(tip.id, null);
            fingerPrevYRef.current.delete(tip.id);
            fingerFiltersRef.current.get(tip.id)?.reset();
            while (trail.length > 0 && now - trail[0].t > 180) trail.shift();
            continue;
          }
          seenFingerKeys.add(tip.id);

          let filter = fingerFiltersRef.current.get(tip.id);
          if (!filter) {
            filter = new OneEuroFilter2D(1.8, 0.28);
            fingerFiltersRef.current.set(tip.id, filter);
          }
          const sm = filter.filter(tip.x * w, tip.y * h, now);
          trail.push({ x: sm.x, y: sm.y, t: now });
          while (trail.length > 0 && now - trail[0].t > 180) trail.shift();

          const target = hitTestPoint(sm.x, sm.y, w, h);
          const prevTarget = fingerPrevTargetRef.current.get(tip.id) ?? null;
          const prevPos = fingerPrevYRef.current.get(tip.id);
          const vy =
            prevPos && now - prevPos.t > 8
              ? ((sm.y - prevPos.y) / (now - prevPos.t)) * 1000
              : 0;
          fingerPrevYRef.current.set(tip.id, { y: sm.y, t: now });

          const lastHit = fingerCooldownRef.current.get(tip.id) ?? 0;
          const lastKey = target ? (keyCooldownRef.current.get(target) ?? 0) : 0;

          if (target) {
            const shouldFire =
              triggerModeRef.current === 'tap'
                ? vy > minStrikeVy && now - lastHit > 165 && now - lastKey > 130
                : target !== prevTarget && now - lastHit > 160 && now - lastKey > 130;
            if (shouldFire) {
              triggerHit(target, sm.x, sm.y, w, h, Math.min(1, Math.max(0.68, vy / 480)));
              fingerCooldownRef.current.set(tip.id, now);
              keyCooldownRef.current.set(target, now);
            }
          }
          fingerPrevTargetRef.current.set(tip.id, target);

          // Virtual drumstick shaft connecting nearest hand grip to tracked stick tip
          if (tip.anchorX !== undefined && tip.anchorY !== undefined) {
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(tip.anchorX * w, tip.anchorY * h);
            ctx.lineTo(sm.x, sm.y);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
            ctx.lineWidth = 4;
            ctx.lineCap = 'round';
            ctx.stroke();
            ctx.strokeStyle = tip.hex;
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.restore();
          }

          // Render glowing stick motion trail
          if (trail.length >= 2) {
            ctx.save();
            ctx.lineCap = 'round';
            for (let i = 1; i < trail.length; i++) {
              const ratio = i / trail.length;
              ctx.beginPath();
              ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
              ctx.lineTo(trail[i].x, trail[i].y);
              ctx.strokeStyle = tip.hex;
              ctx.globalAlpha = ratio * 0.85;
              ctx.lineWidth = ratio * 12;
              ctx.shadowColor = tip.hex;
              ctx.shadowBlur = 14;
              ctx.stroke();
            }
            ctx.restore();
          }

          // Tracked stick tip orb
          ctx.save();
          ctx.beginPath();
          ctx.arc(sm.x, sm.y, target ? 13 : 10, 0, Math.PI * 2);
          ctx.fillStyle = tip.hex;
          ctx.shadowColor = tip.hex;
          ctx.shadowBlur = target ? 22 : 12;
          ctx.fill();
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
          ctx.shadowBlur = 0;
          ctx.fillStyle = '#0f172a';
          ctx.font = '800 9px ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(tip.id, sm.x, sm.y + 0.5);
          ctx.restore();
        }
      }

      // Helper to project raw MediaPipe video landmarks exactly onto the object-cover canvas (fixes mobile portrait offset)
      const hasCoverVideo = Boolean(
        bg === 'ar' && video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0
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
          return {
            x: mirrorRef.current ? w - sxRaw : sxRaw,
            y: dy + ny * dh,
          };
        }
        return {
          x: (mirrorRef.current ? 1 - nx : nx) * w,
          y: ny * h,
        };
      };

      if (fingerModeRef.current !== 'sticks')
      for (let hi = 0; hi < hands.length; hi++) {
        const hand = hands[hi];
        const lms = hand.landmarks;
        if (!lms || lms.length < 21) continue;

        // Draw skeleton lines
        if (showSkeletonRef.current) {
          ctx.save();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          for (const [a, b] of HAND_CONNECTIONS) {
            const pA = projectLm(lms[a].x, lms[a].y);
            const pB = projectLm(lms[b].x, lms[b].y);
            ctx.moveTo(pA.x, pA.y);
            ctx.lineTo(pB.x, pB.y);
          }
          ctx.stroke();
          ctx.restore();
        }

        const isPinchingNow = hand.isPinching;
        const wasPinching = handPrevPinchRef.current.get(hand.label) ?? false;
        const pinchJustTriggered = isPinchingNow && !wasPinching;
        handPrevPinchRef.current.set(hand.label, isPinchingNow);

        // Select only Index fingertip in 'index' mode (prevents multi-touch spam) or all 5 in 'all' mode
        const activeIndices = fingerModeRef.current === 'index' ? [8] : FINGERTIP_INDICES;
        let handTriggeredThisFrame = false;

        for (const tipIdx of FINGERTIP_INDICES) {
          const isActiveTip = activeIndices.includes(tipIdx);
          const lm = lms[tipIdx];
          const proj = projectLm(lm.x, lm.y);
          const rawX = proj.x;
          const rawY = proj.y;
          const fKey = `${hand.label}-${tipIdx}`;
          seenFingerKeys.add(fKey);

          let filter = fingerFiltersRef.current.get(fKey);
          if (!filter) {
            filter = new OneEuroFilter2D(1.8, 0.16);
            fingerFiltersRef.current.set(fKey, filter);
          }
          const sm = filter.filter(rawX, rawY, now);

          if (!isActiveTip) {
            // Subtle passive marker for non-triggering fingers
            ctx.save();
            ctx.beginPath();
            ctx.arc(sm.x, sm.y, 4, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
            ctx.fill();
            ctx.restore();
            continue;
          }

          const target = hitTestPoint(sm.x, sm.y, w, h);
          const prevTarget = fingerPrevTargetRef.current.get(fKey) ?? null;
          const prevPos = fingerPrevYRef.current.get(fKey);
          const vy =
            prevPos && now - prevPos.t > 8
              ? ((sm.y - prevPos.y) / (now - prevPos.t)) * 1000
              : 0;
          fingerPrevYRef.current.set(fKey, { y: sm.y, t: now });

          const lastFingerHit = fingerCooldownRef.current.get(fKey) ?? 0;
          const lastHandHit = handCooldownRef.current.get(hand.label) ?? 0;
          const lastKeyHit = target ? (keyCooldownRef.current.get(target) ?? 0) : 0;

          let shouldTrigger = false;
          if (target && !handTriggeredThisFrame) {
            if (triggerModeRef.current === 'tap') {
              // Crisp downward tap flick OR fresh pinch over target
              const isDownTap = vy > 340 && now - lastFingerHit > 220;
              const isPinchTap = tipIdx === 8 && pinchJustTriggered;
              shouldTrigger =
                (isDownTap || isPinchTap) &&
                now - lastHandHit > 150 &&
                now - lastKeyHit > 150;
            } else {
              // Hover mode: entry only (no auto-repeat while sitting still)
              shouldTrigger =
                target !== prevTarget &&
                now - lastFingerHit > 180 &&
                now - lastHandHit > 140 &&
                now - lastKeyHit > 150;
            }
          }

          if (shouldTrigger && target) {
            triggerHit(target, sm.x, sm.y, w, h, Math.min(1, Math.max(0.65, vy / 650)));
            fingerCooldownRef.current.set(fKey, now);
            handCooldownRef.current.set(hand.label, now);
            keyCooldownRef.current.set(target, now);
            handTriggeredThisFrame = true;
          }
          fingerPrevTargetRef.current.set(fKey, target);

          // Glowing active fingertip reticle
          ctx.save();
          ctx.beginPath();
          ctx.arc(sm.x, sm.y, target ? 11 : 8, 0, Math.PI * 2);
          ctx.fillStyle = isPinchingNow
            ? '#facc15'
            : target
            ? '#38bdf8'
            : hand.label === 'Left'
            ? '#a78bfa'
            : '#34d399';
          ctx.shadowColor = isPinchingNow ? '#facc15' : target ? '#38bdf8' : '#ffffff';
          ctx.shadowBlur = target || isPinchingNow ? 20 : 8;
          ctx.fill();
          ctx.lineWidth = 2.2;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
          ctx.restore();
        }
      }

      // Reset departed fingers
      for (const k of Array.from(fingerPrevTargetRef.current.keys())) {
        if (!seenFingerKeys.has(k)) {
          fingerPrevTargetRef.current.set(k, null);
          fingerPrevYRef.current.delete(k);
        }
      }

      // 4. Ripples
      for (let i = ripplesRef.current.length - 1; i >= 0; i--) {
        const rp = ripplesRef.current[i];
        rp.r += dt * 210;
        rp.alpha -= dt * 2.2;
        if (rp.alpha <= 0 || rp.r >= rp.maxR) {
          ripplesRef.current.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.beginPath();
        ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(56, 189, 248, ${rp.alpha})`;
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.restore();
      }

      // 5. Floating Note Labels
      for (let i = particlesRef.current.length - 1; i >= 0; i--) {
        const pt = particlesRef.current[i];
        pt.y += pt.vy * 60 * dt;
        pt.alpha -= dt * 1.15;
        if (pt.alpha <= 0) {
          particlesRef.current.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = Math.max(0, pt.alpha);
        ctx.fillStyle = pt.color;
        ctx.font = `800 ${pt.size}px ui-monospace, monospace`;
        ctx.textAlign = 'center';
        ctx.shadowColor = pt.color;
        ctx.shadowBlur = 10;
        ctx.fillText(pt.label, pt.x, pt.y);
        ctx.restore();
      }

      // 5b. Live magnifier color-picker loupe while calibrating stick tip color
      if (pickingStickRef.current && loupeRef.current) {
        const lp = loupeRef.current;
        ctx.save();
        ctx.beginPath();
        ctx.arc(lp.x, lp.y, 18, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        // Swatch preview pill just above pointer
        const bx = Math.min(w - 92, Math.max(8, lp.x + 22));
        const by = Math.max(8, lp.y - 34);
        ctx.fillStyle = 'rgba(2, 6, 23, 0.9)';
        ctx.beginPath();
        ctx.roundRect(bx, by, 84, 28, 8);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.4)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = lp.hex;
        ctx.beginPath();
        ctx.arc(bx + 14, by + 14, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 10px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(lp.hex.toUpperCase(), bx + 27, by + 14.5);
        ctx.restore();
      }

      ctx.restore();

      // Push lightweight telemetry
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
          gesture: hands.length > 0 ? 'open-palm' : 'idle',
          twoHandDistance:
            left && right
              ? Math.hypot(
                  left.palmCenter.x - right.palmCenter.x,
                  left.palmCenter.y - right.palmCenter.y
                )
              : null,
          fps: currentFps,
          activeParticles: particlesRef.current.length,
          paused: false,
          strokeCount: 0,
        });
      }
    };

    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [computeDrumRects, computePianoRects, hitTestPoint, onTelemetry, triggerHit, videoRef]);

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden bg-slate-950 select-none">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerLeave={() => {
          loupeRef.current = null;
        }}
        className={`h-full w-full touch-none ${pickingStick ? 'cursor-crosshair' : 'cursor-pointer'}`}
      />

      {/* Top status badge & Stick Calibration chips */}
      <div className="pointer-events-none absolute top-3 left-3 flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center gap-2 rounded-xl bg-slate-950/80 px-3 py-1.5 text-xs font-semibold text-white border border-white/15 backdrop-blur-xs">
          <Music className="h-3.5 w-3.5 text-sky-400" />
          <span>{pickingStick ? `Click directly on ${pickingStick} tip color (keys dimmed)` : lastPlayed}</span>
        </div>

        {fingerMode === 'sticks' && (
          <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
            {/* Engine Switch: Motion (Any Stick) vs Color (Exact Tip Color) */}
            <div className="inline-flex rounded-xl border border-white/20 bg-slate-950/85 p-0.5">
              <button
                type="button"
                onClick={() => {
                  setStickEngine('motion');
                  setPickingStick(null);
                  motionTrackerRef.current?.reset();
                  setBgMode('ar');
                  if (!cameraActive) onStartCamera();
                  setLastPlayed('Any Stick mode — wave any 2 pens/sticks (no color setup needed)');
                }}
                className={`rounded-lg px-2 py-1 text-[10px] font-semibold cursor-pointer ${
                  stickEngine === 'motion' ? 'bg-sky-500 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                Any Stick
              </button>
              <button
                type="button"
                onClick={() => {
                  setStickEngine('color');
                  setBgMode('ar');
                  if (!cameraActive) onStartCamera();
                  setLastPlayed('Color Tip mode — click Pick S1 / S2 & tap the stick tip');
                }}
                className={`rounded-lg px-2 py-1 text-[10px] font-semibold cursor-pointer ${
                  stickEngine === 'color' ? 'bg-fuchsia-500 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                Color Tip
              </button>
            </div>

            {stickEngine === 'color' &&
              stickProfiles.map((sp) => {
                const activePick = pickingStick === sp.id;
                const locked = stickLock[sp.id];
                return (
                  <button
                    key={sp.id}
                    type="button"
                    onClick={() => {
                      if (!activePick) {
                        setBgMode('ar');
                        if (!cameraActive) onStartCamera();
                      }
                      setPickingStick(activePick ? null : sp.id);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                      activePick
                        ? 'border-amber-300 bg-amber-500 text-slate-950'
                        : locked
                        ? 'border-emerald-400/70 bg-slate-950/85 text-white'
                        : 'border-white/20 bg-slate-950/80 text-slate-300 hover:bg-white/15'
                    }`}
                    title={`Click to pick ${sp.label} tip color from camera`}
                  >
                    <span
                      className="h-3 w-3 rounded-full border border-white/80 shrink-0"
                      style={{ backgroundColor: sp.hex }}
                    />
                    {activePick ? `Tap ${sp.id}...` : `Pick ${sp.id}${locked ? ' ●' : ''}`}
                  </button>
                );
              })}

            {stickEngine === 'motion' && (
              <div className="inline-flex items-center gap-1 rounded-xl border border-white/20 bg-slate-950/80 px-2.5 py-1.5 text-[10px] font-semibold">
                <span className={stickLock.S1 ? 'text-emerald-400' : 'text-slate-400'}>
                  S1{stickLock.S1 ? ' ●' : ''}
                </span>
                <span className="text-slate-600">·</span>
                <span className={stickLock.S2 ? 'text-sky-400' : 'text-slate-400'}>
                  S2{stickLock.S2 ? ' ●' : ''}
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowStickMask((v) => !v)}
              className={`rounded-xl border px-2 py-1.5 text-[10px] font-semibold cursor-pointer ${
                showStickMask
                  ? 'border-sky-400/70 bg-sky-600/35 text-sky-100'
                  : 'border-white/20 bg-slate-950/80 text-slate-300'
              }`}
              title="Show live tracked dots on camera"
            >
              {showStickMask ? 'Mask: On' : 'Mask: Off'}
            </button>

            <button
              type="button"
              onClick={() => setIgnoreHands((v) => !v)}
              className={`rounded-xl border px-2 py-1.5 text-[10px] font-semibold cursor-pointer ${
                ignoreHands
                  ? 'border-rose-400/60 bg-rose-600/30 text-rose-100'
                  : 'border-white/20 bg-slate-950/80 text-slate-300'
              }`}
              title="Mask out your hand so only the stick tip extending outward is tracked"
            >
              {ignoreHands ? 'Hand Mask: On' : 'Hand Mask: Off'}
            </button>

            <label className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-slate-950/80 px-2 py-1 text-[10px] text-slate-200">
              <span>{stickEngine === 'motion' ? 'Sens' : 'Match'}</span>
              <input
                type="range"
                min={0.55}
                max={1.8}
                step={0.05}
                value={stickTolScale}
                onChange={(e) => setStickTolScale(Number(e.target.value))}
                className="w-12 accent-sky-400"
                title={
                  stickEngine === 'motion'
                    ? 'Higher catches gentle stick taps; lower ignores background movement'
                    : 'Tighter (left) rejects background; wider (right) locks easier'
                }
              />
            </label>

            {stickEngine === 'motion' ? (
              <button
                type="button"
                onClick={() => {
                  motionTrackerRef.current?.reset();
                  setLastPlayed('Background refreshed — move your stick tip to play');
                }}
                className="rounded-xl border border-white/20 bg-slate-950/80 px-2 py-1.5 text-[10px] font-semibold text-slate-300 hover:text-white cursor-pointer"
                title="Refresh background reference if lighting changed"
              >
                Re-bg
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  const defs: [StickProfile, StickProfile] = [
                    { ...DEFAULT_STICK_PROFILES[0] },
                    { ...DEFAULT_STICK_PROFILES[1] },
                  ];
                  setStickProfiles(defs);
                  saveStickProfiles(defs);
                  setStickTolScale(1.0);
                  setLastPlayed('Reset to Neon Green (S1) & Electric Blue (S2)');
                }}
                className="rounded-xl border border-white/20 bg-slate-950/80 px-2 py-1.5 text-[10px] font-semibold text-slate-300 hover:text-white cursor-pointer"
                title="Reset stick colors to Green & Blue"
              >
                Reset
              </button>
            )}
          </div>
        )}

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

      {/* Bottom control strip */}
      <div
        ref={controlsBarRef}
        className="absolute bottom-2 inset-x-2 flex flex-wrap items-center justify-between gap-1.5 rounded-2xl border border-white/15 bg-slate-950/90 px-2.5 py-2 text-xs text-white backdrop-blur-sm sm:bottom-2.5 sm:inset-x-2.5 sm:gap-2 sm:px-3"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Instrument switch */}
          <div className="inline-flex rounded-lg bg-white/10 p-0.5">
            <button
              type="button"
              onClick={() => setInstrument('piano')}
              className={`rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                instrument === 'piano' ? 'bg-sky-500 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              Air Piano
            </button>
            <button
              type="button"
              onClick={() => setInstrument('drums')}
              className={`rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                instrument === 'drums' ? 'bg-rose-500 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              Beat Pad
            </button>
          </div>

          {instrument === 'piano' && (
            <>
              <select
                value={voice}
                onChange={(e) => setVoice(e.target.value as PianoVoice)}
                aria-label="Piano voice"
                className="rounded-lg border border-white/15 bg-slate-900 px-2 py-1 text-[11px] font-medium text-white"
              >
                <option value="piano">Grand Piano</option>
                <option value="electric">Electric Keys</option>
                <option value="pluck">Synth Pluck</option>
                <option value="pad">Warm Pad</option>
              </select>

              <div className="inline-flex items-center rounded-lg border border-white/15 bg-slate-900">
                <button
                  type="button"
                  onClick={() => setOctave((o) => Math.max(2, o - 1))}
                  className="px-2 py-1 text-[11px] font-bold hover:bg-white/10 cursor-pointer"
                >
                  -
                </button>
                <span className="px-1.5 font-mono text-[11px]">C{octave}</span>
                <button
                  type="button"
                  onClick={() => setOctave((o) => Math.min(6, o + 1))}
                  className="px-2 py-1 text-[11px] font-bold hover:bg-white/10 cursor-pointer"
                >
                  +
                </button>
              </div>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Tracking Mode: 1 Finger vs All 10 vs 2 Physical Sticks */}
          <div className="inline-flex rounded-lg bg-white/10 p-0.5" title="Choose finger or physical stick tracking">
            <button
              type="button"
              onClick={() => {
                setFingerMode('index');
                setPickingStick(null);
              }}
              className={`rounded-md px-2 py-1 text-[10px] font-semibold cursor-pointer ${
                fingerMode === 'index' ? 'bg-emerald-600 text-white' : 'text-slate-300'
              }`}
            >
              1 Finger
            </button>
            <button
              type="button"
              onClick={() => {
                setFingerMode('all');
                setPickingStick(null);
              }}
              className={`rounded-md px-2 py-1 text-[10px] font-semibold cursor-pointer ${
                fingerMode === 'all' ? 'bg-emerald-600 text-white' : 'text-slate-300'
              }`}
            >
              All 10
            </button>
            <button
              type="button"
              onClick={() => {
                setFingerMode('sticks');
                setBgMode('ar');
                motionTrackerRef.current?.reset();
                if (!cameraActive) onStartCamera();
                setLastPlayed(
                  stickEngine === 'motion'
                    ? 'Any Stick mode — just wave any 2 sticks/pens over keys or pads!'
                    : 'Color Tip mode — click Pick S1 / S2 & tap the stick tip'
                );
              }}
              className={`rounded-md px-2 py-1 text-[10px] font-semibold cursor-pointer ${
                fingerMode === 'sticks' ? 'bg-fuchsia-600 text-white' : 'text-slate-300'
              }`}
            >
              Sticks
            </button>
          </div>

          {/* Trigger Mode: Pinch/Tap vs Hover */}
          <div className="inline-flex rounded-lg bg-white/10 p-0.5" title="Choose how keys/pads trigger">
            <button
              type="button"
              onClick={() => setTriggerMode('tap')}
              className={`rounded-md px-2 py-1 text-[10px] font-semibold cursor-pointer ${
                triggerMode === 'tap' ? 'bg-amber-500 text-slate-950' : 'text-slate-300'
              }`}
            >
              Tap/Pinch
            </button>
            <button
              type="button"
              onClick={() => setTriggerMode('hover')}
              className={`rounded-md px-2 py-1 text-[10px] font-semibold cursor-pointer ${
                triggerMode === 'hover' ? 'bg-amber-500 text-slate-950' : 'text-slate-300'
              }`}
            >
              Touch
            </button>
          </div>

          {/* Groove Loop Selector */}
          <select
            value={groove}
            onChange={(e) => setGroove(e.target.value as 'off' | 'lofi' | 'hiphop' | 'house')}
            aria-label="Background drum groove"
            className={`rounded-lg border px-2 py-1 text-[11px] font-semibold ${
              groove !== 'off'
                ? 'border-fuchsia-400/60 bg-fuchsia-600/30 text-fuchsia-100'
                : 'border-white/15 bg-slate-900 text-white'
            }`}
          >
            <option value="off">Beat: Off</option>
            <option value="lofi">Lo-Fi</option>
            <option value="hiphop">Hip-Hop</option>
            <option value="house">House</option>
          </select>

          {/* Metronome */}
          <button
            type="button"
            onClick={() => setMetronomeOn((prev) => !prev)}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold cursor-pointer ${
              metronomeOn ? 'bg-emerald-600 text-white' : 'bg-white/10 text-slate-200 hover:bg-white/20'
            }`}
          >
            {metronomeOn ? <Square className="h-3 w-3 fill-current" /> : <Play className="h-3 w-3" />}
            {bpm} BPM
          </button>
          <input
            type="range"
            min={70}
            max={160}
            value={bpm}
            onChange={(e) => setBpm(Number(e.target.value))}
            aria-label="Metronome BPM"
            className="hidden sm:block w-16 accent-emerald-400"
          />

          <div className="inline-flex rounded-lg bg-white/10 p-0.5">
            {(['ar', 'dark', 'light'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setBgMode(m)}
                className={`rounded-md px-2 py-1 text-[10px] font-semibold uppercase cursor-pointer ${
                  bgMode === m ? 'bg-white text-slate-900' : 'text-slate-300'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowSkeleton((s) => !s)}
            className={`rounded-lg px-2 py-1 text-[11px] font-semibold cursor-pointer ${
              showSkeleton ? 'bg-cyan-600 text-white' : 'bg-white/10 text-slate-300'
            }`}
          >
            Skel
          </button>

          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            className="rounded-lg bg-white/10 p-1.5 text-white hover:bg-white/20 cursor-pointer"
            title={muted ? 'Unmute audio' : 'Mute audio'}
            aria-label="Toggle mute"
          >
            {muted ? <VolumeX className="h-3.5 w-3.5 text-rose-400" /> : <Volume2 className="h-3.5 w-3.5 text-emerald-400" />}
          </button>
        </div>
      </div>
    </div>
  );
}
