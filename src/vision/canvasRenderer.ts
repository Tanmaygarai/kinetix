import { HandLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { HandLabel } from '../types/vision';

export interface RenderedHand {
  label: HandLabel;
  landmarks: NormalizedLandmark[];
  fingerCount: number;
  isControlHand: boolean;
  isPinching: boolean;
  isRightPinching: boolean;
  pinchRatio: number;
}

const FINGERTIP_INDICES = new Set([4, 8, 12, 16, 20]);

const HAND_PALETTE: Record<HandLabel, { bone: string; node: string; glow: string; tagBg: string; text: string }> = {
  Right: {
    bone: 'rgba(34, 211, 238, 0.85)',
    node: '#22D3EE',
    glow: 'rgba(34, 211, 238, 0.35)',
    tagBg: 'rgba(8, 51, 68, 0.88)',
    text: '#CFFAFE',
  },
  Left: {
    bone: 'rgba(96, 165, 250, 0.85)',
    node: '#60A5FA',
    glow: 'rgba(96, 165, 250, 0.35)',
    tagBg: 'rgba(23, 37, 84, 0.88)',
    text: '#DBEAFE',
  },
};

export function renderHandsOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  hands: RenderedHand[],
  options: {
    mirror: boolean;
    showSkeleton: boolean;
    showFingerLabels: boolean;
    showActiveZone: boolean;
    gestureSensitivity: number;
  }
): void {
  ctx.clearRect(0, 0, width, height);

  if (options.showActiveZone && hands.length > 0) {
    // Subtle corner brackets depicting the comfortable cursor active region
    const mx = width * 0.14;
    const my = height * 0.13;
    const bw = width - mx * 2;
    const bh = height - my * 2;
    const bracket = Math.min(18, bw * 0.06);

    ctx.save();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.28)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    // Top-left
    ctx.moveTo(mx, my + bracket);
    ctx.lineTo(mx, my);
    ctx.lineTo(mx + bracket, my);
    // Top-right
    ctx.moveTo(mx + bw - bracket, my);
    ctx.lineTo(mx + bw, my);
    ctx.lineTo(mx + bw, my + bracket);
    // Bottom-left
    ctx.moveTo(mx, my + bh - bracket);
    ctx.lineTo(mx, my + bh);
    ctx.lineTo(mx + bracket, my + bh);
    // Bottom-right
    ctx.moveTo(mx + bw - bracket, my + bh);
    ctx.lineTo(mx + bw, my + bh);
    ctx.lineTo(mx + bw, my + bh - bracket);
    ctx.stroke();
    ctx.restore();
  }

  if (!options.showSkeleton || hands.length === 0) {
    return;
  }

  const toCanvas = (lm: NormalizedLandmark) => ({
    x: (options.mirror ? 1 - lm.x : lm.x) * width,
    y: lm.y * height,
  });

  const connections = HandLandmarker.HAND_CONNECTIONS;

  for (const hand of hands) {
    const palette = HAND_PALETTE[hand.label];
    const pts = hand.landmarks.map(toCanvas);

    // 1. Skeleton bone connections
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = palette.bone;
    ctx.lineWidth = Math.max(1.8, width * 0.0028);
    ctx.beginPath();
    for (const conn of connections) {
      const start = pts[conn.start];
      const end = pts[conn.end];
      if (!start || !end) continue;
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
    }
    ctx.stroke();
    ctx.restore();

    // 2. Pinch tension indicator line on control hand
    if (hand.isControlHand && pts[4] && pts[8]) {
      const thumbPt = pts[4];
      const indexPt = pts[8];
      const engage = 0.34 * options.gestureSensitivity;
      if (hand.pinchRatio < engage * 1.95) {
        const midX = (thumbPt.x + indexPt.x) * 0.5;
        const midY = (thumbPt.y + indexPt.y) * 0.5;
        ctx.save();
        ctx.strokeStyle = hand.isPinching ? '#FDE047' : 'rgba(34, 211, 238, 0.72)';
        ctx.lineWidth = hand.isPinching ? 2.5 : 1.5;
        ctx.setLineDash(hand.isPinching ? [] : [4, 3]);
        ctx.beginPath();
        ctx.moveTo(thumbPt.x, thumbPt.y);
        ctx.lineTo(indexPt.x, indexPt.y);
        ctx.stroke();

        // Compact midpoint node
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(midX, midY, hand.isPinching ? 6 : 3.5, 0, Math.PI * 2);
        ctx.fillStyle = hand.isPinching ? '#FDE047' : '#22D3EE';
        ctx.fill();
        ctx.restore();
      }
    }

    // 3. Draw all 21 landmarks
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const isTip = FINGERTIP_INDICES.has(i);
      const isCursorTip = hand.isControlHand && i === 8;

      if (isCursorTip) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(p.x, p.y, 11, 0, Math.PI * 2);
        ctx.fillStyle = hand.isPinching ? 'rgba(253, 224, 71, 0.25)' : palette.glow;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(p.x, p.y, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = hand.isPinching ? '#FDE047' : '#FFFFFF';
        ctx.fill();
        ctx.strokeStyle = hand.isPinching ? '#CA8A04' : palette.node;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      } else if (isTip) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#070B14';
        ctx.fill();
        ctx.strokeStyle = palette.node;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      } else {
        ctx.save();
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
        ctx.fillStyle = '#E2E8F0';
        ctx.fill();
        ctx.restore();
      }
    }

    // 4. Compact wrist tag showing hand label & finger count
    if (options.showFingerLabels && pts[0]) {
      const wrist = pts[0];
      const text = `${hand.label[0]} · ${hand.fingerCount}`;
      ctx.save();
      ctx.font = '600 12px "JetBrains Mono", monospace';
      const metrics = ctx.measureText(text);
      const padX = 8;
      const boxW = metrics.width + padX * 2;
      const boxH = 22;
      const bx = Math.max(6, Math.min(width - boxW - 6, wrist.x - boxW / 2));
      const by = Math.max(6, Math.min(height - boxH - 6, wrist.y + 14));

      ctx.fillStyle = palette.tagBg;
      ctx.strokeStyle = palette.node;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, boxW, boxH, 5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = palette.text;
      ctx.textBaseline = 'middle';
      ctx.fillText(text, bx + padX, by + boxH / 2 + 0.5);
      ctx.restore();
    }
  }
}
