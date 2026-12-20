import { Camera, Smartphone } from 'lucide-react';
import type { RefObject } from 'react';
import { GESTURE_LABELS } from '../config/defaults';
import type {
  CameraErrorInfo,
  CameraStatus,
  GestureEventLog,
  InputMode,
  MobileConnectionStatus,
  MobilePeerMeta,
  MobileSessionInfo,
  MobileStreamStats,
  TelemetrySnapshot,
  UserSettings,
} from '../types/vision';
import type { VideoDeviceOption } from '../vision/useHandTracker';
import { CameraStage } from './CameraStage';
import { FingerCounterPanel } from './FingerCounterPanel';
import {
  InteractiveWorkspace,
  type InteractiveWorkspaceHandle,
} from './InteractiveWorkspace';
import { MobileStreamStage } from './MobileStreamStage';

export interface MobileStreamViewProps {
  status: MobileConnectionStatus;
  errorMessage: string | null;
  session: MobileSessionInfo | null;
  mobileMeta: MobilePeerMeta | null;
  hasVideoTrack: boolean;
  stats: MobileStreamStats;
  remainingSeconds: number;
  attachVideoElement: (el: HTMLVideoElement | null) => void;
  onConnectMobile: () => void;
  onDisconnect: () => void;
}

interface DashboardViewProps {
  mode: 'dashboard' | 'playground';
  inputMode: InputMode;
  onChangeInputMode: (mode: InputMode) => void;
  cameraStatus: CameraStatus;
  errorInfo: CameraErrorInfo | null;
  telemetry: TelemetrySnapshot;
  settings: UserSettings;
  availableCameras: VideoDeviceOption[];
  selectedDeviceId: string;
  sourceType: 'webcam' | 'window';
  attachVideoElement: (video: HTMLVideoElement | null) => void;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  workspaceRef: RefObject<InteractiveWorkspaceHandle | null>;
  logs: GestureEventLog[];
  mobileStream: MobileStreamViewProps;
  onStartCamera: () => void;
  onStartWindowCapture: () => void;
  onStopCamera: () => void;
  onFlipFacingMode: () => void;
  onSelectCamera: (deviceId: string) => void;
  onRefreshCameras: () => Promise<VideoDeviceOption[]>;
  onClearLogs: () => void;
  onLogAction: (gesture: GestureEventLog['gesture'], target: string, detail?: string) => void;
}

function InputModeSwitcher({
  inputMode,
  onChange,
}: {
  inputMode: InputMode;
  onChange: (mode: InputMode) => void;
}) {
  return (
    <div
      className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-100 p-1 shrink-0"
      role="tablist"
      aria-label="Video input mode"
    >
      <button
        type="button"
        role="tab"
        aria-selected={inputMode === 'webcam'}
        onClick={() => onChange('webcam')}
        className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
          inputMode === 'webcam'
            ? 'bg-white text-slate-900 shadow-xs'
            : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        <Camera className="h-3.5 w-3.5 text-sky-600" />
        Webcam Mode
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={inputMode === 'mobile-screen'}
        onClick={() => onChange('mobile-screen')}
        className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
          inputMode === 'mobile-screen'
            ? 'bg-white text-slate-900 shadow-xs'
            : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        <Smartphone className="h-3.5 w-3.5 text-sky-600" />
        Mobile Screen Mode
      </button>
    </div>
  );
}

const MOBILE_LABEL: Record<MobileConnectionStatus, string> = {
  disconnected: 'Disconnected',
  'creating-session': 'Creating Session',
  'waiting-for-mobile': 'Waiting for Mobile',
  'signaling-connected': 'Phone Joined',
  'connecting-webrtc': 'Connecting WebRTC',
  connected: 'Connected',
  reconnecting: 'Reconnecting',
  error: 'Failed',
};

function MobileConnectionSummary({ mobileStream }: { mobileStream: MobileStreamViewProps }) {
  const { status, session, mobileMeta, hasVideoTrack, stats } = mobileStream;
  const isConnected = status === 'connected' && hasVideoTrack;

  const tone = isConnected
    ? 'text-emerald-600'
    : status === 'error'
    ? 'text-rose-600'
    : status === 'waiting-for-mobile' || status === 'reconnecting'
    ? 'text-amber-600'
    : status === 'disconnected'
    ? 'text-slate-500'
    : 'text-sky-600';

  return (
    <section className="glass-panel rounded-2xl p-5 space-y-4">
      <div className="border-b border-slate-200 pb-3">
        <h2 className="font-display text-base font-semibold text-slate-900">
          Mobile Screen Streaming
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Live WebRTC telemetry from the paired Android device
        </p>
      </div>

      <dl className="grid grid-cols-2 gap-x-5 gap-y-4">
        <div>
          <dt className="text-[11px] text-slate-500">Connection Status</dt>
          <dd className={`mt-1 font-mono text-sm font-semibold truncate ${tone}`}>
            {status === 'connected' && !hasVideoTrack ? 'Awaiting Video' : MOBILE_LABEL[status]}
          </dd>
        </div>

        <div>
          <dt className="text-[11px] text-slate-500">Session ID</dt>
          <dd className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums truncate">
            {session?.sessionId ?? '—'}
          </dd>
        </div>

        <div>
          <dt className="text-[11px] text-slate-500">Resolution</dt>
          <dd className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
            {isConnected && stats.width > 0 ? `${stats.width}×${stats.height}` : '—'}
          </dd>
        </div>

        <div>
          <dt className="text-[11px] text-slate-500">Stream Frame Rate</dt>
          <dd className="mt-1 font-mono text-sm font-semibold text-sky-700 tabular-nums">
            {isConnected ? `${stats.fps} FPS` : '—'}
          </dd>
        </div>

        <div>
          <dt className="text-[11px] text-slate-500">Bitrate</dt>
          <dd className="mt-1 font-mono text-xs font-semibold text-slate-800 tabular-nums">
            {isConnected && stats.bitrateKbps > 0 ? `${stats.bitrateKbps} kbps` : '—'}
          </dd>
        </div>

        <div>
          <dt className="text-[11px] text-slate-500">ICE State</dt>
          <dd className="mt-1 font-mono text-xs font-semibold text-slate-700 truncate">
            {isConnected || status === 'connecting-webrtc' ? stats.iceState : 'idle'}
          </dd>
        </div>

        <div className="col-span-2">
          <dt className="text-[11px] text-slate-500">Paired Device</dt>
          <dd className="mt-1 text-xs font-medium text-slate-800 truncate">
            {mobileMeta?.deviceName || 'No Android device paired yet'}
          </dd>
        </div>
      </dl>

      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-600">
        <p className="font-semibold text-slate-900">Android Companion App</p>
        <p className="mt-1">
          Build the native Kotlin app inside <span className="font-mono text-[11px] text-slate-800">android-screen-streamer/</span> using Android Studio. It uses <span className="font-medium text-slate-800">MediaProjection</span> + a Foreground Service + real WebRTC to stream your phone&apos;s entire screen.
        </p>
      </div>
    </section>
  );
}

export function DashboardView({
  mode,
  inputMode,
  onChangeInputMode,
  cameraStatus,
  errorInfo,
  telemetry,
  settings,
  availableCameras,
  selectedDeviceId,
  sourceType,
  attachVideoElement,
  canvasRef,
  workspaceRef,
  logs,
  mobileStream,
  onStartCamera,
  onStartWindowCapture,
  onStopCamera,
  onFlipFacingMode,
  onSelectCamera,
  onRefreshCameras,
  onClearLogs,
  onLogAction,
}: DashboardViewProps) {
  const isCameraActive = cameraStatus === 'active';

  const statusText = !isCameraActive
    ? 'Camera Stopped'
    : telemetry.trackingStatus === 'gesture-recognized'
    ? 'Gesture Recognized'
    : telemetry.trackingStatus === 'hand-detected'
    ? 'Hand Detected'
    : 'Tracking Lost';

  const statusTone = !isCameraActive
    ? 'text-slate-500'
    : telemetry.trackingStatus === 'gesture-recognized'
    ? 'text-emerald-600'
    : telemetry.trackingStatus === 'hand-detected'
    ? 'text-sky-600'
    : 'text-amber-600';

  if (mode === 'playground') {
    return (
      <div className="mx-auto max-w-7xl px-5 py-8 sm:px-6 lg:px-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <InputModeSwitcher inputMode={inputMode} onChange={onChangeInputMode} />
          <p className="font-mono text-xs text-slate-500">
            {inputMode === 'webcam'
              ? `${telemetry.handsDetected} of 2 hands · ${isCameraActive ? `${telemetry.fps} FPS` : 'Standby'}`
              : `${MOBILE_LABEL[mobileStream.status]}${mobileStream.session ? ` · ${mobileStream.session.sessionId}` : ''}`}
          </p>
        </div>

        {/* Compact live stage + counters strip above full playground */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
          <div className="lg:col-span-5">
            {inputMode === 'webcam' ? (
              <CameraStage
                compact
                cameraStatus={cameraStatus}
                trackingStatus={telemetry.trackingStatus}
                errorInfo={errorInfo}
                handsDetected={telemetry.handsDetected}
                fps={telemetry.fps}
                modelSource={telemetry.modelSource}
                sourceType={sourceType}
                cameraLabel={telemetry.cameraLabel}
                settings={settings}
                availableCameras={availableCameras}
                selectedDeviceId={selectedDeviceId}
                attachVideoElement={attachVideoElement}
                canvasRef={canvasRef}
                onStartCamera={onStartCamera}
                onStartWindowCapture={onStartWindowCapture}
                onStopCamera={onStopCamera}
                onFlipFacingMode={onFlipFacingMode}
                onSelectCamera={onSelectCamera}
                onRefreshCameras={onRefreshCameras}
              />
            ) : (
              <MobileStreamStage
                compact
                status={mobileStream.status}
                errorMessage={mobileStream.errorMessage}
                session={mobileStream.session}
                mobileMeta={mobileStream.mobileMeta}
                hasVideoTrack={mobileStream.hasVideoTrack}
                stats={mobileStream.stats}
                remainingSeconds={mobileStream.remainingSeconds}
                attachVideoElement={mobileStream.attachVideoElement}
                onConnectMobile={mobileStream.onConnectMobile}
                onDisconnect={mobileStream.onDisconnect}
              />
            )}
          </div>

          <div className="lg:col-span-7 space-y-4">
            {inputMode === 'webcam' ? (
              <>
                <FingerCounterPanel
                  leftHand={telemetry.leftHand}
                  rightHand={telemetry.rightHand}
                  totalFingers={telemetry.totalFingers}
                  enabled={settings.enableFingerCounter}
                  cameraActive={isCameraActive}
                  activeControlHand={telemetry.activeControlHand}
                />

                <div className="glass-panel rounded-2xl p-4 grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <div>
                    <p className="text-[11px] text-slate-500">Current Gesture</p>
                    <p className="mt-1 font-mono text-sm font-semibold text-slate-900 truncate">
                      {isCameraActive ? GESTURE_LABELS[telemetry.currentGesture] : 'Idle'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500">Cursor Position</p>
                    <p className="mt-1 font-mono text-sm font-semibold text-sky-700 tabular-nums">
                      {telemetry.cursor.x}, {telemetry.cursor.y}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500">Tracking State</p>
                    <p className={`mt-1 font-mono text-xs font-semibold truncate ${statusTone}`}>
                      {statusText}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500">Frame Rate</p>
                    <p className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                      {isCameraActive ? `${telemetry.fps} FPS` : '—'}
                    </p>
                  </div>
                </div>
              </>
            ) : (
              <MobileConnectionSummary mobileStream={mobileStream} />
            )}
          </div>
        </div>

        <InteractiveWorkspace
          ref={workspaceRef}
          logs={logs}
          onClearLogs={onClearLogs}
          onLogAction={onLogAction}
          scrollTarget={settings.scrollTarget}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-5 py-8 sm:px-6 lg:px-8 space-y-8">
      {/* Main Header with Input Mode Switcher */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            Virtual Mouse Dashboard
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {inputMode === 'webcam'
              ? 'Live hand landmark tracking, dual-hand finger counting, and real-time cursor telemetry.'
              : 'Receive your Android phone screen live via WebRTC with authenticated WebSocket signaling.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <InputModeSwitcher inputMode={inputMode} onChange={onChangeInputMode} />
        </div>
      </div>

      {/* Top Split: Active Input Stage + Telemetry */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        <div className="lg:col-span-7">
          {inputMode === 'webcam' ? (
            <CameraStage
              cameraStatus={cameraStatus}
              trackingStatus={telemetry.trackingStatus}
              errorInfo={errorInfo}
              handsDetected={telemetry.handsDetected}
              fps={telemetry.fps}
              modelSource={telemetry.modelSource}
              sourceType={sourceType}
              cameraLabel={telemetry.cameraLabel}
              settings={settings}
              availableCameras={availableCameras}
              selectedDeviceId={selectedDeviceId}
              attachVideoElement={attachVideoElement}
              canvasRef={canvasRef}
              onStartCamera={onStartCamera}
              onStartWindowCapture={onStartWindowCapture}
              onStopCamera={onStopCamera}
              onFlipFacingMode={onFlipFacingMode}
              onSelectCamera={onSelectCamera}
              onRefreshCameras={onRefreshCameras}
            />
          ) : (
            <MobileStreamStage
              status={mobileStream.status}
              errorMessage={mobileStream.errorMessage}
              session={mobileStream.session}
              mobileMeta={mobileStream.mobileMeta}
              hasVideoTrack={mobileStream.hasVideoTrack}
              stats={mobileStream.stats}
              remainingSeconds={mobileStream.remainingSeconds}
              attachVideoElement={mobileStream.attachVideoElement}
              onConnectMobile={mobileStream.onConnectMobile}
              onDisconnect={mobileStream.onDisconnect}
            />
          )}
        </div>

        <div className="lg:col-span-5 space-y-5">
          {inputMode === 'webcam' ? (
            <>
              <FingerCounterPanel
                leftHand={telemetry.leftHand}
                rightHand={telemetry.rightHand}
                totalFingers={telemetry.totalFingers}
                enabled={settings.enableFingerCounter}
                cameraActive={isCameraActive}
                activeControlHand={telemetry.activeControlHand}
              />

              {/* Compact Telemetry Metrics Grid */}
              <section className="glass-panel rounded-2xl p-5">
                <h2 className="font-display text-base font-semibold text-slate-900 border-b border-slate-200 pb-3">
                  Tracking Telemetry
                </h2>

                <dl className="mt-4 grid grid-cols-2 gap-x-5 gap-y-4">
                  <div>
                    <dt className="text-[11px] text-slate-500">Current Gesture</dt>
                    <dd className="mt-1 font-mono text-base font-semibold text-slate-900 truncate">
                      {isCameraActive ? GESTURE_LABELS[telemetry.currentGesture] : 'Idle'}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-[11px] text-slate-500">Tracking Status</dt>
                    <dd className={`mt-1 font-mono text-sm font-semibold truncate ${statusTone}`}>
                      {statusText}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-[11px] text-slate-500">Virtual Cursor (px)</dt>
                    <dd className="mt-1 font-mono text-base font-semibold text-sky-700 tabular-nums">
                      {telemetry.cursor.x}, {telemetry.cursor.y}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-[11px] text-slate-500">Performance</dt>
                    <dd className="mt-1 font-mono text-base font-semibold text-slate-900 tabular-nums">
                      {isCameraActive ? `${telemetry.fps} FPS` : '—'}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-[11px] text-slate-500">Left Hand Status</dt>
                    <dd
                      className={`mt-1 text-xs font-medium ${
                        telemetry.leftHand.detected ? 'text-blue-600' : 'text-slate-500'
                      }`}
                    >
                      {telemetry.leftHand.detected
                        ? `Detected (${telemetry.leftHand.fingerCount} fingers)`
                        : 'Not detected'}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-[11px] text-slate-500">Right Hand Status</dt>
                    <dd
                      className={`mt-1 text-xs font-medium ${
                        telemetry.rightHand.detected ? 'text-cyan-700' : 'text-slate-500'
                      }`}
                    >
                      {telemetry.rightHand.detected
                        ? `Detected (${telemetry.rightHand.fingerCount} fingers)`
                        : 'Not detected'}
                    </dd>
                  </div>
                </dl>
              </section>
            </>
          ) : (
            <MobileConnectionSummary mobileStream={mobileStream} />
          )}
        </div>
      </div>

      {/* Integrated Interactive Demo Area right inside the Dashboard */}
      <div className="pt-4 border-t border-slate-200">
        <InteractiveWorkspace
          ref={workspaceRef}
          logs={logs}
          onClearLogs={onClearLogs}
          onLogAction={onLogAction}
          scrollTarget={settings.scrollTarget}
        />
      </div>
    </div>
  );
}
