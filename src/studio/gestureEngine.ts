import type { NormalizedLandmark } from '@mediapipe/tasks-vision';

export type AirSwipeDirection = 'left' | 'right' | 'up' | 'down';

export interface AirSwipeEvent {
  direction: AirSwipeDirection;
  speed: number;
  timestamp: number;
}

export type CustomGestureAction =
  | 'chime'
  | 'snapshot'
  | 'next-mode'
  | 'speak'
  | 'flash';

export interface CustomGesturePreset {
  id: string;
  name: string;
  action: CustomGestureAction;
  speakText?: string;
  color: string;
  /** Flattened translation- and scale-invariant 21x3 landmark vector (63 numbers). */
  signature: number[];
  createdAt: string;
}

const STORAGE_KEY = 'kinetix_custom_gestures_v1';

/**
 * Tracks a palm's recent trajectory and emits directional Air Swipe events
 * when velocity exceeds a calibrated threshold with cooldown protection.
 */
export class AirSwipeDetector {
  private samples: Array<{ x: number; y: number; t: number }> = [];
  private lastSwipeAt = 0;
  private cooldownMs: number;
  private minDistance: number;
  private minSpeed: number;

  constructor(options?: { cooldownMs?: number; minDistance?: number; minSpeed?: number }) {
    this.cooldownMs = options?.cooldownMs ?? 650;
    this.minDistance = options?.minDistance ?? 0.19;
    this.minSpeed = options?.minSpeed ?? 0.72;
  }

  push(x: number, y: number, now: number): AirSwipeEvent | null {
    this.samples.push({ x, y, t: now });
    // Keep last 300ms window
    while (this.samples.length > 0 && now - this.samples[0].t > 300) {
      this.samples.shift();
    }

    if (now - this.lastSwipeAt < this.cooldownMs || this.samples.length < 3) {
      return null;
    }

    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    const dt = (last.t - first.t) / 1000;
    if (dt < 0.06) return null;

    const dx = last.x - first.x;
    const dy = last.y - first.y;
    const dist = Math.hypot(dx, dy);
    const speed = dist / dt;

    if (dist < this.minDistance || speed < this.minSpeed) {
      return null;
    }

    const direction: AirSwipeDirection =
      Math.abs(dx) >= Math.abs(dy)
        ? dx > 0
          ? 'right'
          : 'left'
        : dy > 0
        ? 'down'
        : 'up';

    this.lastSwipeAt = now;
    this.samples = [];
    return { direction, speed, timestamp: now };
  }

  reset(): void {
    this.samples = [];
  }
}

/**
 * Computes wrist twist/roll angle in degrees (-180..+180) relative to upright palm.
 * 0° = fingers pointing straight up; positive = tilted clockwise (right).
 */
export function computeWristTwistDegrees(
  landmarks: NormalizedLandmark[],
  mirrored = true
): number {
  const wrist = landmarks[0];
  const middleMcp = landmarks[9];
  if (!wrist || !middleMcp) return 0;
  const rawDx = middleMcp.x - wrist.x;
  const dx = mirrored ? -rawDx : rawDx;
  const dy = wrist.y - middleMcp.y; // + when pointing up
  const deg = (Math.atan2(dx, dy) * 180) / Math.PI;
  return Math.max(-180, Math.min(180, deg));
}

/**
 * Converts 21 hand landmarks into a normalized, scale- and position-invariant
 * 63-number vector suitable for real-time custom pose matching.
 */
export function normalizeHandSignature(
  landmarks: NormalizedLandmark[],
  mirrored = true
): number[] {
  if (!landmarks || landmarks.length < 21) return [];
  const wrist = landmarks[0];
  const middleMcp = landmarks[9];
  const baseScale = Math.hypot(middleMcp.x - wrist.x, middleMcp.y - wrist.y) || 0.1;

  // Mirror-normalize X so left and right hands match symmetrically
  const signX = mirrored ? -1 : 1;
  const raw: number[] = [];
  for (let i = 0; i < 21; i++) {
    const lm = landmarks[i];
    raw.push(((lm.x - wrist.x) * signX) / baseScale);
    raw.push((lm.y - wrist.y) / baseScale);
    raw.push((lm.z - wrist.z) / baseScale);
  }

  // Also add fingertip-to-wrist distances for strong curl discrimination
  const tips = [4, 8, 12, 16, 20];
  for (const t of tips) {
    const lm = landmarks[t];
    raw.push(Math.hypot(lm.x - wrist.x, lm.y - wrist.y) / baseScale);
  }

  // Normalize to unit L2 length for fast cosine similarity
  let normSq = 0;
  for (let i = 0; i < raw.length; i++) normSq += raw[i] * raw[i];
  const norm = Math.sqrt(normSq) || 1;
  return raw.map((v) => v / norm);
}

/**
 * Averages multiple captured pose vectors into one stable signature template.
 */
export function averageSignatures(vectors: number[][]): number[] {
  if (vectors.length === 0) return [];
  const len = vectors[0].length;
  const avg = new Array<number>(len).fill(0);
  let count = 0;
  for (const v of vectors) {
    if (v.length !== len) continue;
    for (let i = 0; i < len; i++) avg[i] += v[i];
    count++;
  }
  if (count === 0) return [];
  let normSq = 0;
  for (let i = 0; i < len; i++) {
    avg[i] /= count;
    normSq += avg[i] * avg[i];
  }
  const norm = Math.sqrt(normSq) || 1;
  return avg.map((v) => v / norm);
}

/**
 * Returns similarity percentage 0..100 between live signature and stored template.
 * Calibrated so identical poses score ~95–100% and distinct poses drop below 75%.
 */
export function computePoseSimilarity(liveSig: number[], targetSig: number[]): number {
  if (liveSig.length === 0 || liveSig.length !== targetSig.length) return 0;
  let dot = 0;
  for (let i = 0; i < liveSig.length; i++) {
    dot += liveSig[i] * targetSig[i];
  }
  const clamped = Math.max(0, Math.min(1, dot));
  // Sharpen high-end similarity curve so matching feels decisive
  return Math.round(Math.pow(clamped, 3) * 100);
}

export function loadCustomGestures(): CustomGesturePreset[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item) =>
        item &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        Array.isArray(item.signature) &&
        item.signature.length > 0
    );
  } catch {
    return [];
  }
}

export function saveCustomGestures(list: CustomGesturePreset[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota errors
  }
}
