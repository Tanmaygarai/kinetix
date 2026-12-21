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
  primaryWorldX: number; // -1..1 mirrored horizontally
  primaryWorldY: number; // -1..1 vertically (up positive)
  pointerNdcX: number; // -1..1
  pointerNdcY: number; // -1..1
  deltaX: number;
  deltaY: number;
  gesture: StudioGestureType;
  twoHandDistance: number | null;
  twoHandDelta: number;
  expansionFactor: number; // 0.4..2.0 smoothed
  allFingertips: Array<{ x: number; y: number; z: number; hand: 'Left' | 'Right'; finger: number }>;
  pinchJustStarted: boolean;
  openPalmJustStarted: boolean;
}

const FINGERTIP_INDICES = [4, 8, 12, 16, 20];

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

function classifySingleHand(hand: RawHandData): StudioGestureType {
  if (hand.isPinching) return 'pinch';
  if (hand.fingerCount >= 4) return 'open-palm';
  if (hand.fingerCount <= 1) {
    if (hand.fingers.index && !hand.fingers.middle && !hand.fingers.ring && !hand.fingers.pinky) {
      return 'point';
    }
    return 'fist';
  }
  if (hand.fingers.index && !hand.fingers.middle && !hand.fingers.ring && !hand.fingers.pinky) {
    return 'point';
  }
  return 'idle';
}

/**
 * Stateful, zero-React-render 2-hand 3D gesture processor with exponential smoothing
 * and gesture hysteresis to prevent jitter on ordinary webcams.
 */
export class StudioGestureProcessor {
  private smoothX = 0;
  private smoothY = 0;
  private prevSmoothX = 0;
  private prevSmoothY = 0;
  private smoothTwoHandDist: number | null = null;
  private prevTwoHandDist: number | null = null;
  private smoothExpansion = 1.0;
  private wasPinching = false;
  private wasOpenPalm = false;
  private lastTwoHandGesture: StudioGestureType = 'idle';
  private hadHand = false;

  reset(): void {
    this.smoothX = 0;
    this.smoothY = 0;
    this.prevSmoothX = 0;
    this.prevSmoothY = 0;
    this.smoothTwoHandDist = null;
    this.prevTwoHandDist = null;
    this.smoothExpansion = 1.0;
    this.wasPinching = false;
    this.wasOpenPalm = false;
    this.lastTwoHandGesture = 'idle';
    this.hadHand = false;
  }

  process(rawHands: RawHandData[], settings: StudioSettings, mirror: boolean): Processed3DHandFrame {
    const leftSummary = emptySummary('Left');
    const rightSummary = emptySummary('Right');
    const allFingertips: Processed3DHandFrame['allFingertips'] = [];

    if (!settings.enableGestures || rawHands.length === 0) {
      this.hadHand = false;
      this.smoothTwoHandDist = null;
      this.prevTwoHandDist = null;
      this.wasPinching = false;
      this.wasOpenPalm = false;
      this.lastTwoHandGesture = 'idle';
      this.smoothExpansion += (1.0 - this.smoothExpansion) * 0.08;

      return {
        handsDetected: 0,
        left: leftSummary,
        right: rightSummary,
        primaryHand: null,
        primaryWorldX: this.smoothX,
        primaryWorldY: this.smoothY,
        pointerNdcX: this.smoothX,
        pointerNdcY: this.smoothY,
        deltaX: 0,
        deltaY: 0,
        gesture: 'idle',
        twoHandDistance: null,
        twoHandDelta: 0,
        expansionFactor: this.smoothExpansion,
        allFingertips,
        pinchJustStarted: false,
        openPalmJustStarted: false,
      };
    }

    const alpha = Math.max(0.08, Math.min(0.92, 1 - settings.gestureSmoothing));
    const sens = settings.handSensitivity;

    let leftRaw: RawHandData | null = null;
    let rightRaw: RawHandData | null = null;

    for (const h of rawHands) {
      const g = classifySingleHand(h);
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
        const wx = ((mirror ? 1 - lm.x : lm.x) - 0.5) * 2 * sens;
        const wy = (0.5 - lm.y) * 2 * sens;
        const wz = -lm.z * 2.2;
        allFingertips.push({
          x: Math.max(-1.6, Math.min(1.6, wx)),
          y: Math.max(-1.2, Math.min(1.2, wy)),
          z: Math.max(-1.5, Math.min(1.5, wz)),
          hand: h.label,
          finger: f,
        });
      }
    }

    const primary = rightRaw ?? leftRaw ?? rawHands[0];
    const pointerSrc =
      classifySingleHand(primary) === 'point' || primary.isPinching
        ? primary.indexTip
        : primary.palmCenter;

    const targetX = Math.max(-1.1, Math.min(1.1, ((mirror ? 1 - pointerSrc.x : pointerSrc.x) - 0.5) * 2 * sens));
    const targetY = Math.max(-1.1, Math.min(1.1, (0.5 - pointerSrc.y) * 2 * sens));

    if (!this.hadHand) {
      this.smoothX = targetX;
      this.smoothY = targetY;
      this.prevSmoothX = targetX;
      this.prevSmoothY = targetY;
      this.hadHand = true;
    } else {
      this.prevSmoothX = this.smoothX;
      this.prevSmoothY = this.smoothY;
      this.smoothX += (targetX - this.smoothX) * alpha;
      this.smoothY += (targetY - this.smoothY) * alpha;
    }

    const deltaX = this.smoothX - this.prevSmoothX;
    const deltaY = this.smoothY - this.prevSmoothY;

    // Two-hand distance calculation (expand / compress / zoom)
    let twoHandDistance: number | null = null;
    let twoHandDelta = 0;
    let finalGesture: StudioGestureType = classifySingleHand(primary);

    if (leftRaw && rightRaw) {
      const lx = mirror ? 1 - leftRaw.palmCenter.x : leftRaw.palmCenter.x;
      const rx = mirror ? 1 - rightRaw.palmCenter.x : rightRaw.palmCenter.x;
      const rawDist = Math.hypot(rx - lx, rightRaw.palmCenter.y - leftRaw.palmCenter.y);

      if (this.smoothTwoHandDist === null) {
        this.smoothTwoHandDist = rawDist;
        this.prevTwoHandDist = rawDist;
      } else {
        this.prevTwoHandDist = this.smoothTwoHandDist;
        this.smoothTwoHandDist += (rawDist - this.smoothTwoHandDist) * alpha;
      }
      twoHandDistance = this.smoothTwoHandDist;
      twoHandDelta = this.smoothTwoHandDist - (this.prevTwoHandDist ?? rawDist);

      if (twoHandDelta > 0.004) {
        finalGesture = 'two-hand-expand';
        this.lastTwoHandGesture = finalGesture;
      } else if (twoHandDelta < -0.004) {
        finalGesture = 'two-hand-compress';
        this.lastTwoHandGesture = finalGesture;
      } else if (this.lastTwoHandGesture !== 'idle' && Math.abs(twoHandDelta) < 0.001) {
        this.lastTwoHandGesture = 'idle';
      }

      const targetExp = Math.max(0.45, Math.min(1.95, 0.4 + rawDist * 2.15));
      this.smoothExpansion += (targetExp - this.smoothExpansion) * alpha;
    } else {
      this.smoothTwoHandDist = null;
      this.prevTwoHandDist = null;
      this.lastTwoHandGesture = 'idle';

      const singleTargetExp =
        finalGesture === 'open-palm'
          ? 1.48
          : finalGesture === 'fist'
          ? 0.56
          : finalGesture === 'pinch'
          ? 0.78
          : 1.0;
      this.smoothExpansion += (singleTargetExp - this.smoothExpansion) * 0.1;
    }

    const isPinchingNow = primary.isPinching;
    const isOpenNow = finalGesture === 'open-palm' && rawHands.length === 1;
    const pinchJustStarted = isPinchingNow && !this.wasPinching;
    const openPalmJustStarted = isOpenNow && !this.wasOpenPalm;
    this.wasPinching = isPinchingNow;
    this.wasOpenPalm = isOpenNow;

    return {
      handsDetected: rawHands.length,
      left: leftSummary,
      right: rightSummary,
      primaryHand: primary,
      primaryWorldX: this.smoothX,
      primaryWorldY: this.smoothY,
      pointerNdcX: Math.max(-1, Math.min(1, this.smoothX)),
      pointerNdcY: Math.max(-1, Math.min(1, this.smoothY)),
      deltaX,
      deltaY,
      gesture: finalGesture,
      twoHandDistance,
      twoHandDelta,
      expansionFactor: this.smoothExpansion,
      allFingertips,
      pinchJustStarted,
      openPalmJustStarted,
    };
  }
}
