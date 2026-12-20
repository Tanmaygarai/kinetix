import type { ReactNode } from 'react';

interface GestureGuideItem {
  id: string;
  title: string;
  action: string;
  description: string;
  tip: string;
  diagram: ReactNode;
}

function HandBase({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 180 150" className="h-36 w-full" fill="none" aria-hidden="true">
      {/* Subtle coordinate crosshair */}
      <line x1="90" y1="10" x2="90" y2="140" stroke="rgba(148,163,184,0.08)" strokeDasharray="3 4" />
      <line x1="18" y1="75" x2="162" y2="75" stroke="rgba(148,163,184,0.08)" strokeDasharray="3 4" />
      {children}
    </svg>
  );
}

const GESTURES: GestureGuideItem[] = [
  {
    id: 'move',
    title: 'Move Cursor',
    action: 'Index Finger Extended',
    description: 'Raise your index finger and move your hand smoothly in front of the webcam to guide the on-screen cursor.',
    tip: 'Your hand only needs to travel inside the center frame corners to reach all four screen edges.',
    diagram: (
      <HandBase>
        {/* Palm */}
        <path d="M62 118 L58 84 Q60 72 72 72 L106 72 Q118 72 118 86 L112 118 Z" fill="#0F1B33" stroke="#334155" strokeWidth="1.5" />
        {/* Folded thumb */}
        <path d="M60 98 L48 92 L46 80" stroke="#475569" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        {/* Extended index */}
        <path d="M72 74 L72 28" stroke="#22D3EE" strokeWidth="3.5" strokeLinecap="round" />
        <circle cx="72" cy="28" r="7" fill="rgba(34,211,238,0.22)" stroke="#22D3EE" strokeWidth="1.8" />
        <circle cx="72" cy="28" r="2.8" fill="#FFFFFF" />
        {/* Motion trail arrows */}
        <path d="M90 28 L120 28" stroke="#22D3EE" strokeWidth="1.4" strokeDasharray="3 3" />
        <path d="M116 24 L122 28 L116 32" stroke="#22D3EE" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        {/* Folded middle, ring, pinky */}
        <path d="M86 74 L86 90" stroke="#475569" strokeWidth="2.5" strokeLinecap="round" />
        <path d="M100 76 L100 92" stroke="#475569" strokeWidth="2.5" strokeLinecap="round" />
        <path d="M112 80 L112 94" stroke="#475569" strokeWidth="2.5" strokeLinecap="round" />
      </HandBase>
    ),
  },
  {
    id: 'left-click',
    title: 'Left Click',
    action: 'Thumb + Index Pinch',
    description: 'Bring the tips of your thumb and index finger together in a quick tap, then release immediately to trigger a left click.',
    tip: 'Hold stays silent — clicking only triggers once per pinch cycle to avoid accidental repeat clicks.',
    diagram: (
      <HandBase>
        <path d="M68 122 L62 88 Q64 78 76 78 L110 78 Q122 78 120 92 L112 122 Z" fill="#0F1B33" stroke="#334155" strokeWidth="1.5" />
        {/* Thumb arching to meet index */}
        <path d="M64 102 Q54 78 68 54" stroke="#60A5FA" strokeWidth="3.2" strokeLinecap="round" />
        {/* Index curving to meet thumb */}
        <path d="M78 78 Q82 54 68 54" stroke="#22D3EE" strokeWidth="3.2" strokeLinecap="round" />
        {/* Pinch spark ring */}
        <circle cx="68" cy="54" r="10" fill="rgba(34,211,238,0.18)" stroke="#22D3EE" strokeWidth="1.8" />
        <circle cx="68" cy="54" r="3.5" fill="#FFFFFF" />
        {/* Other fingers relaxed */}
        <path d="M93 78 L96 42" stroke="#475569" strokeWidth="2.4" strokeLinecap="round" />
        <path d="M106 80 L110 48" stroke="#475569" strokeWidth="2.4" strokeLinecap="round" />
        <path d="M117 86 L124 62" stroke="#475569" strokeWidth="2.4" strokeLinecap="round" />
      </HandBase>
    ),
  },
  {
    id: 'right-click',
    title: 'Right Click',
    action: 'Thumb + Middle Pinch',
    description: 'Touch your thumb tip and middle fingertip together while keeping your index finger relaxed to trigger a single right-click.',
    tip: 'Clearly separated from Left Click so hovering or clicking buttons never misfires a context menu.',
    diagram: (
      <HandBase>
        <path d="M68 122 L62 88 Q64 78 76 78 L110 78 Q122 78 120 92 L112 122 Z" fill="#0F1B33" stroke="#334155" strokeWidth="1.5" />
        {/* Index stays up */}
        <path d="M78 78 L74 34" stroke="#475569" strokeWidth="2.4" strokeLinecap="round" />
        {/* Thumb arching to middle */}
        <path d="M64 102 Q74 82 88 54" stroke="#818CF8" strokeWidth="3.2" strokeLinecap="round" />
        {/* Middle meeting thumb */}
        <path d="M93 78 Q98 62 88 54" stroke="#A5B4FC" strokeWidth="3.2" strokeLinecap="round" />
        <circle cx="88" cy="54" r="10" fill="rgba(129,140,248,0.22)" stroke="#818CF8" strokeWidth="1.8" />
        <circle cx="88" cy="54" r="3.5" fill="#E0E7FF" />
        {/* Ring & pinky */}
        <path d="M106 80 L112 46" stroke="#475569" strokeWidth="2.4" strokeLinecap="round" />
        <path d="M117 86 L126 60" stroke="#475569" strokeWidth="2.4" strokeLinecap="round" />
      </HandBase>
    ),
  },
  {
    id: 'double-click',
    title: 'Double Click',
    action: 'Two Quick Pinches',
    description: 'Perform two crisp thumb-index pinches within half a second to fire a double-click event on targets and cards.',
    tip: 'Watch for the emerald double-ring ripple around the virtual cursor to confirm recognition.',
    diagram: (
      <HandBase>
        <path d="M68 122 L62 88 Q64 78 76 78 L110 78 Q122 78 120 92 L112 122 Z" fill="#0F1B33" stroke="#334155" strokeWidth="1.5" />
        <path d="M64 102 Q54 78 68 54" stroke="#34D399" strokeWidth="3" strokeLinecap="round" />
        <path d="M78 78 Q82 54 68 54" stroke="#34D399" strokeWidth="3" strokeLinecap="round" />
        {/* Double concentric pulse rings */}
        <circle cx="68" cy="54" r="9" fill="rgba(52,211,153,0.18)" stroke="#34D399" strokeWidth="1.6" />
        <circle cx="68" cy="54" r="18" stroke="rgba(52,211,153,0.5)" strokeWidth="1.2" strokeDasharray="3 3" />
        <text x="96" y="42" fill="#6EE7B7" fontSize="11" fontFamily="JetBrains Mono, monospace" fontWeight="600">
          ×2
        </text>
        <path d="M93 78 L96 48" stroke="#475569" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M106 80 L110 52" stroke="#475569" strokeWidth="2.2" strokeLinecap="round" />
      </HandBase>
    ),
  },
  {
    id: 'drag',
    title: 'Drag and Drop',
    action: 'Hold Pinch & Move',
    description: 'Press thumb and index fingertips together over a draggable card, hold briefly, move across zones, then open to drop.',
    tip: 'If your hand momentarily leaves the camera view, Kinetix safely drops the card so nothing gets stuck.',
    diagram: (
      <HandBase>
        <path d="M54 122 L48 88 Q50 78 62 78 L94 78 Q106 78 104 92 L96 122 Z" fill="#0F1B33" stroke="#334155" strokeWidth="1.5" />
        <path d="M50 102 Q42 78 56 54" stroke="#FACC15" strokeWidth="3" strokeLinecap="round" />
        <path d="M64 78 Q68 54 56 54" stroke="#FACC15" strokeWidth="3" strokeLinecap="round" />
        <circle cx="56" cy="54" r="8" fill="rgba(250,204,21,0.22)" stroke="#FACC15" strokeWidth="1.8" />
        {/* Drag arc & destination box */}
        <path d="M68 54 Q102 36 130 56" stroke="#FACC15" strokeWidth="1.6" strokeDasharray="4 3" />
        <path d="M126 50 L132 58 L122 58" stroke="#FACC15" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="118" y="68" width="38" height="28" rx="5" fill="rgba(250,204,21,0.08)" stroke="rgba(250,204,21,0.55)" strokeWidth="1.4" strokeDasharray="3 3" />
      </HandBase>
    ),
  },
  {
    id: 'scroll',
    title: 'Scroll',
    action: 'Index + Middle Vertical Move',
    description: 'Extend your index and middle fingers together (keep ring and pinky curled), then glide your hand smoothly up or down.',
    tip: 'Switch between scrolling the Interactive Feed panel or the entire page inside Settings.',
    diagram: (
      <HandBase>
        <path d="M64 122 L60 88 Q62 76 74 76 L106 76 Q118 76 116 90 L110 122 Z" fill="#0F1B33" stroke="#334155" strokeWidth="1.5" />
        {/* Two extended fingers */}
        <path d="M76 76 L72 30" stroke="#38BDF8" strokeWidth="3.2" strokeLinecap="round" />
        <path d="M92 76 L96 26" stroke="#38BDF8" strokeWidth="3.2" strokeLinecap="round" />
        <circle cx="72" cy="30" r="4.5" fill="#070B14" stroke="#38BDF8" strokeWidth="2" />
        <circle cx="96" cy="26" r="4.5" fill="#070B14" stroke="#38BDF8" strokeWidth="2" />
        {/* Folded ring, pinky, thumb */}
        <path d="M60 98 L48 92" stroke="#475569" strokeWidth="2.4" strokeLinecap="round" />
        <path d="M104 78 L104 94" stroke="#475569" strokeWidth="2.4" strokeLinecap="round" />
        <path d="M114 82 L114 96" stroke="#475569" strokeWidth="2.4" strokeLinecap="round" />
        {/* Vertical scroll arrows */}
        <line x1="138" y1="30" x2="138" y2="86" stroke="#38BDF8" strokeWidth="1.6" />
        <path d="M132 38 L138 30 L144 38" stroke="#38BDF8" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M132 78 L138 86 L144 78" stroke="#38BDF8" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </HandBase>
    ),
  },
];

export function GestureGuideView({ onOpenDashboard }: { onOpenDashboard: () => void }) {
  return (
    <div className="mx-auto max-w-7xl px-5 py-10 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800/80 pb-6">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-white">
            Gesture Control Reference
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-400 leading-relaxed">
            Every action maps to a physically distinct hand posture derived from MediaPipe&apos;s 21 landmarks, minimizing accidental triggers when switching between moving, clicking, and scrolling.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenDashboard}
          className="inline-flex items-center justify-center rounded-lg bg-cyan-400 px-4 py-2 text-xs font-semibold text-[#04101C] transition-colors hover:bg-cyan-300 whitespace-nowrap shrink-0 cursor-pointer"
        >
          Try in Dashboard
        </button>
      </div>

      <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
        {GESTURES.map((g, idx) => (
          <article key={g.id} className="glass-panel rounded-2xl p-5 flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="font-display text-lg font-semibold text-white">
                  0{idx + 1}. {g.title}
                </h2>
              </div>
              <p className="mt-0.5 font-mono text-xs text-cyan-300">{g.action}</p>

              <div className="my-4 rounded-xl border border-slate-800/80 bg-[#070D1A] p-2">
                {g.diagram}
              </div>

              <p className="text-sm leading-relaxed text-slate-300">{g.description}</p>
            </div>

            <p className="border-t border-slate-800/80 pt-3 text-xs leading-relaxed text-slate-400">
              {g.tip}
            </p>
          </article>
        ))}
      </div>

      {/* Two-Hand Finger Counting section */}
      <section className="glass-panel mt-8 rounded-2xl p-6 sm:p-8">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-7">
            <h2 className="font-display text-2xl font-semibold text-white">
              Two-Hand Finger Counting
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-400 max-w-2xl">
              Hold up one or both hands facing the camera. Kinetix classifies Left and Right hands independently, measures joint angles and palm-normalized distances for all five digits on each hand, and displays the combined total from 0 to 10 in real time.
            </p>
          </div>
          <div className="lg:col-span-5 grid grid-cols-3 gap-3 text-center">
            <div className="rounded-xl border border-slate-800/80 bg-[#080E1C] p-4">
              <p className="text-[11px] text-slate-400">Left Hand</p>
              <p className="mt-1 font-mono text-2xl font-semibold text-blue-300 tabular-nums">3</p>
            </div>
            <div className="rounded-xl border border-slate-800/80 bg-[#080E1C] p-4">
              <p className="text-[11px] text-slate-400">Right Hand</p>
              <p className="mt-1 font-mono text-2xl font-semibold text-cyan-300 tabular-nums">5</p>
            </div>
            <div className="rounded-xl border border-cyan-500/35 bg-cyan-500/8 p-4">
              <p className="text-[11px] text-cyan-200">Total</p>
              <p className="mt-1 font-mono text-2xl font-semibold text-white tabular-nums">8</p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
