import {
  AlertTriangle,
  Camera,
  CameraOff,
  Check,
  ChevronDown,
  Copy,
  Loader2,
  MonitorUp,
  RefreshCw,
  ShieldCheck,
  SwitchCamera,
} from 'lucide-react';
import { useState, type RefObject } from 'react';
import type {
  CameraErrorInfo,
  CameraStatus,
  TrackingStatus,
  UserSettings,
} from '../types/vision';
import type { VideoDeviceOption } from '../vision/useHandTracker';

interface CameraStageProps {
  cameraStatus: CameraStatus;
  trackingStatus: TrackingStatus;
  errorInfo: CameraErrorInfo | null;
  handsDetected: number;
  fps: number;
  modelSource: 'local' | 'cdn' | null;
  sourceType: 'webcam' | 'window';
  cameraLabel: string;
  settings: UserSettings;
  availableCameras: VideoDeviceOption[];
  selectedDeviceId: string;
  attachVideoElement: (video: HTMLVideoElement | null) => void;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  onStartCamera: () => void;
  onStartWindowCapture: () => void;
  onStopCamera: () => void;
  onFlipFacingMode: () => void;
  onSelectCamera: (deviceId: string) => void;
  onRefreshCameras: () => Promise<VideoDeviceOption[]>;
  compact?: boolean;
}

const TRACKING_STATUS_META: Record<TrackingStatus, { label: string; tone: string }> = {
  'camera-stopped': { label: 'Camera Stopped', tone: 'text-slate-400' },
  'tracking-lost': { label: 'Tracking Lost', tone: 'text-amber-300' },
  'hand-detected': { label: 'Hand Detected', tone: 'text-cyan-300' },
  'gesture-recognized': { label: 'Gesture Recognized', tone: 'text-emerald-300' },
};

export function CameraStage({
  cameraStatus,
  trackingStatus,
  errorInfo,
  handsDetected,
  fps,
  modelSource,
  sourceType,
  cameraLabel,
  settings,
  availableCameras,
  selectedDeviceId,
  attachVideoElement,
  canvasRef,
  onStartCamera,
  onStartWindowCapture,
  onStopCamera,
  onFlipFacingMode,
  onSelectCamera,
  onRefreshCameras,
  compact = false,
}: CameraStageProps) {
  const [refreshing, setRefreshing] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  const isRunning = cameraStatus === 'active';
  const isBusy = cameraStatus === 'requesting' || cameraStatus === 'loading-model';
  const hasError =
    cameraStatus === 'error' ||
    cameraStatus === 'permission-denied' ||
    cameraStatus === 'no-camera';

  const statusMeta = isRunning
    ? TRACKING_STATUS_META[trackingStatus]
    : cameraStatus === 'requesting'
    ? { label: 'Requesting Permission', tone: 'text-sky-300' }
    : cameraStatus === 'loading-model'
    ? { label: 'Loading Vision Model', tone: 'text-sky-300' }
    : hasError
    ? { label: errorInfo?.code === 'permission-denied' ? 'Permission Denied' : 'Camera Error', tone: 'text-rose-300' }
    : TRACKING_STATUS_META['camera-stopped'];

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshCameras();
    } finally {
      window.setTimeout(() => setRefreshing(false), 300);
    }
  };

  const virtualCameras = availableCameras.filter((c) => c.isVirtual);

  return (
    <section className="glass-panel rounded-2xl overflow-hidden">
      {/* Stage header bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 px-4 py-3 sm:px-5">
        <div className="flex items-center gap-3 min-w-0">
          <span
            className={`inline-block h-2 w-2 rounded-full shrink-0 ${
              isRunning
                ? handsDetected > 0
                  ? 'bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.8)]'
                  : 'bg-amber-400'
                : hasError
                ? 'bg-rose-400'
                : 'bg-slate-600'
            }`}
            aria-hidden="true"
          />
          <span className="text-sm font-medium text-white whitespace-nowrap">
            {isRunning
              ? sourceType === 'window'
                ? 'App Window Active'
                : 'Camera Active'
              : 'Live Camera Preview'}
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className={`font-mono text-xs whitespace-nowrap ${statusMeta.tone}`}>
            {statusMeta.label}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isRunning && (
            <span className="hidden sm:inline font-mono text-xs text-slate-400 tabular-nums mr-1">
              {fps} FPS · {handsDetected}/2 Hands
            </span>
          )}

          {isRunning && sourceType === 'webcam' && availableCameras.length > 0 && (
            <select
              value={selectedDeviceId}
              onChange={(e) => onSelectCamera(e.target.value)}
              aria-label="Select camera or virtual camera app"
              className="max-w-[175px] truncate rounded-lg border border-slate-700/80 bg-[#0B1221] px-2.5 py-1.5 text-xs text-slate-200 focus:border-cyan-400"
            >
              <option value="">Default camera</option>
              {availableCameras.map((cam) => (
                <option key={cam.deviceId} value={cam.deviceId}>
                  {cam.isVirtual ? `${cam.label} (Virtual)` : cam.label}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => void handleRefresh()}
            title="Refresh camera list (detect iVCam, DroidCam, Iriun, OBS)"
            aria-label="Refresh camera list"
            className="inline-flex items-center justify-center rounded-lg border border-slate-700/80 bg-[#0B1221] p-1.5 text-slate-300 transition-colors hover:border-cyan-400/50 hover:text-cyan-200 cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={onFlipFacingMode}
            title="Switch front or rear camera"
            aria-label="Switch front or rear camera"
            className="inline-flex items-center justify-center rounded-lg border border-slate-700/80 bg-[#0B1221] p-1.5 text-slate-300 transition-colors hover:border-cyan-400/50 hover:text-cyan-200 cursor-pointer"
          >
            <SwitchCamera className="h-4 w-4" />
          </button>

          {isRunning || isBusy ? (
            <button
              type="button"
              onClick={onStopCamera}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/45 bg-rose-500/12 px-3 py-1.5 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-500/22 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <CameraOff className="h-3.5 w-3.5" />
              Stop
            </button>
          ) : (
            <button
              type="button"
              onClick={onStartCamera}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-400 px-3 py-1.5 text-xs font-semibold text-[#04101C] transition-colors hover:bg-cyan-300 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Camera className="h-3.5 w-3.5" />
              Start Camera
            </button>
          )}
        </div>
      </div>

      {/* Live Video + Canvas viewport */}
      <div
        className={`relative w-full overflow-hidden bg-[#050811] ${
          compact ? 'min-h-[310px] aspect-[4/3]' : 'min-h-[340px] aspect-[4/3] sm:aspect-video'
        }`}
      >
        <video
          ref={attachVideoElement}
          playsInline
          muted
          autoPlay
          className={`h-full w-full object-cover transition-opacity duration-300 ${
            settings.mirrorCamera ? '-scale-x-100' : ''
          } ${isRunning || isBusy ? 'opacity-100' : 'opacity-0'}`}
        />

        <canvas
          ref={canvasRef}
          className="pointer-events-none absolute inset-0 h-full w-full object-cover"
        />

        {/* Subtle bottom scrim when active for legibility of inline guidance */}
        {isRunning && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-3 bg-gradient-to-t from-[#050811]/88 via-[#050811]/35 to-transparent px-4 pb-3 pt-10 text-xs text-slate-300">
            <span className="truncate">
              {handsDetected === 0
                ? 'Show one or both hands in clear lighting inside the frame.'
                : handsDetected === 1
                ? '1 hand tracked. Pinch thumb & index to click, or hold to drag.'
                : '2 hands tracked. Finger counts are combined in real time.'}
            </span>
            <span className="hidden sm:inline font-mono text-[11px] text-slate-400 whitespace-nowrap shrink-0">
              {cameraLabel ? `${cameraLabel}` : modelSource === 'local' ? 'Local model' : 'Cloud fallback'}
            </span>
          </div>
        )}

        {/* Loading overlay (permission request or MediaPipe model initialization) */}
        {isBusy && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#070B14]/78 px-6 text-center backdrop-blur-sm">
            <Loader2 className="h-9 w-9 animate-spin text-cyan-400" />
            <h3 className="mt-4 font-display text-lg font-semibold text-white">
              {cameraStatus === 'requesting'
                ? sourceType === 'window'
                  ? 'Select your camera app window'
                  : 'Waiting for camera permission'
                : 'Initializing MediaPipe Hand Landmarker'}
            </h3>
            <p className="mt-1.5 max-w-sm text-sm text-slate-400">
              {cameraStatus === 'requesting'
                ? sourceType === 'window'
                  ? 'Choose iVCam, DroidCam, Iriun, or your phone mirror window from the browser share dialog.'
                  : 'Please approve camera access in your browser prompt to begin local tracking.'
                : 'Loading the 21-landmark vision engine directly in your browser. Frames stay on your device.'}
            </p>
          </div>
        )}

        {/* Camera stopped / Permission & Virtual Camera Source screen */}
        {cameraStatus === 'stopped' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center overflow-y-auto px-5 py-6 text-center kinetix-scroll">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-cyan-500/25 bg-cyan-500/10 text-cyan-300 shrink-0">
              <Camera className="h-6 w-6" />
            </div>
            <h3 className="mt-3.5 font-display text-lg sm:text-xl font-semibold text-white">
              Connect a webcam or camera app
            </h3>
            <p className="mt-1.5 max-w-md text-xs sm:text-sm leading-relaxed text-slate-400">
              Use a built-in webcam, a virtual camera app (<span className="text-slate-200">iVCam, DroidCam, Iriun, Camo, OBS</span>), or capture any open camera app window.
            </p>

            {/* Camera Source Picker (visible BEFORE starting camera so users can select iVCam / DroidCam!) */}
            <div className="mt-4 w-full max-w-sm">
              <div className="flex items-center gap-2">
                <select
                  value={selectedDeviceId}
                  onChange={(e) => onSelectCamera(e.target.value)}
                  aria-label="Choose camera or virtual camera source"
                  className="flex-1 min-w-0 truncate rounded-lg border border-slate-700/90 bg-[#0B1221] px-3 py-2 text-xs text-slate-100 focus:border-cyan-400"
                >
                  <option value="">
                    {availableCameras.length === 0
                      ? 'Auto-detect camera (or refresh)'
                      : `Auto / Default (${availableCameras.length} found)`}
                  </option>
                  {availableCameras.map((cam) => (
                    <option key={cam.deviceId} value={cam.deviceId}>
                      {cam.isVirtual ? `${cam.label} (Virtual App)` : cam.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void handleRefresh()}
                  title="Scan for newly opened virtual cameras"
                  className="inline-flex h-[34px] shrink-0 items-center gap-1 rounded-lg border border-slate-700/90 bg-[#0B1221] px-2.5 text-xs font-medium text-slate-300 transition-colors hover:border-cyan-400/50 hover:text-cyan-200 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  <span className={compact ? 'hidden' : 'hidden sm:inline'}>Refresh</span>
                </button>
              </div>
              {virtualCameras.length > 0 && (
                <p className="mt-1.5 text-[11px] text-cyan-300">
                  Detected virtual camera: {virtualCameras.map((c) => c.label).join(', ')}
                </p>
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={onStartCamera}
                className="inline-flex items-center gap-2 rounded-lg bg-cyan-400 px-4 py-2 text-xs sm:text-sm font-semibold text-[#04101C] shadow-[0_0_24px_rgba(34,211,238,0.22)] transition-colors hover:bg-cyan-300 whitespace-nowrap cursor-pointer"
              >
                <Camera className="h-4 w-4" />
                Start Camera
              </button>
              <button
                type="button"
                onClick={onStartWindowCapture}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-700/90 bg-[#0B1221] px-4 py-2 text-xs sm:text-sm font-medium text-slate-200 transition-colors hover:border-cyan-400/50 hover:text-cyan-200 whitespace-nowrap cursor-pointer"
              >
                <MonitorUp className="h-4 w-4 text-cyan-300" />
                Capture App Window
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowGuide((prev) => !prev)}
              className="mt-3.5 inline-flex items-center gap-1 text-xs font-medium text-slate-400 transition-colors hover:text-cyan-300 cursor-pointer"
            >
              How to connect iVCam, DroidCam, or other apps
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform duration-150 ${showGuide ? 'rotate-180' : ''}`}
              />
            </button>

            {showGuide && (
              <div className="mt-2.5 w-full max-w-md rounded-xl border border-slate-800/90 bg-[#0A1120]/95 p-3.5 text-left text-xs text-slate-300 space-y-2">
                <p>
                  <span className="font-semibold text-cyan-300">Option A — Virtual Camera Driver:</span>{' '}
                  Open iVCam, DroidCam, Iriun Webcam, Camo, or OBS Virtual Camera on your phone and PC, then click <span className="text-white">Refresh</span>, select it from the dropdown above, and click <span className="text-white">Start Camera</span>.
                </p>
                <p>
                  <span className="font-semibold text-cyan-300">Option B — App Window Share:</span>{' '}
                  If your app is open on screen (e.g. iVCam viewer, scrcpy, phone mirror) and doesn&apos;t show in the dropdown, click <span className="text-white">Capture App Window</span> and select that window directly.
                </p>
                <p className="text-[11px] text-slate-400">
                  Tip: If your dropdown only shows &quot;Camera 1&quot;, click Start Camera once to allow browser permission so exact app names appear.
                </p>
              </div>
            )}

            <p className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5 text-cyan-500/80 shrink-0" />
              Processed 100% locally in your browser. Video is never uploaded or saved.
            </p>
          </div>
        )}

        {/* Error state screen */}
        {hasError && errorInfo && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#070B14]/95 px-6 py-5 text-center overflow-y-auto kinetix-scroll">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-500/35 bg-rose-500/12 text-rose-300 shrink-0">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h3 className="mt-3.5 font-display text-lg font-semibold text-white">
              {errorInfo.title}
            </h3>
            <p className="mt-1.5 max-w-md text-sm text-slate-300">{errorInfo.message}</p>
            <p className="mt-1.5 max-w-md text-xs text-slate-400">{errorInfo.suggestion}</p>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={onStartCamera}
                className="inline-flex items-center gap-2 rounded-lg border border-cyan-400/50 bg-cyan-400/12 px-4 py-2 text-xs sm:text-sm font-medium text-cyan-200 transition-colors hover:bg-cyan-400/20 cursor-pointer"
              >
                <RefreshCw className="h-4 w-4" />
                Retry Camera
              </button>
              <button
                type="button"
                onClick={onStartWindowCapture}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-700/90 bg-[#0B1221] px-4 py-2 text-xs sm:text-sm font-medium text-slate-200 transition-colors hover:border-cyan-400/50 hover:text-cyan-200 cursor-pointer"
              >
                <MonitorUp className="h-4 w-4 text-cyan-300" />
                Capture App Window
              </button>
              {errorInfo.code === 'permission-denied' && (
                <button
                  type="button"
                  onClick={() => void handleCopyUrl()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/90 bg-[#0B1221] px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-200 transition-colors hover:border-cyan-400/50 hover:text-cyan-200 cursor-pointer"
                >
                  {copiedUrl ? (
                    <>
                      <Check className="h-4 w-4 text-emerald-300" />
                      URL Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4 text-slate-300" />
                      Copy App URL
                    </>
                  )}
                </button>
              )}
            </div>

            {errorInfo.code === 'permission-denied' && (
              <div className="mt-4 w-full max-w-md rounded-xl border border-slate-800/90 bg-[#0A1120]/95 p-3 text-left text-[11px] leading-relaxed text-slate-400 space-y-1">
                <p>
                  <span className="text-slate-200 font-medium">1. Open in a normal browser tab:</span>{' '}
                  Paste the copied URL into Chrome or Edge (outside the preview frame).
                </p>
                <p>
                  <span className="text-slate-200 font-medium">2. Allow Camera access:</span>{' '}
                  Click the tune/lock/camera icon in the address bar and set Camera to <span className="text-white">Allow</span>.
                </p>
                <p>
                  <span className="text-slate-200 font-medium">3. System &amp; App check:</span>{' '}
                  Turn on Camera in OS Privacy settings and make sure iVCam/DroidCam is connected before clicking Retry.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
