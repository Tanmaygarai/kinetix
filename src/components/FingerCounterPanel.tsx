import type { FingerStates, TrackedHandSummary } from '../types/vision';

interface FingerCounterPanelProps {
  leftHand: TrackedHandSummary;
  rightHand: TrackedHandSummary;
  totalFingers: number;
  enabled: boolean;
  cameraActive: boolean;
  activeControlHand: 'Left' | 'Right' | null;
}

const FINGER_LIST: Array<{ key: keyof FingerStates; short: string; label: string }> = [
  { key: 'thumb', short: 'T', label: 'Thumb' },
  { key: 'index', short: 'I', label: 'Index' },
  { key: 'middle', short: 'M', label: 'Middle' },
  { key: 'ring', short: 'R', label: 'Ring' },
  { key: 'pinky', short: 'P', label: 'Pinky' },
];

function HandColumn({
  hand,
  accent,
  isControl,
  cameraActive,
}: {
  hand: TrackedHandSummary;
  accent: 'blue' | 'cyan';
  isControl: boolean;
  cameraActive: boolean;
}) {
  const colorText = accent === 'cyan' ? 'text-cyan-300' : 'text-blue-300';
  const activeBar =
    accent === 'cyan'
      ? 'bg-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.45)]'
      : 'bg-blue-400 shadow-[0_0_12px_rgba(96,165,250,0.45)]';

  return (
    <div className="flex flex-col justify-between gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <div>
          <p className="text-xs font-medium text-slate-300">
            {hand.label} Hand
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {!cameraActive
              ? 'Standby'
              : hand.detected
              ? isControl
                ? 'Detected · Pointer'
                : 'Detected'
              : 'Not visible'}
          </p>
        </div>
        <span
          className={`font-mono text-3xl font-semibold tabular-nums leading-none ${
            hand.detected ? colorText : 'text-slate-600'
          }`}
        >
          {hand.detected ? hand.fingerCount : '0'}
        </span>
      </div>

      {/* 5 individual finger extension meters */}
      <div className="grid grid-cols-5 gap-1.5" aria-label={`${hand.label} hand finger extension`}>
        {FINGER_LIST.map((f) => {
          const extended = hand.detected && hand.fingers[f.key];
          return (
            <div key={f.key} className="flex flex-col items-center gap-1.5">
              <div className="h-10 w-full rounded bg-slate-900/90 border border-slate-800/80 p-1 flex items-end overflow-hidden">
                <div
                  className={`w-full rounded-sm transition-all duration-150 ${
                    extended ? `${activeBar} h-full` : 'bg-slate-700/70 h-2'
                  }`}
                />
              </div>
              <span
                className={`font-mono text-[10px] ${
                  extended ? 'text-slate-200 font-semibold' : 'text-slate-500'
                }`}
                title={`${f.label}: ${extended ? 'Extended' : 'Folded'}`}
              >
                {f.short}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function FingerCounterPanel({
  leftHand,
  rightHand,
  totalFingers,
  enabled,
  cameraActive,
  activeControlHand,
}: FingerCounterPanelProps) {
  return (
    <section className="glass-panel rounded-2xl p-5">
      <div className="flex items-baseline justify-between gap-4 border-b border-slate-800/80 pb-3.5">
        <div>
          <h2 className="font-display text-base font-semibold text-white">
            Two-Hand Finger Counter
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Independent real-time count from 21 hand landmarks per hand
          </p>
        </div>

        <div className="text-right shrink-0">
          <p className="text-[11px] font-medium text-slate-400">Combined Total</p>
          <p className="font-mono text-4xl font-semibold tabular-nums leading-tight text-white">
            {enabled ? totalFingers : '—'}
            {enabled && <span className="ml-1 text-sm font-normal text-slate-500">/ 10</span>}
          </p>
        </div>
      </div>

      {!enabled ? (
        <p className="mt-4 text-sm text-slate-400">
          Finger counter display is currently disabled. Enable it in Settings to view live counts for both hands.
        </p>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-5 sm:grid-cols-2 sm:gap-6">
          <HandColumn
            hand={leftHand}
            accent="blue"
            isControl={activeControlHand === 'Left'}
            cameraActive={cameraActive}
          />
          <HandColumn
            hand={rightHand}
            accent="cyan"
            isControl={activeControlHand === 'Right'}
            cameraActive={cameraActive}
          />
        </div>
      )}
    </section>
  );
}
