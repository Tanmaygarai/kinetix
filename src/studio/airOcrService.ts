import { createWorker, type Worker } from 'tesseract.js';
import { solveAirMath, type MathSolution } from './airMathSolver';

export interface OcrStrokeLike {
  points: Array<{ x: number; y: number }>;
  width: number;
  kind?: string;
}

export interface AirOcrResult {
  text: string;
  confidence: number;
  math: MathSolution | null;
}

class AirOcrService {
  private worker: Worker | null = null;
  private initPromise: Promise<Worker> | null = null;

  private async ensureWorker(): Promise<Worker> {
    if (this.worker) return this.worker;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const worker = await createWorker('eng');
      this.worker = worker;
      return worker;
    })();

    try {
      return await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      throw err;
    }
  }

  /**
   * Renders only the clean ink strokes onto a padded white canvas in thick black ink
   * for dramatically higher OCR accuracy than scanning raw webcam footage.
   */
  private renderStrokesToCanvas(
    strokes: OcrStrokeLike[],
    refW: number,
    refH: number
  ): HTMLCanvasElement | null {
    const drawable = strokes.filter((s) => s.points.length >= 1 && s.kind !== 'laser');
    if (drawable.length === 0) return null;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const s of drawable) {
      for (const p of s.points) {
        const px = p.x * refW;
        const py = p.y * refH;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
    }

    if (!Number.isFinite(minX)) return null;

    const pad = 42;
    const rawW = Math.max(40, maxX - minX);
    const rawH = Math.max(40, maxY - minY);
    const scale = Math.min(2.6, Math.max(1.2, 680 / Math.max(rawW, rawH)));

    const canvas = document.createElement('canvas');
    canvas.width = Math.min(1280, Math.round((rawW + pad * 2) * scale));
    canvas.height = Math.min(720, Math.round((rawH + pad * 2) * scale));

    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = '#000000';
    ctx.fillStyle = '#000000';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const s of drawable) {
      const lw = Math.max(5, s.width * scale * 1.15);
      ctx.lineWidth = lw;
      const pts = s.points.map((p) => ({
        x: (p.x * refW - minX + pad) * scale,
        y: (p.y * refH - minY + pad) * scale,
      }));
      ctx.beginPath();
      if (pts.length === 1) {
        ctx.arc(pts[0].x, pts[0].y, lw * 0.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length - 1; i++) {
          const mx = (pts[i].x + pts[i + 1].x) * 0.5;
          const my = (pts[i].y + pts[i + 1].y) * 0.5;
          ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
        }
        const last = pts[pts.length - 1];
        ctx.lineTo(last.x, last.y);
        ctx.stroke();
      }
    }

    return canvas;
  }

  async recognize(
    strokes: OcrStrokeLike[],
    refW: number,
    refH: number
  ): Promise<AirOcrResult> {
    const canvas = this.renderStrokesToCanvas(strokes, refW, refH);
    if (!canvas) {
      return { text: '', confidence: 0, math: null };
    }

    const worker = await this.ensureWorker();
    const { data } = await worker.recognize(canvas);
    const cleaned = (data.text || '').replace(/\s+/g, ' ').trim();
    const math = solveAirMath(cleaned);

    return {
      text: cleaned,
      confidence: Math.round(data.confidence || 0),
      math,
    };
  }

  async terminate(): Promise<void> {
    if (this.worker) {
      await this.worker.terminate();
      this.worker = null;
      this.initPromise = null;
    }
  }
}

export const airOcrService = new AirOcrService();
