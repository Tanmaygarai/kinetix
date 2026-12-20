import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { clamp } from '../config/defaults';
import type { FingerStates, GestureType, UserSettings } from '../types/vision';
import { getPalmSize } from './fingerCounter';

export interface GestureActionEvent {
  type: 'left-click' | 'double-click' | 'right-click' | 'drag-start' | 'drag-move' | 'drag-end' | 'scroll';
  x: number;
  y: number;
  deltaY?: number;
}

export interface GestureFrameOutput {
  gesture: GestureType;
  cursorX: number;
  cursorY: number;
  normX: number;
  normY: number;
  pinchRatio: number;
  rightPinchRatio: number;
  isPinching: boolean;
  isRightPinching: boolean;
  isDragging: boolean;
  events: GestureActionEvent[];
}

function dist2D(a: NormalizedLandmark, b: NormalizedLandmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Real-time virtual mouse state machine converting MediaPipe 21-landmark hand tracking
 * into smooth cursor movement, left click, double click, right click, drag-and-drop, and scroll.
 *
 * Gesture mapping (designed for zero overlap):
 * - Move Cursor: Index fingertip (#8)
 * - Left Click: Quick Thumb (#4) + Index (#8) pinch tap
 * - Double Click: Two quick Thumb + Index pinch taps within 480ms
 * - Drag & Drop: Hold Thumb + Index pinch > 260ms (or drag > 24px while pinched)
 * - Right Click: Thumb (#4) + Middle (#12) pinch gesture (single trigger per pinch)
 * - Scroll: Index + Middle extended together (Ring & Pinky curled), move vertically
 */
export class VirtualMouseGestureEngine {
  private smoothNormX = 0.5;
  private smoothNormY = 0.5;
  private initialized = false;

  // Left pinch / click / double-click / drag state
  private leftPinchActive = false;
  private leftPinchStartTime = 0;
  private leftPinchStartX = 0;
  private leftPinchStartY = 0;
  private isDragging = false;
  private lastTapTime = 0;
  private pendingSingleClickTimer: number | null = null;
  private lastLeftClickRelease = 0;

  // Right pinch (Thumb + Middle) state
  private rightPinchActive = false;
  private lastRightClickTime = 0;

  // Scroll tracking state (Index + Middle extended, Ring + Pinky curled)
  private scrollAnchorY: number | null = null;
  private scrollSmoothY: number | null = null;
  private scrollActiveUntil = 0;

  // Transient gesture indicator timer so UI displays brief clicks clearly
  private transientGesture: GestureType = 'idle';
  private transientUntil = 0;

  reset(): void {
    this.initialized = false;
    this.leftPinchActive = false;
    this.isDragging = false;
    this.rightPinchActive = false;
    this.scrollAnchorY = null;
    this.scrollSmoothY = null;
    this.transientGesture = 'idle';
    this.transientUntil = 0;
    if (this.pendingSingleClickTimer !== null) {
      window.clearTimeout(this.pendingSingleClickTimer);
      this.pendingSingleClickTimer = null;
    }
  }

  /**
   * Releases any active drag cleanly when tracking is lost so cards never stay stuck.
   */
  handleTrackingLost(onEvent: (event: GestureActionEvent) => void): void {
    if (this.isDragging) {
      const vpW = window.innerWidth;
      const vpH = window.innerHeight;
      onEvent({
        type: 'drag-end',
        x: this.smoothNormX * vpW,
        y: this.smoothNormY * vpH,
      });
    }
    this.leftPinchActive = false;
    this.isDragging = false;
    this.rightPinchActive = false;
    this.scrollAnchorY = null;
    this.scrollSmoothY = null;
  }

  process(
    landmarks: NormalizedLandmark[],
    fingers: FingerStates,
    settings: UserSettings,
    nowMs: number,
    onDeferredEvent: (event: GestureActionEvent) => void
  ): GestureFrameOutput {
    const events: GestureActionEvent[] = [];
    const palmSize = getPalmSize(landmarks);

    const thumbTip = landmarks[4];
    const indexTip = landmarks[8];
    const middleTip = landmarks[12];

    // Normalized pinch distances relative to hand palm size (scale-invariant)
    const pinchRatio = dist2D(thumbTip, indexTip) / palmSize;
    const rightPinchRatio = dist2D(thumbTip, middleTip) / palmSize;

    // Sensitivity scales pinch thresholds comfortably (0.5 = tighter, 1.5 = easier)
    const pinchEngage = 0.34 * settings.gestureSensitivity;
    const pinchRelease = pinchEngage * 1.32; // hysteresis prevents chatter

    // Detect Scroll Posture: Index & Middle extended, Ring & Pinky curled, and not pinching
    const scrollPosture =
      settings.enableScrolling &&
      fingers.index &&
      fingers.middle &&
      !fingers.ring &&
      !fingers.pinky &&
      !this.isDragging &&
      !this.leftPinchActive &&
      pinchRatio > pinchEngage * 1.25;

    // Mirror X coordinate when camera preview is mirrored so cursor matches visual hand motion
    const rawX = settings.mirrorCamera ? 1 - indexTip.x : indexTip.x;
    const rawY = indexTip.y;

    // Active box mapping with comfortable edge margins so all screen corners are reachable
    const marginX = 0.14;
    const marginY = 0.13;
    const mappedX = (rawX - marginX) / (1 - marginX * 2);
    const mappedY = (rawY - marginY) / (1 - marginY * 2);

    // Apply cursor sensitivity around center (0.5, 0.5)
    const sensX = 0.5 + (mappedX - 0.5) * settings.cursorSensitivity;
    const sensY = 0.5 + (mappedY - 0.5) * settings.cursorSensitivity;
    const targetNormX = clamp(sensX, 0, 1);
    const targetNormY = clamp(sensY, 0, 1);

    // Adaptive One-Euro-inspired smoothing:
    // Smooth heavily when moving slowly (eliminates tremor), respond fast during quick sweeps.
    if (!this.initialized) {
      this.smoothNormX = targetNormX;
      this.smoothNormY = targetNormY;
      this.initialized = true;
    } else if (!scrollPosture) {
      const moveDelta = Math.hypot(targetNormX - this.smoothNormX, targetNormY - this.smoothNormY);
      // Higher user smoothing -> smaller base alpha (smoother)
      const baseAlpha = clamp(1 - settings.smoothing, 0.12, 0.85);
      // Boost alpha dynamically when hand moves quickly
      const speedBoost = clamp(moveDelta * 4.5, 0, 0.55);
      const alpha = clamp(baseAlpha + speedBoost, 0.12, 0.92);

      // Tiny deadzone to kill sub-pixel sensor noise when holding hand still
      if (moveDelta > 0.0022 || this.isDragging) {
        this.smoothNormX += (targetNormX - this.smoothNormX) * alpha;
        this.smoothNormY += (targetNormY - this.smoothNormY) * alpha;
      }
    }

    const cursorX = Math.round(this.smoothNormX * window.innerWidth);
    const cursorY = Math.round(this.smoothNormY * window.innerHeight);

    // ------------------------------------------------------------------
    // 1. SCROLL GESTURE (Index + Middle extended, vertical movement)
    // ------------------------------------------------------------------
    if (scrollPosture) {
      const controlY = (indexTip.y + middleTip.y) * 0.5;
      if (this.scrollAnchorY === null || this.scrollSmoothY === null) {
        this.scrollAnchorY = controlY;
        this.scrollSmoothY = controlY;
      } else {
        this.scrollSmoothY += (controlY - this.scrollSmoothY) * 0.45;
        const dy = this.scrollSmoothY - this.scrollAnchorY;
        // Deadzone prevents accidental micro-scroll jitter
        if (Math.abs(dy) > 0.012) {
          // Moving hand up (negative dy) scrolls content up / moves viewport smoothly
          const scrollAmount = dy * 1450;
          events.push({
            type: 'scroll',
            x: cursorX,
            y: cursorY,
            deltaY: scrollAmount,
          });
          this.transientGesture = dy > 0 ? 'scroll-down' : 'scroll-up';
          this.transientUntil = nowMs + 260;
          this.scrollActiveUntil = nowMs + 220;
          this.scrollAnchorY = this.scrollSmoothY;
        }
      }

      // Cancel any stray left/right pinch states while actively scrolling
      this.leftPinchActive = false;
      this.rightPinchActive = false;

      return {
        gesture: nowMs < this.transientUntil ? this.transientGesture : 'scroll-down',
        cursorX,
        cursorY,
        normX: this.smoothNormX,
        normY: this.smoothNormY,
        pinchRatio,
        rightPinchRatio,
        isPinching: false,
        isRightPinching: false,
        isDragging: false,
        events,
      };
    } else if (nowMs > this.scrollActiveUntil) {
      this.scrollAnchorY = null;
      this.scrollSmoothY = null;
    }

    // ------------------------------------------------------------------
    // 2. LEFT CLICK / DOUBLE CLICK / DRAG & DROP (Thumb + Index pinch)
    // ------------------------------------------------------------------
    if (settings.enableLeftClick) {
      if (!this.leftPinchActive) {
        if (pinchRatio < pinchEngage && nowMs - this.lastLeftClickRelease > 70) {
          this.leftPinchActive = true;
          this.leftPinchStartTime = nowMs;
          this.leftPinchStartX = cursorX;
          this.leftPinchStartY = cursorY;
        }
      } else {
        const heldMs = nowMs - this.leftPinchStartTime;
        const movedDist = Math.hypot(cursorX - this.leftPinchStartX, cursorY - this.leftPinchStartY);

        if (pinchRatio > pinchRelease) {
          // Released pinch
          this.leftPinchActive = false;
          this.lastLeftClickRelease = nowMs;

          if (this.isDragging) {
            this.isDragging = false;
            events.push({ type: 'drag-end', x: cursorX, y: cursorY });
            this.transientGesture = 'move';
            this.transientUntil = nowMs + 180;
          } else {
            // Quick pinch tap: distinguish double-click vs single-click
            const tapDelta = nowMs - this.lastTapTime;
            if (tapDelta > 60 && tapDelta < 480) {
              // Double click confirmed! Cancel pending single click timer
              if (this.pendingSingleClickTimer !== null) {
                window.clearTimeout(this.pendingSingleClickTimer);
                this.pendingSingleClickTimer = null;
              }
              this.lastTapTime = 0;
              events.push({ type: 'double-click', x: cursorX, y: cursorY });
              this.transientGesture = 'double-click';
              this.transientUntil = nowMs + 600;
            } else {
              // Schedule single click; fires immediately after short double-click window
              // Actually fire right away on first tap for snappy UX on buttons,
              // and emit double-click on a quick second tap.
              this.lastTapTime = nowMs;
              events.push({ type: 'left-click', x: cursorX, y: cursorY });
              this.transientGesture = 'left-click';
              this.transientUntil = nowMs + 420;
              // Keep deferred callback reference quiet if unused
              void onDeferredEvent;
            }
          }
        } else {
          // Still holding pinch: engage drag if held > 270ms or moved > 24px
          if (!this.isDragging && (heldMs > 270 || movedDist > 24)) {
            this.isDragging = true;
            events.push({
              type: 'drag-start',
              x: this.leftPinchStartX,
              y: this.leftPinchStartY,
            });
          } else if (this.isDragging) {
            events.push({
              type: 'drag-move',
              x: cursorX,
              y: cursorY,
            });
          }
        }
      }
    } else {
      if (this.isDragging) {
        this.isDragging = false;
        events.push({ type: 'drag-end', x: cursorX, y: cursorY });
      }
      this.leftPinchActive = false;
    }

    // ------------------------------------------------------------------
    // 3. RIGHT CLICK (Thumb + Middle finger pinch gesture)
    // ------------------------------------------------------------------
    if (settings.enableRightClick && !this.leftPinchActive && !this.isDragging) {
      const rightEngage = 0.32 * settings.gestureSensitivity;
      const rightRelease = rightEngage * 1.35;

      // Require index finger to NOT be closer than middle finger so left-pinch never triggers right-click
      const middleClearlyCloser = rightPinchRatio < pinchRatio * 0.88;

      if (!this.rightPinchActive) {
        if (rightPinchRatio < rightEngage && middleClearlyCloser && nowMs - this.lastRightClickTime > 520) {
          this.rightPinchActive = true;
          this.lastRightClickTime = nowMs;
          events.push({ type: 'right-click', x: cursorX, y: cursorY });
          this.transientGesture = 'right-click';
          this.transientUntil = nowMs + 560;
        }
      } else if (rightPinchRatio > rightRelease) {
        this.rightPinchActive = false;
      }
    } else {
      this.rightPinchActive = false;
    }

    // Determine display gesture label
    let gesture: GestureType = 'move';
    if (this.isDragging) {
      gesture = 'drag';
    } else if (nowMs < this.transientUntil) {
      gesture = this.transientGesture;
    } else if (this.leftPinchActive) {
      gesture = 'left-click';
    } else if (this.rightPinchActive) {
      gesture = 'right-click';
    } else if (!fingers.index && !fingers.middle && !fingers.ring && !fingers.pinky) {
      gesture = 'idle';
    }

    return {
      gesture,
      cursorX,
      cursorY,
      normX: this.smoothNormX,
      normY: this.smoothNormY,
      pinchRatio,
      rightPinchRatio,
      isPinching: this.leftPinchActive,
      isRightPinching: this.rightPinchActive,
      isDragging: this.isDragging,
      events,
    };
  }
}
