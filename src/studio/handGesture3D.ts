import type {
  RawHandData,
  StudioGestureType,
  StudioHandSummary,
  StudioSettings,
} from '../types/studio';

export interface Processed3DHandFrame {
  handsDetected: number;
  left: StudioHandSummary;
  right: StudioHandSummary;
  primaryHand: RawHandData | null;
  primaryWorldX: number; // -1..1 palm center (mirrored horizontally)
  primaryWorldY: number; // -1..1 palm center (up positive)
  pointerNdcX: number; // -1..1 stable index fingertip (zero jump on pinch)
  pointerNdcY: number; // -1..1 stable index fingertip
  deltaX: number; // deadzoned, spike-clamped palm delta
  deltaY: number; // deadzoned, spike-clamped palm delta
  gesture: StudioGestureType;
  isPinching: boolean;
  twoHandDistance: number | null;
  twoHandDelta: number;
  expansionFactor: number; // 0.45..1.95 smoothed
  allFingertips: Array<{ x: number; y: number; z: number; hand: 'Left' | 'Right'; finger: number }>;
  pinchJustStarted: boolean;
  openPalmJustStarted: boolean;
  openPalmHeldMs: number;
}

const FINGERTIP_INDICES = [4, 8, 12, 16, 20];

// Active camera sub-region (0.14..0.86) mapped to full -1..1 canvas reach
// so users can reach every corner comfortably without hand leaving the frame.
function mapActiveAxis(value: number, minEdge: number, maxEdge: number, sens: number): number {
  const norm = (value - minEdge) / (maxEdge - minEdge); // 0..1 inside active box
  const centered = (norm - 0.5) * 2; // -1..1
  return Math.max(-1.12, Math.min(1.12, centered * Math.max(0.65, Math.min(1.85, sens))));
}

function emptySummary(label: 'Left' | 'Right'): StudioHandSummary {
  return {
    detected: false,
    label,
    fingerCount: 0,
    pinchDistance: 0,
    palmX: 0.5,
    palmY: 0.5,
    gesture: 'idle',
  };
}

/**
 * Forgiving finger classifier that ignores noisy thumb flips for
 * open-palm, fist, and index-point detection.
 */
function classifyRawPosture(hand: RawHandData, pinchActive: boolean): StudioGestureType {
  if (pinchActive) return 'pinch';
  const { index, middle, ring, pinky } = hand.fingers;
  if (index && middle && ring && pinky) return 'open-palm';
  if (!index && !middle && !ring && !pinky) return 'fist';
  if (index && !middle && !ring && !pinky) return 'point';
  return 'idle';
}

function applyDeadzone(delta: number, deadzone: number, maxAbs: number): number {
  if (Math.abs(delta) < deadzone) return 0;
  return Math.max(-maxAbs, Math.min(maxAbs, delta));
}

/**
 * Stateful, zero-React-render 2-hand 3D gesture processor featuring:
 * - Schmitt-trigger pinch hysteresis (no choppy strokes / dropped objects)
 * - Frame-rate independent EMA smoothing with velocity adaptation
 * - Separate stable anchors for index pointer vs palm rotation (zero jump)
 * - Sticky primary hand selection & gesture debounce
 * - Comfortable active-zone mapping & jitter deadzones
 */
export class StudioGestureProcessor {
  // Separate smoothed palm & fingertip anchors (eliminates teleport jump on pinch)
  private palmX = 0;
  private palmY = 0;
  private prevPalmX = 0;
  private prevPalmY = 0;
  private tipX = 0;
  private tipY = 0;

  // Per-hand pinch hysteresis state
  private pinchState: Record<'Left' | 'Right', boolean> = { Left: false, Right: false };

  // Two-hand distance smoothing
  private smoothTwoHandDist: number | null = null;
  private prevTwoHandDist: number | null = null;
  private smoothExpansion = 1.0;

  // Gesture debounce & stickiness
  private primaryLabel: 'Left' | 'Right' | null = null;
  private stableGesture: StudioGestureType = 'idle';
  private pendingGesture: StudioGestureType = 'idle';
  private pendingFrames = 0;
  private wasPinching = false;
  private wasOpenPalm = false;
  private openPalmHeldMs = 0;
  private hadHand = false;

  reset(): void {
    this.palmX = 0;
    this.palmY = 0;
    this.prevPalmX = 0;
    this.prevPalmY = 0;
    this.tipX = 0;
    this.tipY = 0;
    this.pinchState.Left = false;
    this.pinchState.Right = false;
    this.smoothTwoHandDist = null;
    this.prevTwoHandDist = null;
    this.smoothExpansion = 1.0;
    this.primaryLabel = null;
    this.stableGesture = 'idle';
    this.pendingGesture = 'idle';
    this.pendingFrames = 0;
    this.wasPinching = false;
    this.wasOpenPalm = false;
    this.openPalmHeldMs = 0;
    this.hadHand = false;
  }

  private updatePinchHysteresis(hand: RawHandData, sens: number): boolean {
    const prev = this.pinchState[hand.label];
    // Slightly more forgiving engage threshold; wide release gap prevents flicker
    const engage = Math.max(0.36, Math.min(0.56, 0.44 * (0.85 + (sens - 1) * 0.25)));
    const release = engage + 0.16;
    const next = prev ? hand.pinchRatio < release : hand.pinchRatio < engage;
    this.pinchState[hand.label] = next;
    return next;
  }

  process(
    rawHands: RawHandData[],
    settings: StudioSettings,
    mirror: boolean,
    dt = 0.016
  ): Processed3DHandFrame {
    const leftSummary = emptySummary('Left');
    const rightSummary = emptySummary('Right');
    const allFingertips: Processed3DHandFrame['allFingertips'] = [];
    const safeDt = Math.max(0.001, Math.min(0.06, dt));

    if (!settings.enableGestures || rawHands.length === 0) {
      this.hadHand = false;
      this.primaryLabel = null;
      this.pinchState.Left = false;
      this.pinchState.Right = false;
      this.smoothTwoHandDist = null;
      this.prevTwoHandDist = null;
      this.stableGesture = 'idle';
      this.pendingGesture = 'idle';
      this.pendingFrames = 0;
      this.wasPinching = false;
      this.wasOpenPalm = false;
      this.openPalmHeldMs = 0;
      this.smoothExpansion += (1.0 - this.smoothExpansion) * (1 - Math.exp(-4 * safeDt));

      return {
        handsDetected: 0,
        left: leftSummary,
        right: rightSummary,
        primaryHand: null,
        primaryWorldX: this.palmX,
        primaryWorldY: this.palmY,
        pointerNdcX: this.tipX,
        pointerNdcY: this.tipY,
        deltaX: 0,
        deltaY: 0,
        gesture: 'idle',
        isPinching: false,
        twoHandDistance: null,
        twoHandDelta: 0,
        expansionFactor: this.smoothExpansion,
        allFingertips,
        pinchJustStarted: false,
        openPalmJustStarted: false,
        openPalmHeldMs: 0,
      };
    }

    const sens = settings.handSensitivity;
    // Higher smoothing slider => slower EMA cutoff (smoother lines, less jitter)
    const baseRate = 4.5 + (1 - settings.gestureSmoothing) * 24;
    const baseAlpha = 1 - Math.exp(-baseRate * safeDt);

    let leftRaw: RawHandData | null = null;
    let rightRaw: RawHandData | null = null;

    for (const h of rawHands) {
      const pinchActive = this.updatePinchHysteresis(h, sens);
      const g = classifyRawPosture(h, pinchActive);
      const px = mirror ? 1 - h.palmCenter.x : h.palmCenter.x;
      const py = h.palmCenter.y;
      const summary: StudioHandSummary = {
        detected: true,
        label: h.label,
        fingerCount: h.fingerCount,
        pinchDistance: h.pinchRatio,
        palmX: px,
        palmY: py,
        gesture: g,
      };

      if (h.label === 'Left') {
        Object.assign(leftSummary, summary);
        leftRaw = h;
      } else {
        Object.assign(rightSummary, summary);
        rightRaw = h;
      }

      // Collect 3D fingertips for Magic Gesture Art trails & ribbons
      for (let f = 0; f < FINGERTIP_INDICES.length; f++) {
        const lm = h.landmarks[FINGERTIP_INDICES[f]];
        if (!lm) continue;
        const wx = mapActiveAxis(mirror ? 1 - lm.x : lm.x, 0.14, 0.86, sens);
        const wy = -mapActiveAxis(lm.y, 0.14, 0.84, sens);
        const wz = -lm.z * 2.1;
        allFingertips.push({
          x: Math.max(-1.6, Math.min(1.6, wx)),
          y: Math.max(-1.2, Math.min(1.2, wy)),
          z: Math.max(-1.5, Math.min(1.5, wz)),
          hand: h.label,
          finger: f,
        });
      }
    }

    if (!leftRaw) this.pinchState.Left = false;
    if (!rightRaw) this.pinchState.Right = false;

    // Sticky primary hand selection (avoids sudden jumps when 2nd hand flickers in)
    let primary: RawHandData;
    if (this.primaryLabel === 'Right' && rightRaw) {
      primary = rightRaw;
    } else if (this.primaryLabel === 'Left' && leftRaw) {
      primary = leftRaw;
    } else {
      primary = rightRaw ?? leftRaw ?? rawHands[0];
      this.primaryLabel = primary.label;
    }

    const rawPalmX = mapActiveAxis(mirror ? 1 - primary.palmCenter.x : primary.palmCenter.x, 0.15, 0.85, sens);
    const rawPalmY = -mapActiveAxis(primary.palmCenter.y, 0.15, 0.85, sens);

    // Always track index tip (landmark 8) for pointer/drawing cursor — ZERO jump on pinch!
    const rawTipX = mapActiveAxis(mirror ? 1 - primary.indexTip.x : primary.indexTip.x, 0.14, 0.86, sens);
    const rawTipY = -mapActiveAxis(primary.indexTip.y, 0.14, 0.84, sens);

    if (!this.hadHand) {
      this.palmX = rawPalmX;
      this.palmY = rawPalmY;
      this.prevPalmX = rawPalmX;
      this.prevPalmY = rawPalmY;
      this.tipX = rawTipX;
      this.tipY = rawTipY;
      this.hadHand = true;
    } else {
      this.prevPalmX = this.palmX;
      this.prevPalmY = this.palmY;

      // Velocity-adaptive alpha (1€-inspired): steady when still, snappy when moving fast
      const tipSpeed = Math.hypot(rawTipX - this.tipX, rawTipY - this.tipY) / safeDt;
      const tipAlpha = Math.min(0.95, Math.max(baseAlpha * 0.65, 1 - Math.exp(-(baseRate + tipSpeed * 3.8) * safeDt)));

      this.palmX += (rawPalmX - this.palmX) * baseAlpha;
      this.palmY += (rawPalmY - this.palmY) * baseAlpha;
      this.tipX += (rawTipX - this.tipX) * tipAlpha;
      this.tipY += (rawTipY - this.tipY) * tipAlpha;
    }

    const deltaX = applyDeadzone(this.palmX - this.prevPalmX, 0.0022, 0.085);
    const deltaY = applyDeadzone(this.palmY - this.prevPalmY, 0.0022, 0.085);

    const primaryPinch = this.pinchState[primary.label];
    const candidateGesture = classifyRawPosture(primary, primaryPinch);

    // Debounce posture switches (pinch responds instantly thanks to hysteresis)
    if (candidateGesture === 'pinch') {
      this.stableGesture = 'pinch';
      this.pendingGesture = 'pinch';
      this.pendingFrames = 0;
    } else if (candidateGesture === this.stableGesture) {
      this.pendingGesture = candidateGesture;
      this.pendingFrames = 0;
    } else if (candidateGesture === this.pendingGesture) {
      this.pendingFrames += 1;
      if (this.pendingFrames >= 2) {
        this.stableGesture = candidateGesture;
        this.pendingFrames = 0;
      }
    } else {
      this.pendingGesture = candidateGesture;
      this.pendingFrames = 1;
    }

    // Two-hand distance calculation (expand / compress / zoom)
    let twoHandDistance: number | null = null;
    let twoHandDelta = 0;
    let finalGesture: StudioGestureType = this.stableGesture;

    if (leftRaw && rightRaw) {
      const lx = mirror ? 1 - leftRaw.palmCenter.x : leftRaw.palmCenter.x;
      const rx = mirror ? 1 - rightRaw.palmCenter.x : rightRaw.palmCenter.x;
      const rawDist = Math.hypot(rx - lx, rightRaw.palmCenter.y - leftRaw.palmCenter.y);

      if (this.smoothTwoHandDist === null) {
        this.smoothTwoHandDist = rawDist;
        this.prevTwoHandDist = rawDist;
      } else {
        this.prevTwoHandDist = this.smoothTwoHandDist;
        this.smoothTwoHandDist += (rawDist - this.smoothTwoHandDist) * baseAlpha;
      }
      twoHandDistance = this.smoothTwoHandDist;
      twoHandDelta = applyDeadzone(
        this.smoothTwoHandDist - (this.prevTwoHandDist ?? rawDist),
        0.002,
        0.06
      );

      if (twoHandDelta > 0.004) {
        finalGesture = 'two-hand-expand';
      } else if (twoHandDelta < -0.004) {
        finalGesture = 'two-hand-compress';
      }

      const targetExp = Math.max(0.45, Math.min(1.95, 0.4 + rawDist * 2.15));
      this.smoothExpansion += (targetExp - this.smoothExpansion) * baseAlpha;
    } else {
      this.smoothTwoHandDist = null;
      this.prevTwoHandDist = null;

      const singleTargetExp =
        finalGesture === 'open-palm'
          ? 1.5
          : finalGesture === 'fist'
          ? 0.54
          : finalGesture === 'pinch'
          ? 0.78
          : 1.0;
      this.smoothExpansion += (singleTargetExp - this.smoothExpansion) * (1 - Math.exp(-6 * safeDt));
    }

    const isOpenNow = finalGesture === 'open-palm' && rawHands.length === 1;
    if (isOpenNow) {
      this.openPalmHeldMs += safeDt * 1000;
    } else {
      this.openPalmHeldMs = 0;
    }

    const pinchJustStarted = primaryPinch && !this.wasPinching;
    const openPalmJustStarted = isOpenNow && !this.wasOpenPalm;
    this.wasPinching = primaryPinch;
    this.wasOpenPalm = isOpenNow;

    return {
      handsDetected: rawHands.length,
      left: leftSummary,
      right: rightSummary,
      primaryHand: primary,
      primaryWorldX: this.palmX,
      primaryWorldY: this.palmY,
      pointerNdcX: Math.max(-1, Math.min(1, this.tipX)),
      pointerNdcY: Math.max(-1, Math.min(1, this.tipY)),
      deltaX,
      deltaY,
      gesture: finalGesture,
      isPinching: primaryPinch,
      twoHandDistance,
      twoHandDelta,
      expansionFactor: this.smoothExpansion,
      allFingertips,
      pinchJustStarted,
      openPalmJustStarted,
      openPalmHeldMs: this.openPalmHeldMs,
    };
  }
}
