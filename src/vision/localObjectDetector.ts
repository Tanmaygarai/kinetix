import { FilesetResolver, ObjectDetector, type Detection } from '@mediapipe/tasks-vision';
import { CDN_WASM_PATH, LOCAL_WASM_PATH } from '../config/defaults';

const LOCAL_OBJ_MODEL_PATH = '/mediapipe/efficientdet_lite0.tflite';
const CDN_OBJ_MODEL_PATH =
  'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite';

export interface LocalColorSwatch {
  name: string;
  hex: string;
}

export interface LocalDetectionBox {
  label: string;
  bengali: string;
  category: string;
  score: number;
  x: number; // normalized 0..1
  y: number;
  width: number;
  height: number;
  primaryColor: LocalColorSwatch;
}

export interface LocalScanResult {
  objectName: string;
  objectNameBengali: string;
  category: string;
  primaryColorName: string;
  primaryColorHex: string;
  secondaryColors: LocalColorSwatch[];
  material: string;
  confidence: 'high' | 'medium' | 'low';
  description: string;
  scannedAt: string;
  source: 'offline';
  boxes: LocalDetectionBox[];
}

// Common COCO labels mapped to natural Bengali names & categories
const COCO_META: Record<string, { bn: string; cat: string; mat: string }> = {
  person: { bn: 'মানুষ', cat: 'Person', mat: 'Organic' },
  bicycle: { bn: 'সাইকেল', cat: 'Vehicle', mat: 'Metal' },
  car: { bn: 'গাড়ি', cat: 'Vehicle', mat: 'Metal' },
  motorcycle: { bn: 'মোটরসাইকেল', cat: 'Vehicle', mat: 'Metal' },
  airplane: { bn: 'উড়োজাহাজ', cat: 'Vehicle', mat: 'Metal' },
  bus: { bn: 'বাস', cat: 'Vehicle', mat: 'Metal' },
  train: { bn: 'ট্রেন', cat: 'Vehicle', mat: 'Metal' },
  truck: { bn: 'ট্রাক', cat: 'Vehicle', mat: 'Metal' },
  boat: { bn: 'নৌকা', cat: 'Vehicle', mat: 'Wood / Metal' },
  bird: { bn: 'পাখি', cat: 'Animal', mat: 'Organic' },
  cat: { bn: 'বিড়াল', cat: 'Animal', mat: 'Fur' },
  dog: { bn: 'কুকুর', cat: 'Animal', mat: 'Fur' },
  backpack: { bn: 'ব্যাগপ্যাক', cat: 'Bag', mat: 'Fabric' },
  umbrella: { bn: 'ছাতা', cat: 'Accessory', mat: 'Fabric / Metal' },
  handbag: { bn: 'হ্যান্ডব্যাগ', cat: 'Bag', mat: 'Leather / Fabric' },
  tie: { bn: 'টাই', cat: 'Clothing', mat: 'Fabric' },
  suitcase: { bn: 'স্যুটকেস', cat: 'Bag', mat: 'Plastic / Fabric' },
  bottle: { bn: 'বোতল', cat: 'Drinkware', mat: 'Plastic / Metal' },
  'wine glass': { bn: 'গ্লাস', cat: 'Drinkware', mat: 'Glass' },
  cup: { bn: 'কাপ / মগ', cat: 'Drinkware', mat: 'Ceramic / Plastic' },
  fork: { bn: 'কাঁটাচামচ', cat: 'Kitchen', mat: 'Metal' },
  knife: { bn: 'ছুরি', cat: 'Kitchen', mat: 'Metal' },
  spoon: { bn: 'চামচ', cat: 'Kitchen', mat: 'Metal' },
  bowl: { bn: 'বাটি', cat: 'Kitchen', mat: 'Ceramic / Plastic' },
  banana: { bn: 'কলা', cat: 'Fruit', mat: 'Organic' },
  apple: { bn: 'আপেল', cat: 'Fruit', mat: 'Organic' },
  sandwich: { bn: 'স্যান্ডউইচ', cat: 'Food', mat: 'Organic' },
  orange: { bn: 'কমলালেবু', cat: 'Fruit', mat: 'Organic' },
  broccoli: { bn: 'ব্রকলি', cat: 'Food', mat: 'Organic' },
  carrot: { bn: 'গাজর', cat: 'Food', mat: 'Organic' },
  'hot dog': { bn: 'হট ডগ', cat: 'Food', mat: 'Organic' },
  pizza: { bn: 'পিৎজা', cat: 'Food', mat: 'Organic' },
  donut: { bn: 'ডোনাট', cat: 'Food', mat: 'Organic' },
  cake: { bn: 'কেক', cat: 'Food', mat: 'Organic' },
  chair: { bn: 'চেয়ার', cat: 'Furniture', mat: 'Wood / Plastic' },
  couch: { bn: 'সোফা', cat: 'Furniture', mat: 'Fabric / Wood' },
  'potted plant': { bn: 'টবের গাছ', cat: 'Plant', mat: 'Organic / Ceramic' },
  bed: { bn: 'বিছানা', cat: 'Furniture', mat: 'Wood / Fabric' },
  'dining table': { bn: 'টেবিল', cat: 'Furniture', mat: 'Wood' },
  toilet: { bn: 'টয়লেট', cat: 'Home', mat: 'Ceramic' },
  tv: { bn: 'টিভি / মনিটর', cat: 'Electronics', mat: 'Plastic / Glass' },
  laptop: { bn: 'ল্যাপটপ', cat: 'Electronics', mat: 'Metal / Plastic' },
  mouse: { bn: 'মাউস', cat: 'Electronics', mat: 'Plastic' },
  remote: { bn: 'রিমোট', cat: 'Electronics', mat: 'Plastic' },
  keyboard: { bn: 'কিবোর্ড', cat: 'Electronics', mat: 'Plastic' },
  'cell phone': { bn: 'মোবাইল ফোন', cat: 'Electronics', mat: 'Glass / Metal' },
  microwave: { bn: 'মাইক্রোওয়েভ', cat: 'Appliance', mat: 'Metal / Glass' },
  oven: { bn: 'ওভেন', cat: 'Appliance', mat: 'Metal / Glass' },
  toaster: { bn: 'টোস্টার', cat: 'Appliance', mat: 'Metal / Plastic' },
  sink: { bn: 'সিঙ্ক', cat: 'Home', mat: 'Metal / Ceramic' },
  refrigerator: { bn: 'ফ্রিজ', cat: 'Appliance', mat: 'Metal' },
  book: { bn: 'বই', cat: 'Stationery', mat: 'Paper' },
  clock: { bn: 'ঘড়ি', cat: 'Accessory', mat: 'Plastic / Glass' },
  vase: { bn: 'ফুলদানি', cat: 'Decor', mat: 'Ceramic / Glass' },
  scissors: { bn: 'কাঁচি', cat: 'Tool', mat: 'Metal / Plastic' },
  'teddy bear': { bn: 'টেডি বিয়ার', cat: 'Toy', mat: 'Fabric' },
  'hair drier': { bn: 'হেয়ার ড্রায়ার', cat: 'Appliance', mat: 'Plastic' },
  toothbrush: { bn: 'টুথব্রাশ', cat: 'Personal Care', mat: 'Plastic' },
  'sports ball': { bn: 'বল', cat: 'Sports', mat: 'Rubber / Leather' },
  'baseball bat': { bn: 'ব্যাট', cat: 'Sports', mat: 'Wood / Metal' },
  'tennis racket': { bn: 'র‍্যাকেট', cat: 'Sports', mat: 'Graphite / Plastic' },
};

function titleCase(text: string): string {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h *= 60;
  }

  return [h, s * 100, l * 100];
}

export function classifyColorName(r: number, g: number, b: number): string {
  const [h, s, l] = rgbToHsl(r, g, b);

  if (l <= 11) return 'Jet Black';
  if (l >= 93 && s < 22) return 'Pure White';
  if (l >= 82 && s < 16) return 'Off White';
  if (s < 11) {
    if (l < 28) return 'Charcoal Gray';
    if (l < 52) return 'Dark Gray';
    if (l < 72) return 'Slate Gray';
    return 'Silver Gray';
  }

  if (h < 12 || h >= 346) {
    if (l < 28) return 'Dark Maroon';
    if (l < 44) return 'Maroon Red';
    if (l > 72) return 'Rose Pink';
    return s > 60 ? 'Crimson Red' : 'Muted Red';
  }
  if (h < 32) {
    if (l < 32) return 'Dark Brown';
    if (l < 52 && s < 55) return 'Brown';
    if (l > 74) return 'Peach / Beige';
    return 'Orange';
  }
  if (h < 50) {
    if (l < 38) return 'Olive Brown';
    if (l > 76) return 'Cream Yellow';
    return s > 58 ? 'Warm Yellow' : 'Tan / Gold';
  }
  if (h < 72) {
    if (l < 40) return 'Olive Green';
    return 'Yellow Green';
  }
  if (h < 155) {
    if (l < 28) return 'Forest Green';
    if (l > 72) return 'Mint Green';
    return s > 55 ? 'Emerald Green' : 'Sage Green';
  }
  if (h < 192) {
    if (l < 32) return 'Dark Teal';
    if (l > 72) return 'Aqua Cyan';
    return 'Teal / Cyan';
  }
  if (h < 225) {
    if (l < 28) return 'Navy Blue';
    if (l > 68) return 'Sky Blue';
    return 'Blue';
  }
  if (h < 258) {
    if (l < 30) return 'Deep Indigo';
    if (l > 70) return 'Periwinkle Blue';
    return 'Royal Blue';
  }
  if (h < 292) {
    if (l < 32) return 'Deep Purple';
    if (l > 72) return 'Lavender';
    return 'Purple';
  }
  if (h < 346) {
    if (l < 34) return 'Dark Plum';
    if (l > 72) return 'Light Pink';
    return 'Magenta Pink';
  }
  return 'Neutral';
}

const sampleCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
const sampleCtx = sampleCanvas?.getContext('2d', { willReadFrequently: true }) ?? null;

/**
 * Extract dominant & secondary perceptual colors from a normalized region of a video or image.
 */
export function extractRegionColors(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  region?: { x: number; y: number; width: number; height: number }
): { primary: LocalColorSwatch; secondary: LocalColorSwatch[] } {
  const fallback: LocalColorSwatch = { name: 'Neutral', hex: '#64748b' };
  if (!sampleCanvas || !sampleCtx) return { primary: fallback, secondary: [] };

  const sw =
    source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
      ? source.naturalWidth
      : source.width;
  const sh =
    source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
      ? source.naturalHeight
      : source.height;

  if (sw < 2 || sh < 2) return { primary: fallback, secondary: [] };

  const rx = region ? Math.max(0, Math.min(0.95, region.x)) : 0.35;
  const ry = region ? Math.max(0, Math.min(0.95, region.y)) : 0.35;
  const rw = region ? Math.max(0.05, Math.min(1 - rx, region.width)) : 0.3;
  const rh = region ? Math.max(0.05, Math.min(1 - ry, region.height)) : 0.3;

  // Shrink slightly inside bounding box to avoid background edge bleed
  const sx = (rx + rw * 0.15) * sw;
  const sy = (ry + rh * 0.15) * sh;
  const boxW = Math.max(4, rw * 0.7 * sw);
  const boxH = Math.max(4, rh * 0.7 * sh);

  sampleCanvas.width = 28;
  sampleCanvas.height = 28;
  sampleCtx.drawImage(source, sx, sy, boxW, boxH, 0, 0, 28, 28);
  const data = sampleCtx.getImageData(0, 0, 28, 28).data;

  // Quantize into 24-unit buckets to find dominant colors reliably
  const buckets = new Map<string, { count: number; r: number; g: number; b: number; name: string }>();
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const name = classifyColorName(r, g, b);
    const existing = buckets.get(name);
    if (existing) {
      existing.count += 1;
      existing.r += r;
      existing.g += g;
      existing.b += b;
    } else {
      buckets.set(name, { count: 1, r, g, b, name });
    }
  }

  const sorted = Array.from(buckets.values()).sort((a, b) => b.count - a.count);
  if (sorted.length === 0) return { primary: fallback, secondary: [] };

  const toSwatch = (b: { count: number; r: number; g: number; b: number; name: string }): LocalColorSwatch => ({
    name: b.name,
    hex: rgbToHex(b.r / b.count, b.g / b.count, b.b / b.count),
  });

  const primary = toSwatch(sorted[0]);
  const secondary = sorted
    .slice(1, 4)
    .filter((b) => b.count >= 40)
    .map(toSwatch);

  return { primary, secondary };
}

class LocalObjectDetectorService {
  private detector: ObjectDetector | null = null;
  private loadingPromise: Promise<ObjectDetector> | null = null;

  async ensureLoaded(): Promise<ObjectDetector> {
    if (this.detector) return this.detector;
    if (this.loadingPromise) return this.loadingPromise;

    this.loadingPromise = (async () => {
      let vision;
      try {
        vision = await FilesetResolver.forVisionTasks(LOCAL_WASM_PATH);
      } catch {
        vision = await FilesetResolver.forVisionTasks(CDN_WASM_PATH);
      }

      try {
        this.detector = await ObjectDetector.createFromOptions(vision, {
          baseOptions: { modelAssetPath: LOCAL_OBJ_MODEL_PATH, delegate: 'CPU' },
          runningMode: 'IMAGE',
          scoreThreshold: 0.34,
          maxResults: 4,
        });
      } catch {
        this.detector = await ObjectDetector.createFromOptions(vision, {
          baseOptions: { modelAssetPath: CDN_OBJ_MODEL_PATH, delegate: 'CPU' },
          runningMode: 'IMAGE',
          scoreThreshold: 0.34,
          maxResults: 4,
        });
      }

      return this.detector;
    })();

    try {
      return await this.loadingPromise;
    } finally {
      if (!this.detector) {
        this.loadingPromise = null;
      }
    }
  }

  async detect(
    source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
    language: 'banglish' | 'bn' | 'en'
  ): Promise<LocalScanResult> {
    const detector = await this.ensureLoaded();

    const sw =
      source instanceof HTMLVideoElement
        ? source.videoWidth
        : source instanceof HTMLImageElement
        ? source.naturalWidth
        : source.width;
    const sh =
      source instanceof HTMLVideoElement
        ? source.videoHeight
        : source instanceof HTMLImageElement
        ? source.naturalHeight
        : source.height;

    const raw = detector.detect(source);
    const detections: Detection[] = raw.detections ?? [];

    const boxes: LocalDetectionBox[] = detections
      .map((d) => {
        const cat = d.categories?.[0];
        const bbox = d.boundingBox;
        if (!cat || !bbox || sw <= 0 || sh <= 0) return null;
        const key = (cat.categoryName || 'object').toLowerCase();
        const meta = COCO_META[key] ?? { bn: titleCase(key), cat: 'General', mat: 'Mixed' };
        const normBox = {
          x: Math.max(0, Math.min(1, bbox.originX / sw)),
          y: Math.max(0, Math.min(1, bbox.originY / sh)),
          width: Math.max(0.04, Math.min(1, bbox.width / sw)),
          height: Math.max(0.04, Math.min(1, bbox.height / sh)),
        };
        const { primary } = extractRegionColors(source, normBox);
        return {
          label: titleCase(key),
          bengali: meta.bn,
          category: meta.cat,
          score: cat.score ?? 0,
          ...normBox,
          primaryColor: primary,
        };
      })
      .filter((x): x is LocalDetectionBox => x !== null)
      .sort((a, b) => {
        // Prefer objects closer to center reticle weighted by score
        const caDist = Math.hypot(a.x + a.width / 2 - 0.5, a.y + a.height / 2 - 0.5);
        const cbDist = Math.hypot(b.x + b.width / 2 - 0.5, b.y + b.height / 2 - 0.5);
        return (b.score - cbDist * 0.35) - (a.score - caDist * 0.35);
      });

    if (boxes.length > 0) {
      const top = boxes[0];
      const metaKey = top.label.toLowerCase();
      const meta = COCO_META[metaKey] ?? { bn: top.bengali, cat: top.category, mat: 'Mixed' };
      const colors = extractRegionColors(source, {
        x: top.x,
        y: top.y,
        width: top.width,
        height: top.height,
      });
      const confidence: 'high' | 'medium' | 'low' =
        top.score >= 0.65 ? 'high' : top.score >= 0.45 ? 'medium' : 'low';
      const pct = Math.round(top.score * 100);

      const description =
        language === 'bn'
          ? `অফলাইন ডিটেক্টর এটিকে "${meta.bn}" (${pct}%) হিসেবে শনাক্ত করেছে। প্রধান রং ${colors.primary.name}।`
          : language === 'en'
          ? `Offline model detected a ${top.label} (${pct}% confidence) with ${colors.primary.name.toLowerCase()} tones.`
          : `Offline mode-e eta "${top.label}" (${pct}%) hisabe dhoreche. Main color holo ${colors.primary.name}.`;

      return {
        objectName: top.label,
        objectNameBengali: meta.bn,
        category: meta.cat,
        primaryColorName: colors.primary.name,
        primaryColorHex: colors.primary.hex,
        secondaryColors: colors.secondary,
        material: meta.mat,
        confidence,
        description,
        scannedAt: new Date().toISOString(),
        source: 'offline',
        boxes,
      };
    }

    // No known COCO object in frame -> still report real dominant & secondary colors cleanly!
    const centerColors = extractRegionColors(source);
    const description =
      language === 'bn'
        ? `নির্দিষ্ট বস্তু শনাক্ত হয়নি, তবে কেন্দ্রের প্রধান রং হলো ${centerColors.primary.name} (${centerColors.primary.hex})।`
        : language === 'en'
        ? `No standard object matched offline. Center area color is ${centerColors.primary.name} (${centerColors.primary.hex}).`
        : `Offline list-e exact object paini, kintu center color holo ${centerColors.primary.name} (${centerColors.primary.hex}).`;

    return {
      objectName: `${centerColors.primary.name} Surface`,
      objectNameBengali: `${centerColors.primary.name} রঙের বস্তু`,
      category: 'Color Scan',
      primaryColorName: centerColors.primary.name,
      primaryColorHex: centerColors.primary.hex,
      secondaryColors: centerColors.secondary,
      material: 'Surface',
      confidence: 'low',
      description,
      scannedAt: new Date().toISOString(),
      source: 'offline',
      boxes: [],
    };
  }

  dispose(): void {
    try {
      this.detector?.close();
    } catch {
      // Ignore close errors
    }
    this.detector = null;
    this.loadingPromise = null;
  }
}

export const localObjectDetector = new LocalObjectDetectorService();
