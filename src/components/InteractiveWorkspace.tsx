import {
  ArrowDownUp,
  Check,
  GripHorizontal,
  Minus,
  MousePointerClick,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { GESTURE_LABELS } from '../config/defaults';
import type { GestureEventLog } from '../types/vision';

export interface DraggableCardItem {
  id: string;
  title: string;
  role: string;
  accent: string;
  zone: 'staging' | 'active';
}

const INITIAL_CARDS: DraggableCardItem[] = [
  { id: 'card-alpha', title: 'Optical Filter', role: 'Low-pass cursor stabilizer', accent: 'text-cyan-300', zone: 'staging' },
  { id: 'card-beta', title: 'Pinch Trigger', role: 'Thumb-index contact sensor', accent: 'text-blue-300', zone: 'staging' },
  { id: 'card-gamma', title: 'Scroll Driver', role: 'Two-finger vertical axis', accent: 'text-sky-300', zone: 'active' },
  { id: 'card-delta', title: 'Landmark Mesh', role: '21-point hand skeleton', accent: 'text-indigo-300', zone: 'active' },
];

const SCROLL_FEED_ITEMS = [
  { id: 'f1', title: 'Hand Tracking Calibration', desc: 'Position your hand 40–70 cm from the lens with even front lighting for crisp 21-point detection.' },
  { id: 'f2', title: 'Single-Hand Pointer Control', desc: 'Move your index fingertip within the inner active zone to sweep smoothly across all four corners.' },
  { id: 'f3', title: 'Pinch Precision', desc: 'Keep the thumb and index pads touching briefly for Left Click; avoid sliding until you want to drag.' },
  { id: 'f4', title: 'Two-Tap Double Click', desc: 'Two crisp thumb-index pinches within half a second trigger a double-click action on interactive cards.' },
  { id: 'f5', title: 'Drag Between Zones', desc: 'Hold a thumb-index pinch over any card below, carry it across the board, and open your fingers to drop.' },
  { id: 'f6', title: 'Two-Finger Context Click', desc: 'Tap your thumb and middle fingertips together to open the custom context menu on the right-click pad.' },
  { id: 'f7', title: 'Dual-Hand Counting', desc: 'Raise both hands simultaneously in frame. Each hand counts 0 to 5 independently and sums to 10.' },
  { id: 'f8', title: 'Local Privacy Guarantee', desc: 'All MediaPipe WASM inference runs inside your browser tab. No webcam frames ever leave your computer.' },
];

export interface InteractiveWorkspaceHandle {
  handleVirtualDragStart: (x: number, y: number) => string | null;
  handleVirtualDragMove: (x: number, y: number) => void;
  handleVirtualDragEnd: (x: number, y: number) => void;
  scrollByDelta: (deltaY: number) => boolean;
  openContextMenuAt: (x: number, y: number, targetLabel: string) => void;
}

interface InteractiveWorkspaceProps {
  logs: GestureEventLog[];
  onClearLogs: () => void;
  onLogAction: (gesture: GestureEventLog['gesture'], target: string, detail?: string) => void;
  scrollTarget: 'panel' | 'page';
  compactHeader?: boolean;
}

export const InteractiveWorkspace = forwardRef<InteractiveWorkspaceHandle, InteractiveWorkspaceProps>(
  function InteractiveWorkspace(
    { logs, onClearLogs, onLogAction, scrollTarget, compactHeader = false },
    ref
  ) {
    const [count, setCount] = useState(0);
    const [doubleClickCount, setDoubleClickCount] = useState(0);
    const [rightClickCount, setRightClickCount] = useState(0);
    const [activePad, setActivePad] = useState<string | null>(null);
    const [cards, setCards] = useState<DraggableCardItem[]>(INITIAL_CARDS);
    const [draggingId, setDraggingId] = useState<string | null>(null);
    const [dragGhostPos, setDragGhostPos] = useState<{ x: number; y: number } | null>(null);
    const [hoverZone, setHoverZone] = useState<'staging' | 'active' | null>(null);
    const [contextMenu, setContextMenu] = useState<{
      x: number;
      y: number;
      target: string;
    } | null>(null);
    const [cardNote, setCardNote] = useState('Right-click or perform a thumb-middle pinch on this card.');
    const [lastUpdatedTag, setLastUpdatedTag] = useState<string | null>(null);

    const scrollPanelRef = useRef<HTMLDivElement | null>(null);
    const stagingZoneRef = useRef<HTMLDivElement | null>(null);
    const activeZoneRef = useRef<HTMLDivElement | null>(null);
    const draggingIdRef = useRef<string | null>(null);

    const detectZoneAt = (x: number, y: number): 'staging' | 'active' | null => {
      const sRect = stagingZoneRef.current?.getBoundingClientRect();
      if (sRect && x >= sRect.left && x <= sRect.right && y >= sRect.top && y <= sRect.bottom) {
        return 'staging';
      }
      const aRect = activeZoneRef.current?.getBoundingClientRect();
      if (aRect && x >= aRect.left && x <= aRect.right && y >= aRect.top && y <= aRect.bottom) {
        return 'active';
      }
      return null;
    };

    const moveCardToZone = (cardId: string, zone: 'staging' | 'active', sourceLabel: string) => {
      setCards((prev) => {
        const card = prev.find((c) => c.id === cardId);
        if (!card || card.zone === zone) return prev;
        onLogAction('drag', card.title, `Moved to ${zone === 'active' ? 'Active Zone' : 'Staging Dock'} (${sourceLabel})`);
        setLastUpdatedTag(`Moved ${card.title} to ${zone === 'active' ? 'Active Zone' : 'Staging Dock'}`);
        return prev.map((c) => (c.id === cardId ? { ...c, zone } : c));
      });
    };

    useImperativeHandle(ref, () => ({
      handleVirtualDragStart(x, y) {
        const el = document.elementFromPoint(x, y) as HTMLElement | null;
        const cardEl = el?.closest('[data-kinetix-drag-id]') as HTMLElement | null;
        const id = cardEl?.dataset.kinetixDragId ?? null;
        if (!id) return null;
        draggingIdRef.current = id;
        setDraggingId(id);
        setDragGhostPos({ x, y });
        setHoverZone(detectZoneAt(x, y));
        return id;
      },

      handleVirtualDragMove(x, y) {
        if (!draggingIdRef.current) return;
        setDragGhostPos({ x, y });
        setHoverZone(detectZoneAt(x, y));
      },

      handleVirtualDragEnd(x, y) {
        const id = draggingIdRef.current;
        if (!id) return;
        const targetZone = detectZoneAt(x, y);
        if (targetZone) {
          moveCardToZone(id, targetZone, 'hand drag');
        }
        draggingIdRef.current = null;
        setDraggingId(null);
        setDragGhostPos(null);
        setHoverZone(null);
      },

      scrollByDelta(deltaY) {
        if (scrollTarget === 'page') {
          window.scrollBy({ top: deltaY * 0.85, behavior: 'auto' });
          return true;
        }
        const panel = scrollPanelRef.current;
        if (!panel) return false;
        panel.scrollTop += deltaY * 0.7;
        return true;
      },

      openContextMenuAt(x, y, targetLabel) {
        const clampedX = Math.min(window.innerWidth - 210, Math.max(12, x));
        const clampedY = Math.min(window.innerHeight - 190, Math.max(12, y));
        setContextMenu({ x: clampedX, y: clampedY, target: targetLabel });
        setRightClickCount((c) => c + 1);
      },
    }));

    const flashPad = (id: string) => {
      setActivePad(id);
      window.setTimeout(() => setActivePad((curr) => (curr === id ? null : curr)), 260);
    };

    const draggingCard = draggingId ? cards.find((c) => c.id === draggingId) : null;
    const stagingCards = cards.filter((c) => c.zone === 'staging');
    const activeCards = cards.filter((c) => c.zone === 'active');

    return (
      <div className="space-y-6">
        {!compactHeader && (
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-2xl font-semibold tracking-tight text-white">
                Interactive Gesture Playground
              </h2>
              <p className="mt-1 text-sm text-slate-400">
                Test clicking, double-clicking, right-clicking, dragging cards, and scrolling with your hand or mouse.
              </p>
            </div>
            {lastUpdatedTag && (
              <span className="font-mono text-xs text-cyan-300">{lastUpdatedTag}</span>
            )}
          </div>
        )}

        {/* Row 1: Gesture Counter + Target Buttons + Right-Click Card */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          {/* Hand-reactive Counter */}
          <div className="glass-panel rounded-2xl p-5 flex flex-col justify-between gap-4">
            <div>
              <h3 className="font-display text-base font-semibold text-white">
                Gesture Counter
              </h3>
              <p className="mt-0.5 text-xs text-slate-400">
                Pinch-click buttons to increment or reset
              </p>
            </div>

            <div className="flex items-baseline justify-between py-2">
              <span className="font-mono text-5xl font-semibold tabular-nums text-white">
                {count}
              </span>
              <span className="text-xs text-slate-500 tabular-nums">
                Dbl: {doubleClickCount} · R-Clk: {rightClickCount}
              </span>
            </div>

            <div className="grid grid-cols-4 gap-2">
              <button
                type="button"
                data-kinetix-label="Decrement Counter"
                onClick={() => {
                  setCount((c) => c - 1);
                  onLogAction('left-click', 'Counter −1');
                }}
                className="inline-flex h-11 items-center justify-center rounded-lg border border-slate-700/80 bg-[#0B1221] text-slate-200 transition-colors hover:border-cyan-400/50 hover:text-cyan-200 cursor-pointer"
                aria-label="Decrement counter"
              >
                <Minus className="h-4 w-4" />
              </button>
              <button
                type="button"
                data-kinetix-label="Increment Counter"
                onClick={() => {
                  setCount((c) => c + 1);
                  onLogAction('left-click', 'Counter +1');
                }}
                className="col-span-2 inline-flex h-11 items-center justify-center gap-1.5 rounded-lg bg-cyan-400 px-3 text-sm font-semibold text-[#04101C] transition-colors hover:bg-cyan-300 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                Add 1
              </button>
              <button
                type="button"
                data-kinetix-label="Reset Counter"
                onClick={() => {
                  setCount(0);
                  onLogAction('left-click', 'Reset Counter');
                }}
                className="inline-flex h-11 items-center justify-center rounded-lg border border-slate-700/80 bg-[#0B1221] text-slate-300 transition-colors hover:border-slate-500 hover:text-white cursor-pointer"
                aria-label="Reset counter"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Click & Double-Click Target Pads */}
          <div className="glass-panel rounded-2xl p-5 flex flex-col justify-between gap-4">
            <div>
              <h3 className="font-display text-base font-semibold text-white">
                Click & Double-Click Targets
              </h3>
              <p className="mt-0.5 text-xs text-slate-400">
                Single pinch to trigger, or two quick pinches to boost
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                data-kinetix-label="Alpha Target"
                onClick={() => {
                  flashPad('alpha');
                  setCount((c) => c + 1);
                  onLogAction('left-click', 'Alpha Target');
                }}
                onDoubleClick={() => {
                  flashPad('alpha-dbl');
                  setDoubleClickCount((d) => d + 1);
                  setCount((c) => c + 5);
                  onLogAction('double-click', 'Alpha Target', '+5 bonus');
                }}
                className={`flex h-24 flex-col items-center justify-center gap-1.5 rounded-xl border text-sm font-medium transition-all cursor-pointer ${
                  activePad === 'alpha' || activePad === 'alpha-dbl'
                    ? 'border-cyan-300 bg-cyan-400/20 text-white scale-[0.98]'
                    : 'border-slate-700/80 bg-[#0B1221]/90 text-slate-200 hover:border-cyan-400/50 hover:bg-cyan-500/8'
                }`}
              >
                <MousePointerClick className="h-5 w-5 text-cyan-300" />
                <span>Target A</span>
                <span className="text-[11px] text-slate-400">+1 / Dbl +5</span>
              </button>

              <button
                type="button"
                data-kinetix-label="Beta Target"
                onClick={() => {
                  flashPad('beta');
                  setCount((c) => c + 2);
                  onLogAction('left-click', 'Beta Target');
                }}
                onDoubleClick={() => {
                  flashPad('beta-dbl');
                  setDoubleClickCount((d) => d + 1);
                  setCount((c) => c + 10);
                  onLogAction('double-click', 'Beta Target', '+10 bonus');
                }}
                className={`flex h-24 flex-col items-center justify-center gap-1.5 rounded-xl border text-sm font-medium transition-all cursor-pointer ${
                  activePad === 'beta' || activePad === 'beta-dbl'
                    ? 'border-blue-300 bg-blue-500/22 text-white scale-[0.98]'
                    : 'border-slate-700/80 bg-[#0B1221]/90 text-slate-200 hover:border-blue-400/50 hover:bg-blue-500/8'
                }`}
              >
                <Check className="h-5 w-5 text-blue-300" />
                <span>Target B</span>
                <span className="text-[11px] text-slate-400">+2 / Dbl +10</span>
              </button>
            </div>
          </div>

          {/* Right-Click Context Zone */}
          <div
            data-kinetix-label="Context Action Card"
            onContextMenu={(e) => {
              e.preventDefault();
              setRightClickCount((c) => c + 1);
              setContextMenu({
                x: Math.min(window.innerWidth - 210, e.clientX),
                y: Math.min(window.innerHeight - 190, e.clientY),
                target: 'Context Action Card',
              });
              onLogAction('right-click', 'Context Action Card');
            }}
            className="glass-panel rounded-2xl p-5 flex flex-col justify-between gap-3 transition-colors hover:border-indigo-400/45"
          >
            <div>
              <h3 className="font-display text-base font-semibold text-white">
                Right-Click Context Zone
              </h3>
              <p className="mt-0.5 text-xs text-slate-400">
                Pinch thumb + middle finger over this card
              </p>
            </div>

            <div className="rounded-xl border border-dashed border-indigo-400/35 bg-indigo-500/6 p-4 text-sm text-indigo-100/90">
              {cardNote}
            </div>

            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Triggers custom menu</span>
              <span className="font-mono tabular-nums text-indigo-300">
                {rightClickCount} triggered
              </span>
            </div>
          </div>
        </div>

        {/* Row 2: Draggable Cards Board */}
        <div className="glass-panel rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-800/80">
            <div>
              <h3 className="font-display text-base font-semibold text-white">
                Drag and Drop Board
              </h3>
              <p className="mt-0.5 text-xs text-slate-400">
                Hold a thumb-index pinch over a card to pick it up, move across zones, and release to drop.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setCards(INITIAL_CARDS);
                setLastUpdatedTag('Board reset');
              }}
              className="text-xs font-medium text-slate-400 hover:text-cyan-300 transition-colors cursor-pointer"
            >
              Reset layout
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            {/* Staging Dock */}
            <div
              ref={stagingZoneRef}
              onDragOver={(e) => {
                e.preventDefault();
                setHoverZone('staging');
              }}
              onDragLeave={() => setHoverZone(null)}
              onDrop={(e) => {
                e.preventDefault();
                const id = e.dataTransfer.getData('text/plain');
                if (id) moveCardToZone(id, 'staging', 'mouse drag');
                setHoverZone(null);
              }}
              className={`min-h-[168px] rounded-xl border border-dashed p-3.5 transition-colors ${
                hoverZone === 'staging'
                  ? 'border-cyan-400 bg-cyan-500/8'
                  : 'border-slate-700/80 bg-[#080E1B]/70'
              }`}
            >
              <div className="mb-3 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-300">Staging Dock</span>
                <span className="font-mono text-slate-500 tabular-nums">{stagingCards.length} items</span>
              </div>
              <div className="space-y-2.5">
                {stagingCards.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    Drop cards here from Active Zone
                  </p>
                ) : (
                  stagingCards.map((card) => (
                    <div
                      key={card.id}
                      draggable
                      data-kinetix-drag-id={card.id}
                      onDragStart={(e) => e.dataTransfer.setData('text/plain', card.id)}
                      className={`flex items-center justify-between gap-3 rounded-lg border border-slate-700/80 bg-[#111A2E] px-3.5 py-3 transition-all cursor-grab active:cursor-grabbing hover:border-cyan-400/50 ${
                        draggingId === card.id ? 'opacity-40 border-cyan-400' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <p className={`text-sm font-semibold ${card.accent}`}>{card.title}</p>
                        <p className="text-xs text-slate-400 truncate">{card.role}</p>
                      </div>
                      <GripHorizontal className="h-4 w-4 text-slate-500 shrink-0" />
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Active Zone */}
            <div
              ref={activeZoneRef}
              onDragOver={(e) => {
                e.preventDefault();
                setHoverZone('active');
              }}
              onDragLeave={() => setHoverZone(null)}
              onDrop={(e) => {
                e.preventDefault();
                const id = e.dataTransfer.getData('text/plain');
                if (id) moveCardToZone(id, 'active', 'mouse drag');
                setHoverZone(null);
              }}
              className={`min-h-[168px] rounded-xl border border-dashed p-3.5 transition-colors ${
                hoverZone === 'active'
                  ? 'border-cyan-400 bg-cyan-500/8'
                  : 'border-slate-700/80 bg-[#080E1B]/70'
              }`}
            >
              <div className="mb-3 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-300">Active Zone</span>
                <span className="font-mono text-slate-500 tabular-nums">{activeCards.length} items</span>
              </div>
              <div className="space-y-2.5">
                {activeCards.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    Drop cards here from Staging Dock
                  </p>
                ) : (
                  activeCards.map((card) => (
                    <div
                      key={card.id}
                      draggable
                      data-kinetix-drag-id={card.id}
                      onDragStart={(e) => e.dataTransfer.setData('text/plain', card.id)}
                      className={`flex items-center justify-between gap-3 rounded-lg border border-slate-700/80 bg-[#111A2E] px-3.5 py-3 transition-all cursor-grab active:cursor-grabbing hover:border-cyan-400/50 ${
                        draggingId === card.id ? 'opacity-40 border-cyan-400' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <p className={`text-sm font-semibold ${card.accent}`}>{card.title}</p>
                        <p className="text-xs text-slate-400 truncate">{card.role}</p>
                      </div>
                      <GripHorizontal className="h-4 w-4 text-slate-500 shrink-0" />
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Row 3: Scrollable Feed + Real Gesture Event Log */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
          {/* Scrollable Content Feed */}
          <div className="glass-panel rounded-2xl p-5 lg:col-span-3">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
              <div>
                <h3 className="font-display text-base font-semibold text-white">
                  Scrollable Feed
                </h3>
                <p className="mt-0.5 text-xs text-slate-400">
                  Extend index + middle fingers and move vertically ({scrollTarget === 'page' ? 'Page scroll mode' : 'Panel scroll mode'})
                </p>
              </div>
              <ArrowDownUp className="h-4 w-4 text-cyan-400 shrink-0" />
            </div>

            <div
              ref={scrollPanelRef}
              className="kinetix-scroll mt-3 h-56 space-y-2.5 overflow-y-auto pr-2"
            >
              {SCROLL_FEED_ITEMS.map((item, idx) => (
                <div
                  key={item.id}
                  className="rounded-lg border border-slate-800/80 bg-[#0A1120] p-3.5"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <h4 className="text-sm font-semibold text-slate-100">
                      0{idx + 1}. {item.title}
                    </h4>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-400">{item.desc}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Live Gesture Action Log */}
          <div className="glass-panel rounded-2xl p-5 lg:col-span-2 flex flex-col">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
              <h3 className="font-display text-base font-semibold text-white">
                Recent Actions
              </h3>
              {logs.length > 0 && (
                <button
                  type="button"
                  onClick={onClearLogs}
                  className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  <Trash2 className="h-3 w-3" />
                  Clear
                </button>
              )}
            </div>

            <div className="kinetix-scroll mt-3 h-56 overflow-y-auto pr-1">
              {logs.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center text-center px-3">
                  <p className="text-sm font-medium text-slate-400">No gesture actions yet</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Click a target, drag a card, or trigger a right-click gesture to record events here.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-slate-800/70">
                  {logs.map((entry) => (
                    <li key={entry.id} className="py-2.5 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-200 truncate">
                          {GESTURE_LABELS[entry.gesture]} · {entry.target}
                        </p>
                        {entry.detail && (
                          <p className="text-[11px] text-slate-500 truncate">{entry.detail}</p>
                        )}
                      </div>
                      <span className="font-mono text-[10px] text-slate-500 tabular-nums shrink-0">
                        {entry.timestamp}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>

        {/* Floating drag ghost for virtual hand dragging */}
        {draggingCard && dragGhostPos && (
          <div
            className="pointer-events-none fixed z-40 -translate-x-1/2 -translate-y-1/2 rounded-xl border border-yellow-400/70 bg-[#142038]/95 px-4 py-2.5 shadow-[0_12px_40px_rgba(0,0,0,0.6)]"
            style={{ left: `${dragGhostPos.x}px`, top: `${dragGhostPos.y}px` }}
          >
            <p className="text-sm font-semibold text-yellow-200">{draggingCard.title}</p>
            <p className="text-[11px] text-slate-400">Release pinch to drop</p>
          </div>
        )}

        {/* Custom Right-Click Context Menu */}
        {contextMenu && (
          <>
            <div
              className="fixed inset-0 z-50"
              onClick={() => setContextMenu(null)}
              onContextMenu={(e) => {
                e.preventDefault();
                setContextMenu(null);
              }}
            />
            <div
              role="menu"
              className="glass-panel-elevated fixed z-50 w-48 rounded-xl p-1.5 shadow-2xl"
              style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
            >
              <p className="px-2.5 py-1.5 text-[11px] font-medium text-slate-400 border-b border-slate-700/70 mb-1 truncate">
                {contextMenu.target}
              </p>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setCount((c) => c + 10);
                  setCardNote('Applied +10 boost via right-click context menu.');
                  onLogAction('left-click', 'Context Menu', 'Boost +10');
                  setContextMenu(null);
                }}
                className="flex w-full items-center rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-100 hover:bg-cyan-500/18 hover:text-cyan-200 cursor-pointer"
              >
                Boost counter (+10)
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setCards(INITIAL_CARDS);
                  setCardNote('Draggable board reset from context menu.');
                  onLogAction('left-click', 'Context Menu', 'Reset board');
                  setContextMenu(null);
                }}
                className="flex w-full items-center rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-100 hover:bg-cyan-500/18 hover:text-cyan-200 cursor-pointer"
              >
                Reset drag board
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setCardNote('Context menu dismissed cleanly.');
                  setContextMenu(null);
                }}
                className="flex w-full items-center rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
              >
                Close menu
              </button>
            </div>
          </>
        )}
      </div>
    );
  }
);
