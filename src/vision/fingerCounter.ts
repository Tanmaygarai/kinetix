import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { FingerStates, HandLabel } from '../types/vision';

/**
 * MediaPipe 21-landmark indices:
 * 0: WRIST
 * 1..4: THUMB (CMC, MCP, IP, TIP)
 * 5..8: INDEX (MCP, PIP, DIP, TIP)
 * 9..12: MIDDLE (MCP, PIP, DIP, TIP)
 * 13..16: RING (MCP, PIP, DIP, TIP)
 * 17..20: PINKY (MCP, PIP, DIP, TIP)
 */

function dist(a: NormalizedLandmark, b: NormalizedLandmark): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = (a.z ?? 0) - (b.z ?? 0);
  // Weight z softly since monocular depth estimates are slightly noisier
  return Math.hypot(dx, dy, dz * 0.45);
}

function dist2D(a: NormalizedLandmark, b: NormalizedLandmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function jointAngleDeg(a: NormalizedLandmark, b: NormalizedLandmark, c: NormalizedLandmark): number {
  const bax = a.x - b.x;
  const bay = a.y - b.y;
  const baz = (a.z ?? 0) - (b.z ?? 0);
  const bcx = c.x - b.x;
  const bcy = c.y - b.y;
  const bcz = (c.z ?? 0) - (b.z ?? 0);

  const magBA = Math.hypot(bax, bay, baz);
  const magBC = Math.hypot(bcx, bcy, bcz);
  if (magBA < 1e-6 || magBC < 1e-6) return 0;

  const dot = (bax * bcx + bay * bcy + baz * bcz) / (magBA * magBC);
  const clamped = Math.max(-1, Math.min(1, dot));
  return (Math.acos(clamped) * 180) / Math.PI;
}

/**
 * Evaluates raw extension state for all 5 fingers using rotation- and scale-invariant geometry.
 * Works whether the palm or back of the hand faces the camera.
 */
export function detectRawFingerStates(landmarks: NormalizedLandmark[]): FingerStates {
  if (landmarks.length < 21) {
    return { thumb: false, index: false, middle: false, ring: false, pinky: false };
  }

  const wrist = landmarks[0];
  const palmWidth = Math.max(dist2D(landmarks[5], landmarks[17]), 1e-4);
  const palmHeight = Math.max(dist2D(wrist, landmarks[9]), 1e-4);

  // THUMB extension:
  // Compare thumb tip distance to pinky MCP (#17) against thumb IP (#3) and thumb MCP (#2),
  // plus verify thumb tip is clearly away from index MCP (#5) and index PIP (#6),
  // and check that the thumb IP joint is relatively straight.
  const thumbTip = landmarks[4];
  const thumbIP = landmarks[3];
  const thumbMCP = landmarks[2];
  const indexMCP = landmarks[5];
  const indexPIP = landmarks[6];
  const pinkyMCP = landmarks[17];

  const tipToPinky = dist2D(thumbTip, pinkyMCP);
  const ipToPinky = dist2D(thumbIP, pinkyMCP);
  const mcpToPinky = dist2D(thumbMCP, pinkyMCP);
  const tipToIndexMCP = dist2D(thumbTip, indexMCP);
  const tipToIndexPIP = dist2D(thumbTip, indexPIP);
  const thumbAngle = jointAngleDeg(thumbMCP, thumbIP, thumbTip);

  const thumbOutward = tipToPinky > ipToPinky * 1.07 && tipToPinky > mcpToPinky * 1.14;
  const thumbClearOfPalm = tipToIndexMCP > palmWidth * 0.42 && tipToIndexPIP > palmWidth * 0.38;
  const thumbStraightEnough = thumbAngle > 132 || tipToPinky > palmWidth * 1.38;
  const thumbExtended = thumbOutward && thumbClearOfPalm && thumbStraightEnough;

  // Helper for Index, Middle, Ring, Pinky:
  // Combines wrist-distance comparison with PIP/DIP extension angles
  const isFingerExtended = (mcpIdx: number, pipIdx: number, dipIdx: number, tipIdx: number): boolean => {
    const mcp = landmarks[mcpIdx];
    const pip = landmarks[pipIdx];
    const dip = landmarks[dipIdx];
    const tip = landmarks[tipIdx];

    const tipToWrist = dist(tip, wrist);
    const pipToWrist = dist(pip, wrist);
    const dipToWrist = dist(dip, wrist);

    // Angle at PIP joint (180° = fully straight, <100° = curled)
    const pipAngle = jointAngleDeg(mcp, pip, tip);
    const dipAngle = jointAngleDeg(pip, dip, tip);

    // Finger tip must extend meaningfully farther from wrist than PIP, relative to palm size
    const distanceRatio = tipToWrist / Math.max(pipToWrist, 1e-4);
    const tipBeyondDip = tipToWrist > dipToWrist * 1.015;
    const clearlyExtended = distanceRatio > 1.13 && tipToWrist - pipToWrist > palmHeight * 0.14;
    const straightGeometry = pipAngle > 138 && dipAngle > 125;

    return (clearlyExtended && pipAngle > 122) || (straightGeometry && tipBeyondDip && distanceRatio > 1.08);
  };

  return {
    thumb: thumbExtended,
    index: isFingerExtended(5, 6, 7, 8),
    middle: isFingerExtended(9, 10, 11, 12),
    ring: isFingerExtended(13, 14, 15, 16),
    pinky: isFingerExtended(17, 18, 19, 20),
  };
}

export function countExtendedFingers(fingers: FingerStates): number {
  return (
    (fingers.thumb ? 1 : 0) +
    (fingers.index ? 1 : 0) +
    (fingers.middle ? 1 : 0) +
    (fingers.ring ? 1 : 0) +
    (fingers.pinky ? 1 : 0)
  );
}

/**
 * Temporal majority/hysteresis smoother per hand so real-time finger counts never flicker.
 */
export class FingerCountSmoother {
  private buffers: Record<HandLabel, FingerStates[]> = {
    Left: [],
    Right: [],
  };
  private readonly windowSize = 5;

  update(label: HandLabel, raw: FingerStates): FingerStates {
    const buf = this.buffers[label];
    buf.push(raw);
    if (buf.length > this.windowSize) {
      buf.shift();
    }

    const threshold = Math.ceil(buf.length / 2);
    const countTrue = (key: keyof FingerStates) => buf.reduce((acc, s) => acc + (s[key] ? 1 : 0), 0);

    return {
      thumb: countTrue('thumb') >= threshold,
      index: countTrue('index') >= threshold,
      middle: countTrue('middle') >= threshold,
      ring: countTrue('ring') >= threshold,
      pinky: countTrue('pinky') >= threshold,
    };
  }

  reset(label?: HandLabel): void {
    if (label) {
      this.buffers[label] = [];
    } else {
      this.buffers.Left = [];
      this.buffers.Right = [];
    }
  }
}

export function getPalmCenter(landmarks: NormalizedLandmark[]): { x: number; y: number } {
  // Average of wrist + four MCP knuckles for a rock-steady palm anchor
  const indices = [0, 5, 9, 13, 17];
  let sx = 0;
  let sy = 0;
  for (const idx of indices) {
    sx += landmarks[idx].x;
    sy += landmarks[idx].y;
  }
  return { x: sx / indices.length, y: sy / indices.length };
}

export function getPalmSize(landmarks: NormalizedLandmark[]): number {
  const wristToMiddle = dist2D(landmarks[0], landmarks[9]);
  const indexToPinky = dist2D(landmarks[5], landmarks[17]);
  return Math.max((wristToMiddle + indexToPinky) * 0.5, 0.04);
}
