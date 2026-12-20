import { RefreshCw, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import type { UserSettings } from '../types/vision';
import type { VideoDeviceOption } from '../vision/useHandTracker';

interface SettingsViewProps {
  settings: UserSettings;
  availableCameras: VideoDeviceOption[];
  selectedDeviceId: string;
  onSelectCamera: (deviceId: string) => void;
  onRefreshCameras: () => Promise<VideoDeviceOption[]>;
  onChange: (patch: Partial<UserSettings>) => void;
  onReset: () => void;
}

function ToggleRow({
  label,
  description,
  checked,
  onToggle,
}: {
  label: string;
  description: string;
  checked: boolean;
  onToggle: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-6 py-4">
      <div className="min-w-0">
        <p className="text-sm font-medium text-white">{label}</p>
        <p className="mt-0.5 text-xs text-slate-400 leading-relaxed">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onToggle(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
          checked
            ? 'border-cyan-400 bg-cyan-400/90'
            : 'border-slate-700 bg-slate-800'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-[#060C18] transition-transform ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    </div>
  );
}

export function SettingsView({
  settings,
  availableCameras,
  selectedDeviceId,
  onSelectCamera,
  onRefreshCameras,
  onChange,
  onReset,
}: SettingsViewProps) {
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshCameras();
    } finally {
      window.setTimeout(() => setRefreshing(false), 300);
    }
  };

  return (
    <div className="mx-auto max-w-4xl px-5 py-10 sm:px-6 lg:px-8 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-800/80 pb-5">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-white">
            Controller Settings
          </h1>
          <p className="mt-1.5 text-sm text-slate-400">
            Calibrate pointer speed, gesture sensitivity, overlay visibility, and camera behavior. Saved automatically in your browser.
          </p>
        </div>

        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#0B1221] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-cyan-400/50 hover:text-cyan-200 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset Settings
        </button>
      </div>

      {/* Motion & Calibration Sliders */}
      <section className="glass-panel rounded-2xl p-6 space-y-6">
        <h2 className="font-display text-base font-semibold text-white border-b border-slate-800/80 pb-3">
          Pointer & Gesture Calibration
        </h2>

        <div className="space-y-5">
          <div>
            <div className="flex items-baseline justify-between gap-4">
              <label htmlFor="cursor-sens" className="text-sm font-medium text-white">
                Cursor Sensitivity
              </label>
              <span className="font-mono text-xs text-cyan-300 tabular-nums">
                {settings.cursorSensitivity.toFixed(2)}×
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              Higher sensitivity covers the screen with smaller hand movements.
            </p>
            <input
              id="cursor-sens"
              type="range"
              min={0.5}
              max={2.5}
              step={0.05}
              value={settings.cursorSensitivity}
              onChange={(e) => onChange({ cursorSensitivity: Number(e.target.value) })}
              className="kinetix-slider mt-3 w-full"
            />
          </div>

          <div>
            <div className="flex items-baseline justify-between gap-4">
              <label htmlFor="gesture-sens" className="text-sm font-medium text-white">
                Gesture Recognition Sensitivity
              </label>
              <span className="font-mono text-xs text-cyan-300 tabular-nums">
                {Math.round(settings.gestureSensitivity * 100)}%
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              Adjusts how easily thumb-index and thumb-middle pinch contacts trigger.
            </p>
            <input
              id="gesture-sens"
              type="range"
              min={0.5}
              max={1.5}
              step={0.05}
              value={settings.gestureSensitivity}
              onChange={(e) => onChange({ gestureSensitivity: Number(e.target.value) })}
              className="kinetix-slider mt-3 w-full"
            />
          </div>

          <div>
            <div className="flex items-baseline justify-between gap-4">
              <label htmlFor="smoothing-slider" className="text-sm font-medium text-white">
                Cursor Smoothing
              </label>
              <span className="font-mono text-xs text-cyan-300 tabular-nums">
                {Math.round(settings.smoothing * 100)}%
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              Balances steadiness when hovering against immediate responsiveness during fast sweeps.
            </p>
            <input
              id="smoothing-slider"
              type="range"
              min={0.1}
              max={0.85}
              step={0.05}
              value={settings.smoothing}
              onChange={(e) => onChange({ smoothing: Number(e.target.value) })}
              className="kinetix-slider mt-3 w-full"
            />
          </div>
        </div>
      </section>

      {/* Gesture Controls Toggles */}
      <section className="glass-panel rounded-2xl p-6">
        <h2 className="font-display text-base font-semibold text-white border-b border-slate-800/80 pb-3">
          Gesture Controls
        </h2>
        <div className="divide-y divide-slate-800/70">
          <ToggleRow
            label="Enable Left Click & Drag"
            description="Thumb + index pinch tap triggers left-click, double-tap triggers double-click, and holding drags cards."
            checked={settings.enableLeftClick}
            onToggle={(v) => onChange({ enableLeftClick: v })}
          />
          <ToggleRow
            label="Enable Right Click"
            description="Thumb + middle pinch triggers a single context menu action."
            checked={settings.enableRightClick}
            onToggle={(v) => onChange({ enableRightClick: v })}
          />
          <ToggleRow
            label="Enable Vertical Scrolling"
            description="Extend index + middle fingers together and move vertically to scroll."
            checked={settings.enableScrolling}
            onToggle={(v) => onChange({ enableScrolling: v })}
          />
          <div className="flex flex-wrap items-center justify-between gap-4 py-4">
            <div>
              <p className="text-sm font-medium text-white">Scroll Target</p>
              <p className="mt-0.5 text-xs text-slate-400">
                Choose whether the scroll gesture moves the demo feed panel or the entire page.
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-slate-700/80 bg-[#080E1B] p-1">
              <button
                type="button"
                onClick={() => onChange({ scrollTarget: 'panel' })}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  settings.scrollTarget === 'panel'
                    ? 'bg-cyan-400 text-[#04101C]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Feed Panel
              </button>
              <button
                type="button"
                onClick={() => onChange({ scrollTarget: 'page' })}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  settings.scrollTarget === 'page'
                    ? 'bg-cyan-400 text-[#04101C]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Full Page
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Camera & Visual Overlays */}
      <section className="glass-panel rounded-2xl p-6">
        <h2 className="font-display text-base font-semibold text-white border-b border-slate-800/80 pb-3">
          Display & Camera
        </h2>
        <div className="divide-y divide-slate-800/70">
          <ToggleRow
            label="Show Finger Counter"
            description="Display independent left and right finger counts plus combined total."
            checked={settings.enableFingerCounter}
            onToggle={(v) => onChange({ enableFingerCounter: v })}
          />
          <ToggleRow
            label="Show Hand Skeleton Overlay"
            description="Render all 21 hand landmarks, bone connections, and pinch indicators over the video."
            checked={settings.enableSkeletonOverlay}
            onToggle={(v) => onChange({ enableSkeletonOverlay: v })}
          />
          <ToggleRow
            label="Show Virtual Cursor Overlay"
            description="Display the glowing pointer controlled by your index fingertip."
            checked={settings.enableVirtualCursor}
            onToggle={(v) => onChange({ enableVirtualCursor: v })}
          />
          <ToggleRow
            label="Mirror Camera Preview"
            description="Flip the webcam horizontally so cursor movement feels natural like looking in a mirror."
            checked={settings.mirrorCamera}
            onToggle={(v) => onChange({ mirrorCamera: v })}
          />
          <ToggleRow
            label="Swap Left / Right Hand Labels"
            description="Enable if your specific external webcam reports anatomical Left and Right reversed."
            checked={settings.swapHandedness}
            onToggle={(v) => onChange({ swapHandedness: v })}
          />
          <div className="flex flex-wrap items-center justify-between gap-4 py-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-white">Camera / Virtual Camera Source</p>
              <p className="mt-0.5 text-xs text-slate-400">
                Select iVCam, DroidCam, Iriun Webcam, Camo, OBS Virtual Camera, or any USB webcam.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <select
                value={selectedDeviceId}
                onChange={(e) => onSelectCamera(e.target.value)}
                aria-label="Select camera device"
                className="max-w-[210px] truncate rounded-lg border border-slate-700/80 bg-[#080E1B] px-3 py-1.5 text-xs text-slate-200 focus:border-cyan-400"
              >
                <option value="">Auto / Default camera</option>
                {availableCameras.map((cam) => (
                  <option key={cam.deviceId} value={cam.deviceId}>
                    {cam.isVirtual ? `${cam.label} (Virtual App)` : cam.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void handleRefresh()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#080E1B] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-cyan-400/50 hover:text-cyan-200 cursor-pointer"
                title="Refresh connected cameras"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 py-4">
            <div>
              <p className="text-sm font-medium text-white">Preferred Camera Facing</p>
              <p className="mt-0.5 text-xs text-slate-400">
                Useful on phones, tablets, and laptops with front and rear lenses.
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-slate-700/80 bg-[#080E1B] p-1">
              <button
                type="button"
                onClick={() => onChange({ facingMode: 'user' })}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  settings.facingMode === 'user'
                    ? 'bg-cyan-400 text-[#04101C]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Front
              </button>
              <button
                type="button"
                onClick={() => onChange({ facingMode: 'environment' })}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  settings.facingMode === 'environment'
                    ? 'bg-cyan-400 text-[#04101C]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Rear
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
