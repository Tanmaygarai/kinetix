import type { RefObject } from 'react';
import { GESTURE_LABELS } from '../config/defaults';
import type {
  CameraErrorInfo,
  CameraStatus,
  GestureEventLog,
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

interface DashboardViewProps {
  mode: 'dashboard' | 'playground';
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
  onStartCamera: () => void;
  onStartWindowCapture: () => void;
  onStopCamera: () => void;
  onFlipFacingMode: () => void;
  onSelectCamera: (deviceId: string) => void;
  onRefreshCameras: () => Promise<VideoDeviceOption[]>;
  onClearLogs: () => void;
  onLogAction: (gesture: GestureEventLog['gesture'], target: string, detail?: string) => void;
}

export function DashboardView({
  mode,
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
        {/* Compact live camera & counters strip above full playground */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
          <div className="lg:col-span-5">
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
          </div>

          <div className="lg:col-span-7 space-y-4">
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
      {/* Main Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            Virtual Mouse Dashboard
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Live hand landmark tracking, dual-hand finger counting, and real-time cursor telemetry.
          </p>
        </div>
        <p className="font-mono text-xs text-slate-500">
          {telemetry.handsDetected} of 2 hands detected · {isCameraActive ? `${telemetry.fps} FPS` : 'Standby'}
        </p>
      </div>

      {/* Top Split: Live Camera Stage + Counters & Telemetry */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        <div className="lg:col-span-7">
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
        </div>

        <div className="lg:col-span-5 space-y-5">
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
