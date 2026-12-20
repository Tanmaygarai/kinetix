import { Menu, X } from 'lucide-react';
import { useState } from 'react';
import type { AppRoute, CameraStatus } from '../types/vision';

interface TopNavProps {
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  cameraStatus: CameraStatus;
  onToggleCamera: () => void;
}

const NAV_ITEMS: Array<{ id: AppRoute; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'playground', label: 'Playground' },
  { id: 'gestures', label: 'Gestures' },
  { id: 'settings', label: 'Settings' },
];

export function TopNav({ activeRoute, onNavigate, cameraStatus, onToggleCamera }: TopNavProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const isLiveRoute = activeRoute === 'dashboard' || activeRoute === 'playground';
  const isCameraRunning =
    cameraStatus === 'active' || cameraStatus === 'requesting' || cameraStatus === 'loading-model';

  const handlePrimaryAction = () => {
    setMobileOpen(false);
    if (!isLiveRoute) {
      onNavigate('dashboard');
      return;
    }
    onToggleCamera();
  };

  const primaryLabel = !isLiveRoute
    ? 'Open Controller'
    : isCameraRunning
    ? 'Stop Camera'
    : 'Start Camera';

  return (
    <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#070B14]/88 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-5 sm:px-6 lg:px-8">
        {/* Zone 1: Single text element wordmark */}
        <button
          type="button"
          onClick={() => {
            setMobileOpen(false);
            onNavigate('overview');
          }}
          className="font-display text-xl font-semibold tracking-tight text-white transition-colors hover:text-cyan-300 whitespace-nowrap shrink-0 cursor-pointer"
        >
          Kinetix
        </button>

        {/* Zone 2: 5 concise single-line navigation links */}
        <nav className="hidden md:flex items-center gap-7" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const active = activeRoute === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active ? 'text-cyan-300' : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {item.label}
                {active && (
                  <span className="absolute inset-x-0 -bottom-[21px] h-[2px] bg-cyan-400" aria-hidden="true" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handlePrimaryAction}
            className={`hidden sm:inline-flex items-center justify-center rounded-lg px-4 py-2 text-xs font-semibold transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
              isLiveRoute && isCameraRunning
                ? 'border border-rose-500/50 bg-rose-500/12 text-rose-200 hover:bg-rose-500/20'
                : 'bg-cyan-400 text-[#04101C] shadow-[0_0_24px_rgba(34,211,238,0.22)] hover:bg-cyan-300'
            }`}
          >
            {primaryLabel}
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="inline-flex md:hidden items-center justify-center rounded-lg border border-slate-700/80 p-2 text-slate-300 hover:text-white hover:border-slate-500 cursor-pointer"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile menu drawer */}
      {mobileOpen && (
        <div className="md:hidden border-t border-slate-800/80 bg-[#070B14]/98 px-5 py-4">
          <nav className="flex flex-col gap-1" aria-label="Mobile navigation">
            {NAV_ITEMS.map((item) => {
              const active = activeRoute === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onNavigate(item.id);
                    setMobileOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors cursor-pointer ${
                    active ? 'bg-cyan-500/12 text-cyan-300' : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
          <button
            type="button"
            onClick={handlePrimaryAction}
            className={`mt-3 flex w-full items-center justify-center rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors cursor-pointer ${
              isLiveRoute && isCameraRunning
                ? 'border border-rose-500/50 bg-rose-500/15 text-rose-200'
                : 'bg-cyan-400 text-[#04101C]'
            }`}
          >
            {primaryLabel}
          </button>
        </div>
      )}
    </header>
  );
}
