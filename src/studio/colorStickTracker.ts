/**
 * Dual Physical Stick / Pen-Tip Tracking Engine (V4).
 *
 * Provides TWO real-time engines:
 * 1. MotionTipTracker ("Any Stick"): zero-calibration tracking for ANY 2 physical sticks,
 *    wooden sticks, pens, pencils, chopsticks, or drumsticks using fast running-background
 *    subtraction (160x120) + hand-grip exclusion to lock onto the FAR TIP of each stick.
 * 2. ColorStickTracker ("Color Tip"): sharp 256x192 HSV + luma tracker with dark/white/skin
 *    calibration support, same-color dual-stick splitting, and contrast-weighted sampling.
 */

export interface HsvColor {
  h: number; // 0..360
  s: number; // 0..1
  v: number; // 0..1
}

export interface StickProfile {
  id: 'S1' | 'S2';
  label: string;
  hex: string;
  hsv: HsvColor;
  hueTol: number;
  minSat: number;
  minVal: number;
  /** True once user explicitly sampled this color from the camera. */
  calibrated?: boolean;
}

export interface TrackedStickTip {
  id: 'S1' | 'S2';
  found: boolean;
  /** Normalized 0..1 screen coordinates (already mirrored if requested). */
  x: number;
  y: number;
  anchorX?: number;
  anchorY?: number;
  area: number;
  confidence: number;
  hex: string;
}

export interface HandExcludeZone {
  /** Normalized 0..1 raw video coordinates (unmirrored). */
  cx: number;
  cy: number;
  r: number;
}

export interface HandAnchorInfo {
  label: string;
  /** Normalized 0..1 raw video coordinates (unmirrored). */
  palmX: number;
  palmY: number;
  palmRadius: number;
  /** All raw landmark circles to suppress around the hand body itself. */
  excludeCircles: HandExcludeZone[];
}

export interface StickDebugPixel {
  x: number; // normalized 0..1 screen coords
  y: number;
  id: 'S1' | 'S2';
}

const STORAGE_KEY = 'kinetix_stick_profiles_v4';

export const DEFAULT_STICK_PROFILES: [StickProfile, StickProfile] = [
  {
    id: 'S1',
    label: 'Stick 1',
    hex: '#22c55e',
    hsv: { h: 132, s: 0.58, v: 0.65 },
    hueTol: 28,
    minSat: 0.25,
    minVal: 0.2,
    calibrated: false,
  },
  {
    id: 'S2',
    label: 'Stick 2',
    hex: '#3b82f6',
    hsv: { h: 212, s: 0.62, v: 0.7 },
    hueTol: 28,
    minSat: 0.25,
    minVal: 0.2,
    calibrated: false,
  },
];

export function rgbToHsv(r: number, g: number, b: number): HsvColor {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;

  let h = 0;
  if (d > 0.0001) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function isLikelySkin(hsv: HsvColor): boolean {
  const inSkinHue = hsv.h <= 42 || hsv.h >= 344;
  return inSkinHue && hsv.s >= 0.16 && hsv.s <= 0.62 && hsv.v >= 0.28 && hsv.v <= 0.94;
}

export function loadStickProfiles(): [StickProfile, StickProfile] {
  if (typeof window === 'undefined') {
    return [{ ...DEFAULT_STICK_PROFILES[0] }, { ...DEFAULT_STICK_PROFILES[1] }];
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [{ ...DEFAULT_STICK_PROFILES[0] }, { ...DEFAULT_STICK_PROFILES[1] }];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length === 2 && parsed[0]?.hsv && parsed[1]?.hsv) {
      return [parsed[0], parsed[1]];
    }
  } catch {
    // ignore storage errors
  }
  return [{ ...DEFAULT_STICK_PROFILES[0] }, { ...DEFAULT_STICK_PROFILES[1] }];
}

export function saveStickProfiles(profiles: [StickProfile, StickProfile]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profiles));
  } catch {
    // ignore storage errors
  }
}

function mapVideoNormToScreenNorm(
  nxVideo: number,
  nyVideo: number,
  vw: number,
  vh: number,
  containerW: number,
  containerH: number,
  mirrored: boolean
): { x: number; y: number } {
  const scale = Math.max(containerW / vw, containerH / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  const dx = (containerW - dw) / 2;
  const dy = (containerH - dh) / 2;
  const sx = dx + nxVideo * vw * scale;
  const sy = dy + nyVideo * vh * scale;
  const nxRaw = sx / containerW;
  const nx = mirrored ? 1 - nxRaw : nxRaw;
  const ny = sy / containerH;
  return { x: Math.max(0, Math.min(1, nx)), y: Math.max(0, Math.min(1, ny)) };
}

interface BlobCandidate {
  cx: number;
  cy: number;
  count: number;
  score: number;
}

export class ColorStickTracker {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  // 256x192 (4x sharper than 128x96 so thin pens/sticks stay crisp & detectable)
  private w = 256;
  private h = 192;
  private mask: Uint8Array;
  private visited: Uint8Array;
  private queue: Int32Array;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.w;
    this.canvas.height = this.h;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    const total = this.w * this.h;
    this.mask = new Uint8Array(total);
    this.visited = new Uint8Array(total);
    this.queue = new Int32Array(total);
  }

  /**
   * Samples a 3x3 patch on the crisp 256x192 buffer aligned with object-cover framing.
   * Picks the center pixel weighted toward the most saturated/contrasting pixel so thin
   * pens do not blend into background wall colors.
   */
  sampleColorAt(
    video: HTMLVideoElement,
    nx: number,
    ny: number,
    containerW: number,
    containerH: number,
    mirrored: boolean
  ): { hsv: HsvColor; hex: string } | null {
    if (!this.ctx || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return null;
    }
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const scale = Math.max(containerW / vw, containerH / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    const dx = (containerW - dw) / 2;
    const dy = (containerH - dh) / 2;

    const screenX = nx * containerW;
    const screenY = ny * containerH;
    const unmirroredScreenX = mirrored ? containerW - screenX : screenX;
    const srcX = Math.max(0, Math.min(vw - 1, (unmirroredScreenX - dx) / scale));
    const srcY = Math.max(0, Math.min(vh - 1, (screenY - dy) / scale));

    this.ctx.drawImage(video, 0, 0, this.w, this.h);
    const sx = Math.round((srcX / vw) * (this.w - 1));
    const sy = Math.round((srcY / vh) * (this.h - 1));

    const rx = Math.max(0, sx - 1);
    const ry = Math.max(0, sy - 1);
    const rw = Math.min(3, this.w - rx);
    const rh = Math.min(3, this.h - ry);
    const d = this.ctx.getImageData(rx, ry, rw, rh).data;

    // Average luminance of patch to detect dark/bright tips cleanly
    let avgR = 0;
    let avgG = 0;
    let avgB = 0;
    let bestR = 0;
    let bestG = 0;
    let bestB = 0;
    let bestSat = -1;
    const count = rw * rh;

    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      avgR += r;
      avgG += g;
      avgB += b;
      const hsv = rgbToHsv(r, g, b);
      if (hsv.s > bestSat) {
        bestSat = hsv.s;
        bestR = r;
        bestG = g;
        bestB = b;
      }
    }

    if (count === 0) return null;
    avgR /= count;
    avgG /= count;
    avgB /= count;

    // If the patch contains a clearly colored pen tip, snap to it; otherwise keep patch average (white/black/silver)
    const r = bestSat >= 0.3 ? bestR : avgR;
    const g = bestSat >= 0.3 ? bestG : avgG;
    const b = bestSat >= 0.3 ? bestB : avgB;
    return { hsv: rgbToHsv(r, g, b), hex: rgbToHex(r, g, b) };
  }

  private findTopBlobs(
    data: Uint8ClampedArray,
    profile: StickProfile,
    toleranceScale: number,
    ignoreSkin: boolean,
    excludeHands: HandExcludeZone[],
    collectDebugId: 'S1' | 'S2' | null,
    debugOut: StickDebugPixel[],
    mapToScreenNorm: (nxV: number, nyV: number) => { x: number; y: number },
    maxCount: number
  ): BlobCandidate[] {
    const W = this.w;
    const H = this.h;
    const mask = this.mask;
    const visited = this.visited;
    mask.fill(0);
    visited.fill(0);

    const effTol = Math.max(12, Math.min(54, profile.hueTol * toleranceScale));
    const isDarkTarget = profile.hsv.v < 0.28;
    const isWhiteOrGrayTarget = !isDarkTarget && profile.hsv.s < 0.22;
    const effMinSat =
      isWhiteOrGrayTarget || isDarkTarget
        ? 0
        : Math.max(0.14, Math.min(0.68, profile.minSat / Math.sqrt(toleranceScale)));
    const effMinVal = isDarkTarget
      ? 0
      : Math.max(0.14, Math.min(0.65, profile.minVal / Math.sqrt(toleranceScale)));

    for (let y = 0; y < H; y++) {
      const ny = y / H;
      const rowBase = y * W;
      for (let x = 0; x < W; x++) {
        const nx = x / W;

        let inHand = false;
        for (let hIdx = 0; hIdx < excludeHands.length; hIdx++) {
          const hz = excludeHands[hIdx];
          if (Math.hypot((nx - hz.cx) * 1.33, ny - hz.cy) <= hz.r) {
            inHand = true;
            break;
          }
        }
        if (inHand) continue;

        const idx = rowBase + x;
        const p = idx * 4;
        const hsv = rgbToHsv(data[p], data[p + 1], data[p + 2]);

        if (isDarkTarget) {
          // Track black/very dark markers or pens
          const maxV = Math.min(0.45, Math.max(0.16, profile.hsv.v + 0.14 * toleranceScale));
          if (hsv.v > maxV) continue;
        } else if (isWhiteOrGrayTarget) {
          // Track white/silver tips or phone flashlights
          if (hsv.v < effMinVal) continue;
          if (hsv.s > Math.min(0.4, 0.26 * toleranceScale)) continue;
          if (Math.abs(hsv.v - profile.hsv.v) > 0.28 * toleranceScale) continue;
        } else {
          if (hsv.v < effMinVal || hsv.s < effMinSat) continue;
          if (ignoreSkin && isLikelySkin(hsv)) continue;
          if (hueDistance(hsv.h, profile.hsv.h) > effTol) continue;
        }

        mask[idx] = 1;
        if (collectDebugId && x % 4 === 0 && y % 4 === 0 && debugOut.length < 240) {
          const pt = mapToScreenNorm(nx, ny);
          debugOut.push({ x: pt.x, y: pt.y, id: collectDebugId });
        }
      }
    }

    const candidates: BlobCandidate[] = [];
    const queue = this.queue;
    const minArea = 3; // tiny sharp pen tips work at 256x192
    const maxArea = 4200;

    for (let y = 0; y < H; y++) {
      const rowBase = y * W;
      for (let x = 0; x < W; x++) {
        const start = rowBase + x;
        if (mask[start] === 0 || visited[start] === 1) continue;

        let head = 0;
        let tail = 0;
        queue[tail++] = start;
        visited[start] = 1;

        let sumX = 0;
        let sumY = 0;
        let minX = x;
        let maxX = x;
        let minY = y;
        let maxY = y;

        while (head < tail) {
          const cur = queue[head++];
          const cy = Math.floor(cur / W);
          const cx = cur - cy * W;
          sumX += cx;
          sumY += cy;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          if (cx > 0 && mask[cur - 1] && !visited[cur - 1]) {
            visited[cur - 1] = 1;
            queue[tail++] = cur - 1;
          }
          if (cx + 1 < W && mask[cur + 1] && !visited[cur + 1]) {
            visited[cur + 1] = 1;
            queue[tail++] = cur + 1;
          }
          if (cy > 0 && mask[cur - W] && !visited[cur - W]) {
            visited[cur - W] = 1;
            queue[tail++] = cur - W;
          }
          if (cy + 1 < H && mask[cur + W] && !visited[cur + W]) {
            visited[cur + W] = 1;
            queue[tail++] = cur + W;
          }
        }

        const count = tail;
        if (count < minArea || count > maxArea) continue;

        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        const fillRatio = count / Math.max(1, bw * bh);
        const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));
        if (aspect > 9.0 || fillRatio < 0.11) continue;

        const sizeQuality = count <= 900 ? 1.0 : Math.max(0.3, 1 - (count - 900) / 3600);
        const score = count * (0.4 + fillRatio) * sizeQuality;
        candidates.push({ cx: sumX / count, cy: sumY / count, count, score });
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    const picked: BlobCandidate[] = [];
    for (const c of candidates) {
      if (picked.length >= maxCount) break;
      const tooClose = picked.some(
        (p) => Math.hypot(c.cx / W - p.cx / W, c.cy / H - p.cy / H) < 0.08
      );
      if (!tooClose) picked.push(c);
    }
    return picked;
  }

  detect(
    video: HTMLVideoElement,
    profiles: [StickProfile, StickProfile],
    containerW: number,
    containerH: number,
    mirrored: boolean,
    options?: {
      toleranceScale?: number;
      ignoreSkin?: boolean;
      excludeHands?: HandExcludeZone[];
      collectDebug?: boolean;
    }
  ): { tips: [TrackedStickTip, TrackedStickTip]; debugPixels: StickDebugPixel[] } {
    const tips: [TrackedStickTip, TrackedStickTip] = [
      { id: 'S1', found: false, x: 0, y: 0, area: 0, confidence: 0, hex: profiles[0].hex },
      { id: 'S2', found: false, x: 0, y: 0, area: 0, confidence: 0, hex: profiles[1].hex },
    ];
    const debugPixels: StickDebugPixel[] = [];

    if (!this.ctx || video.readyState < 2 || video.videoWidth === 0 || containerW === 0 || containerH === 0) {
      return { tips, debugPixels };
    }

    this.ctx.drawImage(video, 0, 0, this.w, this.h);
    const data = this.ctx.getImageData(0, 0, this.w, this.h).data;

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const mapToScreenNorm = (nxV: number, nyV: number) =>
      mapVideoNormToScreenNorm(nxV, nyV, vw, vh, containerW, containerH, mirrored);

    const tolScale = options?.toleranceScale ?? 1.0;
    const excludeHands = options?.excludeHands ?? [];
    const ignoreSkinGlobal = options?.ignoreSkin ?? true;
    const collectDebug = Boolean(options?.collectDebug);

    const findNearestAnchor = (nxVideo: number, nyVideo: number) => {
      let bestAnchor: { x: number; y: number } | undefined;
      let bestDist = 0.5;
      for (const hz of excludeHands) {
        const d = Math.hypot(nxVideo - hz.cx, nyVideo - hz.cy);
        if (d < bestDist) {
          bestDist = d;
          bestAnchor = mapToScreenNorm(hz.cx, hz.cy);
        }
      }
      return bestAnchor;
    };

    const sameColorProfiles =
      Math.abs(profiles[0].hsv.v - profiles[1].hsv.v) < 0.16 &&
      ((profiles[0].hsv.s < 0.22 && profiles[1].hsv.s < 0.22) ||
        (profiles[0].hsv.s >= 0.22 &&
          profiles[1].hsv.s >= 0.22 &&
          hueDistance(profiles[0].hsv.h, profiles[1].hsv.h) < 18));

    let blob0: BlobCandidate | undefined;
    let blob1: BlobCandidate | undefined;

    if (sameColorProfiles) {
      const skipSkin = ignoreSkinGlobal && !profiles[0].calibrated && !isLikelySkin(profiles[0].hsv);
      const top2 = this.findTopBlobs(
        data,
        profiles[0],
        tolScale,
        skipSkin,
        excludeHands,
        collectDebug ? 'S1' : null,
        debugPixels,
        mapToScreenNorm,
        2
      );
      blob0 = top2[0];
      blob1 = top2[1];
    } else {
      const skipSkin0 = ignoreSkinGlobal && !profiles[0].calibrated && !isLikelySkin(profiles[0].hsv);
      const skipSkin1 = ignoreSkinGlobal && !profiles[1].calibrated && !isLikelySkin(profiles[1].hsv);
      const list0 = this.findTopBlobs(
        data,
        profiles[0],
        tolScale,
        skipSkin0,
        excludeHands,
        collectDebug ? 'S1' : null,
        debugPixels,
        mapToScreenNorm,
        1
      );
      blob0 = list0[0];
      const list1 = this.findTopBlobs(
        data,
        profiles[1],
        tolScale,
        skipSkin1,
        excludeHands,
        collectDebug ? 'S2' : null,
        debugPixels,
        mapToScreenNorm,
        2
      );
      blob1 = blob0
        ? list1.find(
            (b) => Math.hypot(b.cx / this.w - blob0!.cx / this.w, b.cy / this.h - blob0!.cy / this.h) >= 0.08
          )
        : list1[0];
    }

    if (blob0) {
      const nxV = blob0.cx / this.w;
      const nyV = blob0.cy / this.h;
      const pt = mapToScreenNorm(nxV, nyV);
      const anchor = findNearestAnchor(nxV, nyV);
      tips[0] = {
        id: 'S1',
        found: true,
        x: pt.x,
        y: pt.y,
        anchorX: anchor?.x,
        anchorY: anchor?.y,
        area: blob0.count,
        confidence: Math.min(100, Math.round(45 + blob0.score * 0.6)),
        hex: profiles[0].hex,
      };
    }

    if (blob1) {
      const nxV = blob1.cx / this.w;
      const nyV = blob1.cy / this.h;
      const pt = mapToScreenNorm(nxV, nyV);
      const anchor = findNearestAnchor(nxV, nyV);
      tips[1] = {
        id: 'S2',
        found: true,
        x: pt.x,
        y: pt.y,
        anchorX: anchor?.x,
        anchorY: anchor?.y,
        area: blob1.count,
        confidence: Math.min(100, Math.round(45 + blob1.score * 0.6)),
        hex: profiles[1].hex,
      };
    }

    return { tips, debugPixels };
  }
}

/**
 * Zero-calibration Any-Stick Motion Tip Tracker.
 * Works with ANY 2 sticks, wooden chopsticks, pens, pencils, or drumsticks of ANY color!
 * Uses running-background subtraction + hand-body suppression to isolate the FAR TIP
 * of each stick extending out from your hand(s).
 */
export class MotionTipTracker {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private w = 160;
  private h = 120;
  private bgLuma: Float32Array;
  private motionMask: Uint8Array;
  private visited: Uint8Array;
  private queue: Int32Array;
  private initialized = false;
  private lastPositions: Record<'S1' | 'S2', { x: number; y: number; t: number } | null> = {
    S1: null,
    S2: null,
  };

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.w;
    this.canvas.height = this.h;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    const total = this.w * this.h;
    this.bgLuma = new Float32Array(total);
    this.motionMask = new Uint8Array(total);
    this.visited = new Uint8Array(total);
    this.queue = new Int32Array(total);
  }

  reset(): void {
    this.initialized = false;
    this.lastPositions.S1 = null;
    this.lastPositions.S2 = null;
  }

  detect(
    video: HTMLVideoElement,
    containerW: number,
    containerH: number,
    mirrored: boolean,
    nowMs: number,
    options?: {
      sensitivityScale?: number; // 0.55..1.6 (higher = picks up gentler stick movement)
      hands?: HandAnchorInfo[];
      ignoreHands?: boolean;
      collectDebug?: boolean;
      hexS1?: string;
      hexS2?: string;
    }
  ): { tips: [TrackedStickTip, TrackedStickTip]; debugPixels: StickDebugPixel[] } {
    const hexS1 = options?.hexS1 ?? '#22c55e';
    const hexS2 = options?.hexS2 ?? '#3b82f6';
    const tips: [TrackedStickTip, TrackedStickTip] = [
      { id: 'S1', found: false, x: 0, y: 0, area: 0, confidence: 0, hex: hexS1 },
      { id: 'S2', found: false, x: 0, y: 0, area: 0, confidence: 0, hex: hexS2 },
    ];
    const debugPixels: StickDebugPixel[] = [];

    if (!this.ctx || video.readyState < 2 || video.videoWidth === 0 || containerW === 0 || containerH === 0) {
      return { tips, debugPixels };
    }

    const W = this.w;
    const H = this.h;
    this.ctx.drawImage(video, 0, 0, W, H);
    const data = this.ctx.getImageData(0, 0, W, H).data;

    if (!this.initialized) {
      for (let i = 0; i < W * H; i++) {
        const p = i * 4;
        this.bgLuma[i] = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
      }
      this.initialized = true;
      return { tips, debugPixels };
    }

    const sens = options?.sensitivityScale ?? 1.0;
    // Lower threshold when sensitivityScale is higher so gentle stick taps register easily
    const diffThreshold = Math.max(12, Math.min(44, 24 / Math.sqrt(sens)));
    const hands = options?.hands ?? [];
    const ignoreHands = options?.ignoreHands ?? true;
    const collectDebug = Boolean(options?.collectDebug);
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const mapToScreenNorm = (nxV: number, nyV: number) =>
      mapVideoNormToScreenNorm(nxV, nyV, vw, vh, containerW, containerH, mirrored);

    const allExclude: HandExcludeZone[] = [];
    if (ignoreHands) {
      for (const hInfo of hands) {
        for (const c of hInfo.excludeCircles) allExclude.push(c);
      }
    }

    const mask = this.motionMask;
    const bg = this.bgLuma;
    mask.fill(0);

    for (let y = 0; y < H; y++) {
      const ny = y / H;
      const rowBase = y * W;
      for (let x = 0; x < W; x++) {
        const nx = x / W;
        const idx = rowBase + x;
        const p = idx * 4;
        const luma = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
        const diff = Math.abs(luma - bg[idx]);

        // Smooth adaptive background update (slow on foreground motion so stick tip stays hot)
        const alpha = diff > diffThreshold ? 0.04 : 0.18;
        bg[idx] += (luma - bg[idx]) * alpha;

        if (diff <= diffThreshold) continue;

        let inHand = false;
        for (let k = 0; k < allExclude.length; k++) {
          const hz = allExclude[k];
          if (Math.hypot((nx - hz.cx) * 1.33, ny - hz.cy) <= hz.r) {
            inHand = true;
            break;
          }
        }
        if (inHand) continue;

        mask[idx] = 1;
        if (collectDebug && x % 3 === 0 && y % 3 === 0 && debugOutSafe(debugPixels)) {
          const pt = mapToScreenNorm(nx, ny);
          debugPixels.push({ x: pt.x, y: pt.y, id: 'S1' });
        }
      }
    }

    // Connected components to filter camera grain and extract crisp moving stick clusters
    const visited = this.visited;
    visited.fill(0);
    const queue = this.queue;
    const clusters: Array<{
      cx: number;
      cy: number;
      count: number;
      pixels: Array<{ x: number; y: number }>;
    }> = [];

    for (let y = 0; y < H; y++) {
      const rowBase = y * W;
      for (let x = 0; x < W; x++) {
        const start = rowBase + x;
        if (mask[start] === 0 || visited[start] === 1) continue;

        let head = 0;
        let tail = 0;
        queue[tail++] = start;
        visited[start] = 1;

        let sumX = 0;
        let sumY = 0;
        const samplePts: Array<{ x: number; y: number }> = [];

        while (head < tail) {
          const cur = queue[head++];
          const cy = Math.floor(cur / W);
          const cx = cur - cy * W;
          sumX += cx;
          sumY += cy;
          if (tail % 3 === 0 && samplePts.length < 30) {
            samplePts.push({ x: cx / W, y: cy / H });
          }

          if (cx > 0 && mask[cur - 1] && !visited[cur - 1]) {
            visited[cur - 1] = 1;
            queue[tail++] = cur - 1;
          }
          if (cx + 1 < W && mask[cur + 1] && !visited[cur + 1]) {
            visited[cur + 1] = 1;
            queue[tail++] = cur + 1;
          }
          if (cy > 0 && mask[cur - W] && !visited[cur - W]) {
            visited[cur - W] = 1;
            queue[tail++] = cur - W;
          }
          if (cy + 1 < H && mask[cur + W] && !visited[cur + W]) {
            visited[cur + W] = 1;
            queue[tail++] = cur + W;
          }
        }

        const count = tail;
        if (count < 4 || count > 2400) continue;
        clusters.push({
          cx: sumX / W / count,
          cy: sumY / H / count,
          count,
          pixels: samplePts,
        });
      }
    }

    const assignTip = (
      id: 'S1' | 'S2',
      nxV: number,
      nyV: number,
      count: number,
      anchor?: { x: number; y: number }
    ) => {
      const pt = mapToScreenNorm(nxV, nyV);
      this.lastPositions[id] = { x: pt.x, y: pt.y, t: nowMs };
      const idx = id === 'S1' ? 0 : 1;
      tips[idx] = {
        id,
        found: true,
        x: pt.x,
        y: pt.y,
        anchorX: anchor?.x,
        anchorY: anchor?.y,
        area: count,
        confidence: Math.min(100, Math.round(40 + count * 0.9)),
        hex: id === 'S1' ? hexS1 : hexS2,
      };
    };

    // Strategy A: Hand-anchored farthest stick tip (never grabs wrist/body!)
    if (hands.length > 0 && clusters.length > 0) {
      const usedClusters = new Set<number>();
      for (let hi = 0; hi < Math.min(2, hands.length); hi++) {
        const hand = hands[hi];
        const tipId: 'S1' | 'S2' = hand.label === 'Left' ? 'S1' : 'S2';
        let bestClusterIdx = -1;
        let bestTip: { x: number; y: number; score: number; count: number } | null = null;

        for (let ci = 0; ci < clusters.length; ci++) {
          if (usedClusters.has(ci)) continue;
          const cl = clusters[ci];
          const distFromPalm = Math.hypot((cl.cx - hand.palmX) * 1.33, cl.cy - hand.palmY);
          // Only consider motion outside palm core and within realistic stick length
          if (distFromPalm < Math.max(0.06, hand.palmRadius * 1.25) || distFromPalm > 0.62) {
            continue;
          }
          // Find the single farthest sample pixel inside this cluster (the actual STICK TIP!)
          let farX = cl.cx;
          let farY = cl.cy;
          let maxDist = distFromPalm;
          for (const sp of cl.pixels) {
            const d = Math.hypot((sp.x - hand.palmX) * 1.33, sp.y - hand.palmY);
            if (d > maxDist && d <= 0.68) {
              maxDist = d;
              farX = sp.x;
              farY = sp.y;
            }
          }
          // Favor compact, clear moving stick tips extending farthest from grip
          const score = Math.min(cl.count, 160) * (0.65 + maxDist * 1.8);
          if (!bestTip || score > bestTip.score) {
            bestTip = { x: farX, y: farY, score, count: cl.count };
            bestClusterIdx = ci;
          }
        }

        if (bestTip && bestClusterIdx >= 0) {
          usedClusters.add(bestClusterIdx);
          const anchor = mapToScreenNorm(hand.palmX, hand.palmY);
          assignTip(tipId, bestTip.x, bestTip.y, bestTip.count, anchor);
        }
      }
    }

    // Strategy B: Fallback to top-2 distinct moving clusters if hands aren't matched (fast blur / solo stick)
    if (!tips[0].found && !tips[1].found && clusters.length > 0) {
      clusters.sort((a, b) => Math.min(b.count, 260) - Math.min(a.count, 260));
      const c0 = clusters[0];
      assignTip('S1', c0.cx, c0.cy, c0.count);
      const c1 = clusters.find(
        (c) => Math.hypot(c.cx - c0.cx, c.cy - c0.cy) >= 0.14 && c.count >= 6
      );
      if (c1) {
        assignTip('S2', c1.cx, c1.cy, c1.count);
      }
    } else if (tips[0].found !== tips[1].found && clusters.length >= 2) {
      // If one tip found via hand, check if there's a second strong distinct moving stick tip
      const existing = tips[0].found ? tips[0] : tips[1];
      const missingId: 'S1' | 'S2' = tips[0].found ? 'S2' : 'S1';
      for (const c of clusters) {
        const pt = mapToScreenNorm(c.cx, c.cy);
        if (Math.hypot(pt.x - existing.x, pt.y - existing.y) >= 0.16 && c.count >= 10) {
          assignTip(missingId, c.cx, c.cy, c.count);
          break;
        }
      }
    }

    // Keep previous locked spot briefly (150ms) so fast stops on keys/pads feel solid
    for (const id of ['S1', 'S2'] as const) {
      const idx = id === 'S1' ? 0 : 1;
      if (!tips[idx].found) {
        const prev = this.lastPositions[id];
        if (prev && nowMs - prev.t < 140) {
          tips[idx] = {
            ...tips[idx],
            found: true,
            x: prev.x,
            y: prev.y,
            confidence: 25,
          };
        }
      }
    }

    return { tips, debugPixels };
  }
}

function debugOutSafe(arr: StickDebugPixel[]): boolean {
  return arr.length < 220;
}
