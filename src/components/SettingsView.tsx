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
        <p className="text-sm font-medium text-slate-900">{label}</p>
        <p className="mt-0.5 text-xs text-slate-500 leading-relaxed">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onToggle(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
          checked
            ? 'border-sky-600 bg-sky-600'
            : 'border-slate-300 bg-slate-200'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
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
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-slate-900">
            Controller Settings
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Calibrate pointer speed, gesture sensitivity, overlay visibility, and camera behavior. Saved automatically in your browser.
          </p>
        </div>

        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-sky-500 hover:text-sky-700 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset Settings
        </button>
      </div>

      {/* Motion & Calibration Sliders */}
      <section className="glass-panel rounded-2xl p-6 space-y-6">
        <h2 className="font-display text-base font-semibold text-slate-900 border-b border-slate-200 pb-3">
          Pointer & Gesture Calibration
        </h2>

        <div className="space-y-5">
          <div>
            <div className="flex items-baseline justify-between gap-4">
              <label htmlFor="cursor-sens" className="text-sm font-medium text-slate-900">
                Cursor Sensitivity
              </label>
              <span className="font-mono text-xs font-semibold text-sky-700 tabular-nums">
                {settings.cursorSensitivity.toFixed(2)}×
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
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
              <label htmlFor="gesture-sens" className="text-sm font-medium text-slate-900">
                Gesture Recognition Sensitivity
              </label>
              <span className="font-mono text-xs font-semibold text-sky-700 tabular-nums">
                {Math.round(settings.gestureSensitivity * 100)}%
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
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
              <label htmlFor="smoothing-slider" className="text-sm font-medium text-slate-900">
                Cursor Smoothing
              </label>
              <span className="font-mono text-xs font-semibold text-sky-700 tabular-nums">
                {Math.round(settings.smoothing * 100)}%
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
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
        <h2 className="font-display text-base font-semibold text-slate-900 border-b border-slate-200 pb-3">
          Gesture Controls
        </h2>
        <div className="divide-y divide-slate-200">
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
              <p className="text-sm font-medium text-slate-900">Scroll Target</p>
              <p className="mt-0.5 text-xs text-slate-500">
                Choose whether the scroll gesture moves the demo feed panel or the entire page.
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => onChange({ scrollTarget: 'panel' })}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  settings.scrollTarget === 'panel'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Feed Panel
              </button>
              <button
                type="button"
                onClick={() => onChange({ scrollTarget: 'page' })}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  settings.scrollTarget === 'page'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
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
        <h2 className="font-display text-base font-semibold text-slate-900 border-b border-slate-200 pb-3">
          Display & Camera
        </h2>
        <div className="divide-y divide-slate-200">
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
            description="Display the pointer controlled by your index fingertip."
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
              <p className="text-sm font-medium text-slate-900">Camera / Virtual Camera Source</p>
              <p className="mt-0.5 text-xs text-slate-500">
                Select iVCam, DroidCam, Iriun Webcam, Camo, OBS Virtual Camera, or any USB webcam.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <select
                value={selectedDeviceId}
                onChange={(e) => onSelectCamera(e.target.value)}
                aria-label="Select camera device"
                className="max-w-[210px] truncate rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-sky-500"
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
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-sky-500 hover:text-sky-700 cursor-pointer"
                title="Refresh connected cameras"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 py-4">
            <div>
              <p className="text-sm font-medium text-slate-900">Preferred Camera Facing</p>
              <p className="mt-0.5 text-xs text-slate-500">
                Useful on phones, tablets, and laptops with front and rear lenses.
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => onChange({ facingMode: 'user' })}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  settings.facingMode === 'user'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Front
              </button>
              <button
                type="button"
                onClick={() => onChange({ facingMode: 'environment' })}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  settings.facingMode === 'environment'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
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
