/**
 * Lightweight browser-local dual color-tip stick / drumstick tracker.
 * Runs at 60 FPS by sampling a compact 160x120 frame from the live webcam
 * and tracking the HSV centroids of two bright pen/stick tips (S1 & S2).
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
  area: number;
  hex: string;
}

const STORAGE_KEY = 'kinetix_stick_profiles_v1';

export const DEFAULT_STICK_PROFILES: [StickProfile, StickProfile] = [
  {
    id: 'S1',
    label: 'Stick 1',
    hex: '#22c55e',
    hsv: { h: 135, s: 0.72, v: 0.72 },
    hueTol: 28,
    minSat: 0.38,
    minVal: 0.28,
  },
  {
    id: 'S2',
    label: 'Stick 2',
    hex: '#f43f5e',
    hsv: { h: 350, s: 0.75, v: 0.8 },
    hueTol: 24,
    minSat: 0.42,
    minVal: 0.28,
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

export function loadStickProfiles(): [StickProfile, StickProfile] {
  if (typeof window === 'undefined') return [...DEFAULT_STICK_PROFILES] as [StickProfile, StickProfile];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [...DEFAULT_STICK_PROFILES] as [StickProfile, StickProfile];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length === 2 && parsed[0]?.hsv && parsed[1]?.hsv) {
      return [parsed[0], parsed[1]];
    }
  } catch {
    // ignore storage errors
  }
  return [...DEFAULT_STICK_PROFILES] as [StickProfile, StickProfile];
}

export function saveStickProfiles(profiles: [StickProfile, StickProfile]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profiles));
  } catch {
    // ignore storage errors
  }
}

export class ColorStickTracker {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private w = 160;
  private h = 120;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.w;
    this.canvas.height = this.h;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
  }

  /**
   * Captures a small patch around normalized screen coords (nx, ny) to calibrate a stick tip.
   * Respects object-cover framing of the webcam inside the container (containerW x containerH).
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

    const img = this.ctx.getImageData(
      Math.max(0, sx - 2),
      Math.max(0, sy - 2),
      Math.min(5, this.w - Math.max(0, sx - 2)),
      Math.min(5, this.h - Math.max(0, sy - 2))
    );
    const d = img.data;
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

  /**
   * Detects both stick tip centroids inside the live webcam frame.
   * Returns screen-normalized coordinates aligned with object-cover viewport rendering.
   */
  detect(
    video: HTMLVideoElement,
    profiles: [StickProfile, StickProfile],
    containerW: number,
    containerH: number,
    mirrored: boolean
  ): [TrackedStickTip, TrackedStickTip] {
    const empty: [TrackedStickTip, TrackedStickTip] = [
      { id: 'S1', found: false, x: 0, y: 0, area: 0, hex: profiles[0].hex },
      { id: 'S2', found: false, x: 0, y: 0, area: 0, hex: profiles[1].hex },
    ];
    if (!this.ctx || video.readyState < 2 || video.videoWidth === 0 || containerW === 0 || containerH === 0) {
      return empty;
    }

    this.ctx.drawImage(video, 0, 0, this.w, this.h);
    const data = this.ctx.getImageData(0, 0, this.w, this.h).data;

    let sumX0 = 0; let sumY0 = 0; let w0 = 0; let c0 = 0;
    let sumX1 = 0; let sumY1 = 0; let w1 = 0; let c1 = 0;

    const p0 = profiles[0];
    const p1 = profiles[1];

    // Step by 2 pixels horizontally/vertically for ultra-low CPU cost
    for (let y = 0; y < this.h; y += 2) {
      const rowOffset = y * this.w * 4;
      for (let x = 0; x < this.w; x += 2) {
        const i = rowOffset + x * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const hsv = rgbToHsv(r, g, b);

        // Match Stick 1
        const d0 = hueDistance(hsv.h, p0.hsv.h);
        const m0 = hsv.s >= p0.minSat && hsv.v >= p0.minVal && d0 <= p0.hueTol;

        // Match Stick 2
        const d1 = hueDistance(hsv.h, p1.hsv.h);
        const m1 = hsv.s >= p1.minSat && hsv.v >= p1.minVal && d1 <= p1.hueTol;

        if (m0 && (!m1 || d0 <= d1)) {
          const weight = (1 - d0 / (p0.hueTol + 1)) * hsv.s * hsv.v;
          sumX0 += x * weight;
          sumY0 += y * weight;
          w0 += weight;
          c0++;
        } else if (m1) {
          const weight = (1 - d1 / (p1.hueTol + 1)) * hsv.s * hsv.v;
          sumX1 += x * weight;
          sumY1 += y * weight;
          w1 += weight;
          c1++;
        }
      }
    }

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const scale = Math.max(containerW / vw, containerH / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    const dx = (containerW - dw) / 2;
    const dy = (containerH - dh) / 2;

    const mapToScreenNorm = (cx: number, cy: number) => {
      const vx = (cx / this.w) * vw;
      const vy = (cy / this.h) * vh;
      const sx = dx + vx * scale;
      const sy = dy + vy * scale;
      const nxRaw = sx / containerW;
      const nx = mirrored ? 1 - nxRaw : nxRaw;
      const ny = sy / containerH;
      return { x: Math.max(0, Math.min(1, nx)), y: Math.max(0, Math.min(1, ny)) };
    };

    if (c0 >= 4 && w0 > 0) {
      const pt = mapToScreenNorm(sumX0 / w0, sumY0 / w0);
      empty[0] = { id: 'S1', found: true, x: pt.x, y: pt.y, area: c0, hex: p0.hex };
    }
    if (c1 >= 4 && w1 > 0) {
      const pt = mapToScreenNorm(sumX1 / w1, sumY1 / w1);
      empty[1] = { id: 'S2', found: true, x: pt.x, y: pt.y, area: c1, hex: p1.hex };
    }

    return empty;
  }
}
