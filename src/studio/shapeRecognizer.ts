export interface ShapePoint {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
}

export type RecognizedShapeKind = 'line' | 'circle' | 'rectangle' | 'triangle' | 'arrow';

export interface SnappedShapeResult {
  kind: RecognizedShapeKind;
  label: string;
  points: ShapePoint[];
}

function dist(a: ShapePoint, b: ShapePoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function pathLength(pts: ShapePoint[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += dist(pts[i - 1], pts[i]);
  }
  return len;
}

function getBounds(pts: ShapePoint[]) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    w: Math.max(1e-5, maxX - minX),
    h: Math.max(1e-5, maxY - minY),
    cx: (minX + maxX) * 0.5,
    cy: (minY + maxY) * 0.5,
  };
}

function rdpSimplify(pts: ShapePoint[], epsilon: number): ShapePoint[] {
  if (pts.length <= 2) return pts.slice();
  const start = pts[0];
  const end = pts[pts.length - 1];
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lenSq = dx * dx + dy * dy;

  let maxD = -1;
  let index = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    let d: number;
    if (lenSq < 1e-10) {
      d = dist(pts[i], start);
    } else {
      const t = Math.max(0, Math.min(1, ((pts[i].x - start.x) * dx + (pts[i].y - start.y) * dy) / lenSq));
      const projX = start.x + t * dx;
      const projY = start.y + t * dy;
      d = Math.hypot(pts[i].x - projX, pts[i].y - projY);
    }
    if (d > maxD) {
      maxD = d;
      index = i;
    }
  }

  if (maxD > epsilon) {
    const left = rdpSimplify(pts.slice(0, index + 1), epsilon);
    const right = rdpSimplify(pts.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [start, end];
}

function buildEllipsePoints(cx: number, cy: number, rx: number, ry: number, segments = 48): ShapePoint[] {
  const out: ShapePoint[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    out.push({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry });
  }
  return out;
}

/**
 * Geometric auto-shape snapper for Air Writing strokes.
 * Leaves handwritten letters untouched and only snaps clear lines, arrows,
 * circles/ellipses, triangles, and rectangles/squares.
 */
export function recognizeAndSnapShape(
  rawPts: ShapePoint[],
  aspectRatio = 1.33
): SnappedShapeResult | null {
  if (rawPts.length < 8) return null;

  // Work in aspect-corrected space so circles aren't distorted on 16:9 / 4:3 canvases
  const pts = rawPts.map((p) => ({ x: p.x * aspectRatio, y: p.y }));
  const totalLen = pathLength(pts);
  if (totalLen < 0.14) return null;

  const bounds = getBounds(pts);
  const diag = Math.hypot(bounds.w, bounds.h);
  if (diag < 0.08) return null;

  const startEnd = dist(pts[0], pts[pts.length - 1]);
  const straightness = startEnd / totalLen;

  const toNorm = (p: ShapePoint): ShapePoint => ({ x: p.x / aspectRatio, y: p.y });

  // 1. Clean straight line (high endpoint/path ratio)
  if (straightness >= 0.91 && totalLen >= 0.18) {
    const p0 = toNorm(pts[0]);
    const p1 = toNorm(pts[pts.length - 1]);
    return { kind: 'line', label: 'Line', points: [p0, p1] };
  }

  // 2. Closed shapes (start & end close relative to bounding size)
  const isClosed = startEnd <= Math.max(0.11, diag * 0.34);
  if (isClosed && totalLen >= 0.28) {
    // Test Circle / Ellipse first via radial variance around centroid
    const rx = bounds.w * 0.5;
    const ry = bounds.h * 0.5;
    let sumErr = 0;
    for (const p of pts) {
      const nx = (p.x - bounds.cx) / rx;
      const ny = (p.y - bounds.cy) / ry;
      const r = Math.hypot(nx, ny);
      sumErr += Math.abs(r - 1);
    }
    const meanRadialErr = sumErr / pts.length;
    const aspectOval = Math.min(rx, ry) / Math.max(rx, ry);

    // Simplify polygon to check corners (triangle vs rectangle)
    const closedPts = [...pts, pts[0]];
    const simp = rdpSimplify(closedPts, diag * 0.085);
    const vertexCount = Math.max(1, simp.length - 1);

    if (meanRadialErr < 0.145 && aspectOval > 0.48 && vertexCount >= 5) {
      // Snap to true circle if nearly square bbox, else clean ellipse
      const makeCircle = aspectOval >= 0.78;
      const finalRx = makeCircle ? (rx + ry) * 0.5 : rx;
      const finalRy = makeCircle ? (rx + ry) * 0.5 : ry;
      const ellipse = buildEllipsePoints(bounds.cx, bounds.cy, finalRx, finalRy, 48).map(toNorm);
      return {
        kind: 'circle',
        label: makeCircle ? 'Circle' : 'Oval',
        points: ellipse,
      };
    }

    // Triangle (3 dominant corners)
    if (vertexCount === 3) {
      const tri = [...simp.slice(0, 3), simp[0]].map(toNorm);
      return { kind: 'triangle', label: 'Triangle', points: tri };
    }

    // Rectangle / Square (4 dominant corners or axis-aligned box fit)
    if (vertexCount === 4 || (vertexCount === 5 && dist(simp[0], simp[4]) < diag * 0.18)) {
      const corners = simp.slice(0, 4);
      // Snap to clean axis-aligned rectangle if nearly upright
      const edgeDx = Math.abs(corners[1].x - corners[0].x);
      const edgeDy = Math.abs(corners[1].y - corners[0].y);
      const upright = Math.min(edgeDx, edgeDy) / Math.max(1e-5, Math.max(edgeDx, edgeDy)) < 0.28;
      if (upright) {
        const sq = Math.min(bounds.w, bounds.h) / Math.max(bounds.w, bounds.h) > 0.8;
        const rect: ShapePoint[] = [
          { x: bounds.minX, y: bounds.minY },
          { x: bounds.maxX, y: bounds.minY },
          { x: bounds.maxX, y: bounds.maxY },
          { x: bounds.minX, y: bounds.maxY },
          { x: bounds.minX, y: bounds.minY },
        ].map(toNorm);
        return { kind: 'rectangle', label: sq ? 'Square' : 'Rectangle', points: rect };
      }
      return {
        kind: 'rectangle',
        label: 'Rectangle',
        points: [...corners, corners[0]].map(toNorm),
      };
    }
  }

  // 3. Arrow heuristic: drawn as shaft + short angled tip flick
  const simpOpen = rdpSimplify(pts, diag * 0.065);
  if (simpOpen.length === 3 || simpOpen.length === 4) {
    const shaftLen = dist(simpOpen[0], simpOpen[1]);
    const headLen = dist(simpOpen[1], simpOpen[2]);
    if (shaftLen > diag * 0.55 && headLen > diag * 0.1 && headLen < shaftLen * 0.55) {
      const sVecX = simpOpen[1].x - simpOpen[0].x;
      const sVecY = simpOpen[1].y - simpOpen[0].y;
      const hVecX = simpOpen[2].x - simpOpen[1].x;
      const hVecY = simpOpen[2].y - simpOpen[1].y;
      const dot = (sVecX * hVecX + sVecY * hVecY) / (shaftLen * headLen);
      // Sharp backward flick indicates an arrow head
      if (dot < -0.3) {
        const angle = Math.atan2(sVecY, sVecX);
        const wing = Math.max(0.055, Math.min(0.11, shaftLen * 0.2));
        const tip = simpOpen[1];
        const w1 = {
          x: tip.x - Math.cos(angle - 0.52) * wing,
          y: tip.y - Math.sin(angle - 0.52) * wing,
        };
        const w2 = {
          x: tip.x - Math.cos(angle + 0.52) * wing,
          y: tip.y - Math.sin(angle + 0.52) * wing,
        };
        return {
          kind: 'arrow',
          label: 'Arrow',
          points: [simpOpen[0], tip, w1, tip, w2].map(toNorm),
        };
      }
    }
  }

  return null;
}
