import { forwardRef, useImperativeHandle, useRef } from 'react';
import type { GestureType } from '../types/vision';
import type { CursorDomState } from '../vision/useHandTracker';

export interface VirtualCursorHandle {
  update: (state: CursorDomState) => void;
  pulse: (type: 'left-click' | 'double-click' | 'right-click', x: number, y: number) => void;
}

/**
 * High-performance fixed virtual cursor overlay updated via direct DOM transforms
 * (zero React re-renders per video frame) so hand movement stays fluid at 60 FPS.
 */
export const VirtualCursorOverlay = forwardRef<VirtualCursorHandle>(function VirtualCursorOverlay(_, ref) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const ringRef = useRef<HTMLDivElement | null>(null);
  const coreRef = useRef<HTMLDivElement | null>(null);
  const labelRef = useRef<HTMLSpanElement | null>(null);
  const rippleLayerRef = useRef<HTMLDivElement | null>(null);

  const lastGestureRef = useRef<GestureType>('idle');

  useImperativeHandle(ref, () => ({
    update(state: CursorDomState) {
      const root = rootRef.current;
      const ring = ringRef.current;
      const core = coreRef.current;
      const label = labelRef.current;
      if (!root || !ring || !core || !label) return;

      if (!state.visible) {
        root.style.opacity = '0';
        return;
      }

      root.style.opacity = '1';
      root.style.transform = `translate3d(${state.x}px, ${state.y}px, 0)`;

      if (state.gesture !== lastGestureRef.current) {
        lastGestureRef.current = state.gesture;

        if (state.isDragging) {
          ring.style.width = '40px';
          ring.style.height = '40px';
          ring.style.borderColor = '#FACC15';
          ring.style.backgroundColor = 'rgba(250, 204, 21, 0.16)';
          core.style.backgroundColor = '#FDE047';
          core.style.transform = 'scale(1.15)';
          label.textContent = 'Drag';
          label.style.opacity = '1';
          label.style.color = '#FEF08A';
        } else if (state.gesture === 'scroll-up' || state.gesture === 'scroll-down') {
          ring.style.width = '36px';
          ring.style.height = '36px';
          ring.style.borderColor = '#60A5FA';
          ring.style.backgroundColor = 'rgba(96, 165, 250, 0.16)';
          core.style.backgroundColor = '#93C5FD';
          core.style.transform = 'scale(0.9)';
          label.textContent = state.gesture === 'scroll-up' ? 'Scroll Up' : 'Scroll Down';
          label.style.opacity = '1';
          label.style.color = '#BFDBFE';
        } else if (state.isRightPinching || state.gesture === 'right-click') {
          ring.style.width = '38px';
          ring.style.height = '38px';
          ring.style.borderColor = '#818CF8';
          ring.style.backgroundColor = 'rgba(129, 140, 248, 0.2)';
          core.style.backgroundColor = '#A5B4FC';
          core.style.transform = 'scale(1.1)';
          label.textContent = 'Right Click';
          label.style.opacity = '1';
          label.style.color = '#E0E7FF';
        } else if (state.isPinching || state.gesture === 'left-click') {
          ring.style.width = '24px';
          ring.style.height = '24px';
          ring.style.borderColor = '#22D3EE';
          ring.style.backgroundColor = 'rgba(34, 211, 238, 0.25)';
          core.style.backgroundColor = '#FFFFFF';
          core.style.transform = 'scale(1.25)';
          label.textContent = 'Click';
          label.style.opacity = '1';
          label.style.color = '#CFFAFE';
        } else if (state.gesture === 'double-click') {
          ring.style.width = '44px';
          ring.style.height = '44px';
          ring.style.borderColor = '#34D399';
          ring.style.backgroundColor = 'rgba(52, 211, 153, 0.2)';
          core.style.backgroundColor = '#6EE7B7';
          core.style.transform = 'scale(1.2)';
          label.textContent = 'Double Click';
          label.style.opacity = '1';
          label.style.color = '#A7F3D0';
        } else {
          ring.style.width = '30px';
          ring.style.height = '30px';
          ring.style.borderColor = 'rgba(34, 211, 238, 0.85)';
          ring.style.backgroundColor = 'rgba(34, 211, 238, 0.08)';
          core.style.backgroundColor = '#22D3EE';
          core.style.transform = 'scale(1)';
          label.style.opacity = '0';
        }
      }
    },

    pulse(type, x, y) {
      const layer = rippleLayerRef.current;
      if (!layer) return;

      const color =
        type === 'right-click'
          ? 'rgba(129, 140, 248, 0.85)'
          : type === 'double-click'
          ? 'rgba(52, 211, 153, 0.9)'
          : 'rgba(34, 211, 238, 0.9)';

      const count = type === 'double-click' ? 2 : 1;
      for (let i = 0; i < count; i++) {
        const ring = document.createElement('div');
        ring.style.position = 'fixed';
        ring.style.left = `${x}px`;
        ring.style.top = `${y}px`;
        ring.style.width = '18px';
        ring.style.height = '18px';
        ring.style.borderRadius = '9999px';
        ring.style.border = `2px solid ${color}`;
        ring.style.transform = 'translate(-50%, -50%) scale(0.7)';
        ring.style.opacity = '0.95';
        ring.style.pointerEvents = 'none';
        ring.style.transition = 'transform 420ms cubic-bezier(0.16, 1, 0.3, 1), opacity 420ms ease-out';

        layer.appendChild(ring);
        window.setTimeout(() => {
          ring.style.transform = 'translate(-50%, -50%) scale(3.1)';
          ring.style.opacity = '0';
        }, i * 110 + 10);

        window.setTimeout(() => {
          ring.remove();
        }, i * 110 + 480);
      }
    },
  }));

  return (
    <div className="pointer-events-none fixed inset-0 z-50 overflow-hidden" aria-hidden="true">
      <div ref={rippleLayerRef} className="pointer-events-none fixed inset-0" />
      <div
        ref={rootRef}
        className="pointer-events-none fixed left-0 top-0 -translate-x-1/2 -translate-y-1/2 transition-opacity duration-150"
        style={{ opacity: 0, willChange: 'transform, opacity' }}
      >
        <div
          ref={ringRef}
          className="flex items-center justify-center rounded-full border-2 border-cyan-400/85 bg-cyan-400/10 shadow-[0_0_20px_rgba(34,211,238,0.35)] transition-[width,height,border-color,background-color] duration-120"
          style={{ width: '30px', height: '30px' }}
        >
          <div
            ref={coreRef}
            className="h-2.5 w-2.5 rounded-full bg-cyan-300 shadow-[0_0_8px_rgba(255,255,255,0.8)] transition-transform duration-100"
          />
        </div>
        <span
          ref={labelRef}
          className="absolute left-1/2 top-full mt-1.5 -translate-x-1/2 whitespace-nowrap rounded bg-[#070B14]/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide text-cyan-200 border border-slate-700/80 transition-opacity duration-150"
          style={{ opacity: 0 }}
        />
      </div>
    </div>
  );
});
