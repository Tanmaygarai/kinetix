import { useCallback, useRef, useState } from 'react';
import { DashboardView } from './components/DashboardView';
import { GestureGuideView } from './components/GestureDiagrams';
import { GestureStudioView } from './components/GestureStudioView';
import type { InteractiveWorkspaceHandle } from './components/InteractiveWorkspace';
import { LandingView } from './components/LandingView';
import { ObjectScannerView } from './components/ObjectScannerView';
import { SettingsView } from './components/SettingsView';
import { TopNav } from './components/TopNav';
import {
  VirtualCursorOverlay,
  type VirtualCursorHandle,
} from './components/VirtualCursorOverlay';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from './config/defaults';
import { useMobileStream } from './hooks/useMobileStream';
import type { RawHandData } from './types/studio';
import type { AppRoute, GestureEventLog, InputMode, UserSettings } from './types/vision';
import type { GestureActionEvent } from './vision/gestureEngine';
import { useHandTracker } from './vision/useHandTracker';

function formatTimeNow(): string {
  return new Date().toLocaleTimeString([], {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function getElementLabel(el: HTMLElement | null): string {
  if (!el) return 'Workspace';
  const labelled = el.closest('[data-kinetix-label]') as HTMLElement | null;
  if (labelled?.dataset.kinetixLabel) return labelled.dataset.kinetixLabel;
  const text = el.innerText?.trim().replace(/\s+/g, ' ');
  if (text && text.length <= 28) return text;
  return el.getAttribute('aria-label') || el.tagName.toLowerCase();
}

export default function App() {
  const [activeRoute, setActiveRoute] = useState<AppRoute>('overview');
  const [inputMode, setInputMode] = useState<InputMode>('webcam');
  const [settings, setSettings] = useState<UserSettings>(() => loadSettings());
  const [logs, setLogs] = useState<GestureEventLog[]>([]);

  const cursorOverlayRef = useRef<VirtualCursorHandle | null>(null);
  const workspaceRef = useRef<InteractiveWorkspaceHandle | null>(null);
  const rawHandsRef = useRef<RawHandData[]>([]);
  const handleHandsFrame = useCallback((hands: RawHandData[]) => {
    rawHandsRef.current = hands;
  }, []);

  const appendLog = useCallback(
    (gesture: GestureEventLog['gesture'], target: string, detail?: string) => {
      const entry: GestureEventLog = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        gesture,
        target,
        timestamp: formatTimeNow(),
        detail,
      };
      setLogs((prev) => [entry, ...prev].slice(0, 24));
    },
    []
  );

  const handleGestureAction = useCallback(
    (evt: GestureActionEvent) => {
      if (evt.type === 'scroll') {
        if (typeof evt.deltaY === 'number') {
          workspaceRef.current?.scrollByDelta(evt.deltaY);
        }
        return;
      }

      if (evt.type === 'drag-start') {
        workspaceRef.current?.handleVirtualDragStart(evt.x, evt.y);
        return;
      }
      if (evt.type === 'drag-move') {
        workspaceRef.current?.handleVirtualDragMove(evt.x, evt.y);
        return;
      }
      if (evt.type === 'drag-end') {
        workspaceRef.current?.handleVirtualDragEnd(evt.x, evt.y);
        return;
      }

      // Click, double-click, or right-click DOM dispatch
      cursorOverlayRef.current?.pulse(evt.type, evt.x, evt.y);
      const rawEl = document.elementFromPoint(evt.x, evt.y) as HTMLElement | null;
      if (!rawEl) return;

      if (evt.type === 'left-click') {
        const clickable = rawEl.closest('button, a, [role="menuitem"], [role="switch"]') as HTMLElement | null;
        if (clickable) {
          clickable.click();
        } else {
          rawEl.dispatchEvent(
            new MouseEvent('click', { bubbles: true, cancelable: true, clientX: evt.x, clientY: evt.y })
          );
          appendLog('left-click', getElementLabel(rawEl));
        }
        return;
      }

      if (evt.type === 'double-click') {
        const target = (rawEl.closest('button, [data-kinetix-label]') as HTMLElement | null) ?? rawEl;
        target.dispatchEvent(
          new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: evt.x, clientY: evt.y })
        );
        return;
      }

      if (evt.type === 'right-click') {
        const label = getElementLabel(rawEl);
        const contextCard = rawEl.closest('[data-kinetix-label="Context Action Card"]') as HTMLElement | null;
        if (contextCard) {
          contextCard.dispatchEvent(
            new MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              clientX: evt.x,
              clientY: evt.y,
            })
          );
        } else {
          workspaceRef.current?.openContextMenuAt(evt.x, evt.y, label);
          appendLog('right-click', label);
        }
      }
    },
    [appendLog]
  );

  const tracker = useHandTracker({
    settings,
    onGestureAction: handleGestureAction,
    onCursorFrame: (state) => {
      cursorOverlayRef.current?.update(state);
    },
    onHandsFrame: handleHandsFrame,
    suppressVirtualMouse: activeRoute === 'studio' || activeRoute === 'scanner',
  });

  const mobileStream = useMobileStream();

  const handleNavigate = useCallback(
    (route: AppRoute) => {
      setActiveRoute(route);
      window.scrollTo({ top: 0, behavior: 'auto' });
      // Release camera cleanly whenever user leaves Dashboard, Playground, 3D Studio, or Scanner
      if (
        route !== 'dashboard' &&
        route !== 'playground' &&
        route !== 'studio' &&
        route !== 'scanner'
      ) {
        tracker.stopCamera();
        rawHandsRef.current = [];
      }
      if (route !== 'dashboard' && route !== 'playground') {
        void mobileStream.disconnect();
      }
    },
    [mobileStream, tracker]
  );

  const handleChangeInputMode = useCallback(
    (nextMode: InputMode) => {
      if (nextMode === inputMode) return;
      setInputMode(nextMode);
      if (nextMode === 'mobile-screen') {
        tracker.stopCamera();
      } else {
        void mobileStream.disconnect();
      }
    },
    [inputMode, mobileStream, tracker]
  );

  const handleToggleCamera = useCallback(() => {
    const isRunning =
      tracker.cameraStatus === 'active' ||
      tracker.cameraStatus === 'requesting' ||
      tracker.cameraStatus === 'loading-model';
    if (isRunning) {
      tracker.stopCamera();
    } else {
      void tracker.startCamera();
    }
  }, [tracker]);

  const handleToggleMobile = useCallback(() => {
    if (mobileStream.status !== 'disconnected' && mobileStream.status !== 'error') {
      void mobileStream.disconnect();
    } else {
      void mobileStream.startSession();
    }
  }, [mobileStream]);

  const handleUpdateSettings = useCallback((patch: Partial<UserSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  const handleResetSettings = useCallback(() => {
    setSettings({ ...DEFAULT_SETTINGS });
    saveSettings(DEFAULT_SETTINGS);
  }, []);

  const handleFlipFacingMode = useCallback(() => {
    const nextFacing = settings.facingMode === 'user' ? 'environment' : 'user';
    handleUpdateSettings({ facingMode: nextFacing });
    if (tracker.cameraStatus === 'active') {
      void tracker.startCamera({ facingMode: nextFacing, deviceId: '' });
    }
  }, [handleUpdateSettings, settings.facingMode, tracker]);

  return (
    <div className="flex min-h-screen flex-col">
      <TopNav
        activeRoute={activeRoute}
        onNavigate={handleNavigate}
        cameraStatus={tracker.cameraStatus}
        onToggleCamera={handleToggleCamera}
        inputMode={inputMode}
        mobileStatus={mobileStream.status}
        onToggleMobile={handleToggleMobile}
      />

      <main className="flex-1">
        {activeRoute === 'overview' && <LandingView onNavigate={handleNavigate} />}

        {(activeRoute === 'dashboard' || activeRoute === 'playground') && (
          <DashboardView
            mode={activeRoute}
            inputMode={inputMode}
            onChangeInputMode={handleChangeInputMode}
            cameraStatus={tracker.cameraStatus}
            errorInfo={tracker.errorInfo}
            telemetry={tracker.telemetry}
            settings={settings}
            availableCameras={tracker.availableCameras}
            selectedDeviceId={tracker.selectedDeviceId}
            sourceType={tracker.sourceType}
            attachVideoElement={tracker.attachVideoElement}
            canvasRef={tracker.canvasRef}
            workspaceRef={workspaceRef}
            logs={logs}
            mobileStream={{
              status: mobileStream.status,
              errorMessage: mobileStream.errorMessage,
              session: mobileStream.session,
              mobileMeta: mobileStream.mobileMeta,
              hasVideoTrack: mobileStream.hasVideoTrack,
              stats: mobileStream.stats,
              remainingSeconds: mobileStream.remainingSeconds,
              attachVideoElement: mobileStream.attachVideoElement,
              onConnectMobile: () => void mobileStream.startSession(),
              onDisconnect: () => void mobileStream.disconnect(),
            }}
            onStartCamera={() => void tracker.startCamera()}
            onStartWindowCapture={() => void tracker.startWindowCapture()}
            onStopCamera={tracker.stopCamera}
            onFlipFacingMode={handleFlipFacingMode}
            onSelectCamera={(id) => void tracker.selectCamera(id)}
            onRefreshCameras={tracker.refreshDevices}
            onClearLogs={() => setLogs([])}
            onLogAction={appendLog}
          />
        )}

        {activeRoute === 'studio' && (
          <GestureStudioView
            cameraStatus={tracker.cameraStatus}
            errorInfo={tracker.errorInfo}
            sourceType={tracker.sourceType}
            cameraLabel={tracker.telemetry.cameraLabel}
            userSettings={settings}
            availableCameras={tracker.availableCameras}
            selectedDeviceId={tracker.selectedDeviceId}
            attachVideoElement={tracker.attachVideoElement}
            canvasRef={tracker.canvasRef}
            rawHandsRef={rawHandsRef}
            onStartCamera={() => void tracker.startCamera()}
            onStartWindowCapture={() => void tracker.startWindowCapture()}
            onStopCamera={() => {
              tracker.stopCamera();
              rawHandsRef.current = [];
            }}
            onFlipFacingMode={handleFlipFacingMode}
            onSelectCamera={(id) => void tracker.selectCamera(id)}
            onRefreshCameras={tracker.refreshDevices}
          />
        )}

        {activeRoute === 'scanner' && (
          <ObjectScannerView
            cameraStatus={tracker.cameraStatus}
            errorInfo={tracker.errorInfo}
            sourceType={tracker.sourceType}
            cameraLabel={tracker.telemetry.cameraLabel}
            userSettings={settings}
            availableCameras={tracker.availableCameras}
            selectedDeviceId={tracker.selectedDeviceId}
            attachVideoElement={tracker.attachVideoElement}
            onStartCamera={() => void tracker.startCamera()}
            onStartWindowCapture={() => void tracker.startWindowCapture()}
            onStopCamera={() => {
              tracker.stopCamera();
              rawHandsRef.current = [];
            }}
            onFlipFacingMode={handleFlipFacingMode}
            onSelectCamera={(id) => void tracker.selectCamera(id)}
            onRefreshCameras={tracker.refreshDevices}
          />
        )}

        {activeRoute === 'gestures' && (
          <GestureGuideView onOpenDashboard={() => handleNavigate('dashboard')} />
        )}

        {activeRoute === 'settings' && (
          <SettingsView
            settings={settings}
            availableCameras={tracker.availableCameras}
            selectedDeviceId={tracker.selectedDeviceId}
            onSelectCamera={(id) => void tracker.selectCamera(id)}
            onRefreshCameras={tracker.refreshDevices}
            onChange={handleUpdateSettings}
            onReset={handleResetSettings}
          />
        )}
      </main>

      <footer className="border-t border-slate-200 bg-slate-50/70">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-6 text-xs text-slate-500 sm:px-6 lg:px-8">
          <span>Kinetix · Browser-local hand tracking powered by MediaPipe Tasks Vision</span>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => handleNavigate('studio')}
              className="hover:text-slate-900 transition-colors cursor-pointer"
            >
              3D Gesture Studio
            </button>
            <button
              type="button"
              onClick={() => handleNavigate('scanner')}
              className="hover:text-slate-900 transition-colors cursor-pointer"
            >
              Object Scanner
            </button>
            <button
              type="button"
              onClick={() => handleNavigate('gestures')}
              className="hover:text-slate-900 transition-colors cursor-pointer"
            >
              Gesture Guide
            </button>
            <button
              type="button"
              onClick={() => handleNavigate('settings')}
              className="hover:text-slate-900 transition-colors cursor-pointer"
            >
              Settings
            </button>
            <button
              type="button"
              onClick={() => handleNavigate('dashboard')}
              className="hover:text-slate-900 transition-colors cursor-pointer"
            >
              Dashboard
            </button>
          </div>
        </div>
      </footer>

      <VirtualCursorOverlay ref={cursorOverlayRef} />
    </div>
  );
}
