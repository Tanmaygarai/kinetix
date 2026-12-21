import { Menu, X } from 'lucide-react';
import { useState } from 'react';
import type { AppRoute, CameraStatus, InputMode, MobileConnectionStatus } from '../types/vision';

interface TopNavProps {
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  cameraStatus: CameraStatus;
  onToggleCamera: () => void;
  inputMode?: InputMode;
  mobileStatus?: MobileConnectionStatus;
  onToggleMobile?: () => void;
}

const NAV_ITEMS: Array<{ id: AppRoute; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'playground', label: 'Playground' },
  { id: 'studio', label: '3D Gesture Studio' },
  { id: 'scanner', label: 'Object Scanner' },
  { id: 'gestures', label: 'Gestures' },
  { id: 'settings', label: 'Settings' },
];

export function TopNav({
  activeRoute,
  onNavigate,
  cameraStatus,
  onToggleCamera,
  inputMode = 'webcam',
  mobileStatus = 'disconnected',
  onToggleMobile,
}: TopNavProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const isLiveRoute =
    activeRoute === 'dashboard' ||
    activeRoute === 'playground' ||
    activeRoute === 'studio' ||
    activeRoute === 'scanner';
  const isMobileMode =
    (activeRoute === 'dashboard' || activeRoute === 'playground') && inputMode === 'mobile-screen';
  const isCameraRunning =
    cameraStatus === 'active' || cameraStatus === 'requesting' || cameraStatus === 'loading-model';
  const isMobileActive =
    mobileStatus !== 'disconnected' && mobileStatus !== 'error';

  const handlePrimaryAction = () => {
    setMobileOpen(false);
    if (!isLiveRoute) {
      onNavigate('dashboard');
      return;
    }
    if (isMobileMode && onToggleMobile) {
      onToggleMobile();
      return;
    }
    onToggleCamera();
  };

  const primaryLabel = !isLiveRoute
    ? 'Open Controller'
    : isMobileMode
    ? isMobileActive
      ? 'Disconnect'
      : 'Connect Mobile'
    : isCameraRunning
    ? 'Stop Camera'
    : 'Start Camera';

  const isStopTone = isLiveRoute && (isMobileMode ? isMobileActive : isCameraRunning);

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/92 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 lg:gap-8 px-5 sm:px-6 lg:px-8">
        {/* Zone 1: Single text element wordmark */}
        <button
          type="button"
          onClick={() => {
            setMobileOpen(false);
            onNavigate('overview');
          }}
          className="font-display text-xl font-semibold tracking-tight text-slate-900 transition-colors hover:text-sky-600 whitespace-nowrap shrink-0 cursor-pointer"
        >
          Kinetix
        </button>

        {/* Zone 2: Single-line navigation links */}
        <nav className="hidden md:flex items-center gap-3.5 lg:gap-5" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const active = activeRoute === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active ? 'text-sky-600' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
                {active && (
                  <span className="absolute inset-x-0 -bottom-[21px] h-[2px] bg-sky-600" aria-hidden="true" />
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
              isStopTone
                ? 'border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                : 'bg-sky-600 text-white shadow-sm hover:bg-sky-700'
            }`}
          >
            {primaryLabel}
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="inline-flex md:hidden items-center justify-center rounded-lg border border-slate-200 p-2 text-slate-700 hover:text-slate-900 hover:border-slate-300 cursor-pointer"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile menu drawer */}
      {mobileOpen && (
        <div className="md:hidden border-t border-slate-200 bg-white px-5 py-4">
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
                    active ? 'bg-sky-50 text-sky-700' : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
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
              isStopTone
                ? 'border border-rose-200 bg-rose-50 text-rose-700'
                : 'bg-sky-600 text-white'
            }`}
          >
            {primaryLabel}
          </button>
        </div>
      )}
    </header>
  );
}
