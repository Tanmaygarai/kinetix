/**
 * Fast, indoor-light-friendly dual Color-Tip Stick Tracker (V3).
 * - Tolerates low indoor saturation & fast swinging motion blur.
 * - Uses small palm-core exclusion zones (never deletes a pen tip held in hand).
 * - Supports live debug overlay so users can immediately see matched tip pixels.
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

export interface StickDebugPixel {
  x: number; // normalized 0..1 screen coords
  y: number;
  id: 'S1' | 'S2';
}

const STORAGE_KEY = 'kinetix_stick_profiles_v3';

// High-contrast, skin-free default colors (Neon Green & Bright Blue)
export const DEFAULT_STICK_PROFILES: [StickProfile, StickProfile] = [
  {
    id: 'S1',
    label: 'Stick 1',
    hex: '#22c55e',
    hsv: { h: 132, s: 0.58, v: 0.65 },
    hueTol: 26,
    minSat: 0.28,
    minVal: 0.24,
  },
  {
    id: 'S2',
    label: 'Stick 2',
    hex: '#3b82f6',
    hsv: { h: 212, s: 0.62, v: 0.7 },
    hueTol: 26,
    minSat: 0.28,
    minVal: 0.24,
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

interface BlobCandidate {
  cx: number;
  cy: number;
  count: number;
  score: number;
}

export class ColorStickTracker {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private w = 128;
  private h = 96;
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
   * Samples a 5x5 patch at normalized screen coords (nx, ny) aligned with object-cover framing.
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

    const rx = Math.max(0, sx - 2);
    const ry = Math.max(0, sy - 2);
    const rw = Math.min(5, this.w - rx);
    const rh = Math.min(5, this.h - ry);
    const d = this.ctx.getImageData(rx, ry, rw, rh).data;

    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;
    for (let i = 0; i < d.length; i += 4) {
      rSum += d[i];
      gSum += d[i + 1];
      bSum += d[i + 2];
      count++;
    }
    if (count === 0) return null;
    const r = rSum / count;
    const g = gSum / count;
    const b = bSum / count;
    return { hsv: rgbToHsv(r, g, b), hex: rgbToHex(r, g, b) };
  }

  private findBestBlob(
    data: Uint8ClampedArray,
    profile: StickProfile,
    toleranceScale: number,
    ignoreSkin: boolean,
    excludeHands: HandExcludeZone[],
    avoidNorm: { x: number; y: number } | undefined,
    collectDebugId: 'S1' | 'S2' | null,
    debugOut: StickDebugPixel[],
    mapToScreenNorm: (nxV: number, nyV: number) => { x: number; y: number }
  ): BlobCandidate | null {
    const W = this.w;
    const H = this.h;
    const mask = this.mask;
    const visited = this.visited;
    mask.fill(0);
    visited.fill(0);

    const effTol = Math.max(12, Math.min(50, profile.hueTol * toleranceScale));
    const isGrayishTarget = profile.hsv.s < 0.22;
    const effMinSat = isGrayishTarget
      ? 0
      : Math.max(0.14, Math.min(0.68, profile.minSat / Math.sqrt(toleranceScale)));
    const effMinVal = Math.max(0.14, Math.min(0.65, profile.minVal / Math.sqrt(toleranceScale)));

    for (let y = 0; y < H; y++) {
      const ny = y / H;
      const rowBase = y * W;
      for (let x = 0; x < W; x++) {
        const nx = x / W;

        let inHand = false;
        for (let hIdx = 0; hIdx < excludeHands.length; hIdx++) {
          const hz = excludeHands[hIdx];
          // Square-normalized aspect check matching real pixel shape
          if (Math.hypot((nx - hz.cx) * 1.33, ny - hz.cy) <= hz.r) {
            inHand = true;
            break;
          }
        }
        if (inHand) continue;

        const idx = rowBase + x;
        const p = idx * 4;
        const hsv = rgbToHsv(data[p], data[p + 1], data[p + 2]);
        if (hsv.v < effMinVal) continue;

        if (isGrayishTarget) {
          // Allow bright white/silver pen tips or flashlights
          if (hsv.s > 0.28 || Math.abs(hsv.v - profile.hsv.v) > 0.26 * toleranceScale) continue;
        } else {
          if (hsv.s < effMinSat) continue;
          if (ignoreSkin && isLikelySkin(hsv)) continue;
          if (hueDistance(hsv.h, profile.hsv.h) > effTol) continue;
        }

        mask[idx] = 1;
        if (collectDebugId && (x % 2 === 0 && y % 2 === 0) && debugOut.length < 220) {
          const pt = mapToScreenNorm(nx, ny);
          debugOut.push({ x: pt.x, y: pt.y, id: collectDebugId });
        }
      }
    }

    // Connected-component clustering (motion-blur & small-tip friendly)
    let best: BlobCandidate | null = null;
    const queue = this.queue;
    const minArea = 3;
    const maxArea = 1300;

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

        const cx = sumX / count;
        const cy = sumY / count;
        if (avoidNorm) {
          const dist = Math.hypot(cx / W - avoidNorm.x, cy / H - avoidNorm.y);
          if (dist < 0.06) continue;
        }

        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        const fillRatio = count / Math.max(1, bw * bh);
        const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));
        if (aspect > 8.0 || fillRatio < 0.12) continue;

        // Sweet spot favors compact pen/stick tips over giant walls
        const sizeQuality = count <= 260 ? 1.0 : Math.max(0.35, 1 - (count - 260) / 1100);
        const score = count * (0.4 + fillRatio) * sizeQuality;
        if (!best || score > best.score) {
          best = { cx, cy, count, score };
        }
      }
    }

    return best;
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
    const scale = Math.max(containerW / vw, containerH / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    const dx = (containerW - dw) / 2;
    const dy = (containerH - dh) / 2;

    const mapToScreenNorm = (nxVideo: number, nyVideo: number) => {
      const sx = dx + nxVideo * vw * scale;
      const sy = dy + nyVideo * vh * scale;
      const nxRaw = sx / containerW;
      const nx = mirrored ? 1 - nxRaw : nxRaw;
      const ny = sy / containerH;
      return { x: Math.max(0, Math.min(1, nx)), y: Math.max(0, Math.min(1, ny)) };
    };

    const tolScale = options?.toleranceScale ?? 1.0;
    const excludeHands = options?.excludeHands ?? [];
    const ignoreSkinGlobal = options?.ignoreSkin ?? true;
    const collectDebug = Boolean(options?.collectDebug);

    const s1Skin = isLikelySkin(profiles[0].hsv);
    const s2Skin = isLikelySkin(profiles[1].hsv);

    const blob0 = this.findBestBlob(
      data,
      profiles[0],
      tolScale,
      ignoreSkinGlobal && !s1Skin,
      excludeHands,
      undefined,
      collectDebug ? 'S1' : null,
      debugPixels,
      mapToScreenNorm
    );
    const avoid = blob0 ? { x: blob0.cx / this.w, y: blob0.cy / this.h } : undefined;
    const blob1 = this.findBestBlob(
      data,
      profiles[1],
      tolScale,
      ignoreSkinGlobal && !s2Skin,
      excludeHands,
      avoid,
      collectDebug ? 'S2' : null,
      debugPixels,
      mapToScreenNorm
    );

    const findNearestHandAnchor = (nxVideo: number, nyVideo: number) => {
      let bestAnchor: { x: number; y: number } | undefined;
      let bestDist = 0.45;
      for (const hz of excludeHands) {
        const d = Math.hypot(nxVideo - hz.cx, nyVideo - hz.cy);
        if (d < bestDist) {
          bestDist = d;
          bestAnchor = mapToScreenNorm(hz.cx, hz.cy);
        }
      }
      return bestAnchor;
    };

    if (blob0) {
      const nxV = blob0.cx / this.w;
      const nyV = blob0.cy / this.h;
      const pt = mapToScreenNorm(nxV, nyV);
      const anchor = findNearestHandAnchor(nxV, nyV);
      tips[0] = {
        id: 'S1',
        found: true,
        x: pt.x,
        y: pt.y,
        anchorX: anchor?.x,
        anchorY: anchor?.y,
        area: blob0.count,
        confidence: Math.min(100, Math.round(40 + blob0.score)),
        hex: profiles[0].hex,
      };
    }

    if (blob1) {
      const nxV = blob1.cx / this.w;
      const nyV = blob1.cy / this.h;
      const pt = mapToScreenNorm(nxV, nyV);
      const anchor = findNearestHandAnchor(nxV, nyV);
      tips[1] = {
        id: 'S2',
        found: true,
        x: pt.x,
        y: pt.y,
        anchorX: anchor?.x,
        anchorY: anchor?.y,
        area: blob1.count,
        confidence: Math.min(100, Math.round(40 + blob1.score)),
        hex: profiles[1].hex,
      };
    }

    return { tips, debugPixels };
  }
}
