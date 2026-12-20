import {
  AlertTriangle,
  Check,
  Copy,
  Loader2,
  Maximize2,
  Minimize2,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Unplug,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  MobileConnectionStatus,
  MobilePeerMeta,
  MobileSessionInfo,
  MobileStreamStats,
} from '../types/vision';

interface MobileStreamStageProps {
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
  compact?: boolean;
}

const STATUS_META: Record<MobileConnectionStatus, { label: string; dot: string; text: string }> = {
  disconnected: { label: 'Disconnected', dot: 'bg-slate-300', text: 'text-slate-500' },
  'creating-session': { label: 'Creating Session', dot: 'bg-sky-500', text: 'text-sky-600' },
  'waiting-for-mobile': { label: 'Waiting for Mobile', dot: 'bg-amber-500', text: 'text-amber-600' },
  'signaling-connected': { label: 'Phone Joined · Negotiating', dot: 'bg-sky-500', text: 'text-sky-600' },
  'connecting-webrtc': { label: 'Connecting WebRTC', dot: 'bg-sky-500', text: 'text-sky-600' },
  connected: { label: 'Connected (Live WebRTC)', dot: 'bg-emerald-500', text: 'text-emerald-600' },
  reconnecting: { label: 'Reconnecting', dot: 'bg-amber-500', text: 'text-amber-600' },
  error: { label: 'Connection Failed', dot: 'bg-rose-500', text: 'text-rose-600' },
};

function formatCountdown(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function MobileStreamStage({
  status,
  errorMessage,
  session,
  mobileMeta,
  hasVideoTrack,
  stats,
  remainingSeconds,
  attachVideoElement,
  onConnectMobile,
  onDisconnect,
  compact = false,
}: MobileStreamStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [copiedField, setCopiedField] = useState<'id' | 'url' | 'json' | null>(null);
  const [showManual, setShowManual] = useState(false);

  const meta = STATUS_META[status];
  const isLiveStream = status === 'connected' && hasVideoTrack;
  const isSessionOpen =
    status === 'waiting-for-mobile' ||
    status === 'signaling-connected' ||
    status === 'connecting-webrtc' ||
    status === 'connected' ||
    status === 'reconnecting';

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  const handleToggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      // Fullscreen may be restricted in certain embedded iframes
    }
  };

  const handleCopy = async (field: 'id' | 'url' | 'json', value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 2000);
    } catch {
      // Ignore clipboard error
    }
  };

  return (
    <section ref={containerRef} className="glass-panel rounded-2xl overflow-hidden flex flex-col">
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-5">
        <div className="flex items-center gap-3 min-w-0">
          <span className={`inline-block h-2 w-2 rounded-full shrink-0 ${meta.dot}`} aria-hidden="true" />
          <span className="text-sm font-semibold text-slate-900 whitespace-nowrap">
            Mobile Screen Stream
          </span>
          <span className="text-slate-300" aria-hidden="true">·</span>
          <span className={`font-mono text-xs whitespace-nowrap truncate ${meta.text}`}>
            {status === 'connected' && !hasVideoTrack ? 'Connected (Awaiting Video)' : meta.label}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isLiveStream && stats.width > 0 && (
            <span className="hidden sm:inline font-mono text-xs text-slate-500 tabular-nums mr-1">
              {stats.width}×{stats.height} · {stats.fps} FPS
            </span>
          )}

          {isLiveStream && (
            <button
              type="button"
              onClick={() => void handleToggleFullscreen()}
              title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition-colors hover:border-sky-400 hover:text-sky-700 cursor-pointer"
            >
              {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
          )}

          {isSessionOpen ? (
            <button
              type="button"
              onClick={onDisconnect}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Unplug className="h-3.5 w-3.5" />
              Disconnect
            </button>
          ) : (
            <button
              type="button"
              onClick={onConnectMobile}
              disabled={status === 'creating-session'}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-sky-700 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Smartphone className="h-3.5 w-3.5" />
              Connect Mobile
            </button>
          )}
        </div>
      </div>

      {/* Viewport */}
      <div
        className={`relative w-full overflow-hidden ${
          isLiveStream ? 'bg-slate-950' : 'bg-slate-50'
        } ${
          isFullscreen
            ? 'flex-1 min-h-0'
            : compact
            ? 'min-h-[340px] aspect-[4/3]'
            : 'min-h-[380px] aspect-[4/3] sm:aspect-video'
        }`}
      >
        {/* Real incoming WebRTC mobile screen video */}
        <video
          ref={attachVideoElement}
          playsInline
          autoPlay
          muted
          className={`h-full w-full object-contain transition-opacity duration-200 ${
            isLiveStream ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        />

        {/* Bottom metadata scrim while streaming */}
        {isLiveStream && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-3 bg-gradient-to-t from-slate-950/85 via-slate-950/35 to-transparent px-4 pb-3 pt-10 text-xs text-slate-200">
            <span className="truncate">
              {mobileMeta?.deviceName ? `${mobileMeta.deviceName} · ` : ''}Live WebRTC screen stream
            </span>
            <span className="font-mono text-[11px] text-slate-300 tabular-nums whitespace-nowrap shrink-0">
              {stats.bitrateKbps > 0 ? `${stats.bitrateKbps} kbps · ` : ''}ICE: {stats.iceState}
            </span>
          </div>
        )}

        {/* State 1: Disconnected / Initial Connect Mobile prompt */}
        {status === 'disconnected' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center px-6 py-8 text-center">
            <div className="flex h-13 w-13 items-center justify-center rounded-2xl border border-sky-200 bg-sky-50 text-sky-600">
              <Smartphone className="h-6 w-6" />
            </div>
            <h3 className="mt-4 font-display text-xl font-semibold text-slate-900">
              Stream your Android phone screen
            </h3>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-600">
              Generate a secure one-time session ID and QR code. Scan it with the companion Android app (<span className="font-mono text-xs text-slate-800">android-screen-streamer</span>) to share your full screen over real WebRTC.
            </p>
            {errorMessage && (
              <p className="mt-2 max-w-md text-xs font-medium text-rose-600">{errorMessage}</p>
            )}
            <button
              type="button"
              onClick={onConnectMobile}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-sky-700 cursor-pointer"
            >
              <QrCode className="h-4 w-4" />
              Connect Mobile
            </button>
            <p className="mt-4 flex items-center gap-1.5 text-xs text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5 text-sky-600 shrink-0" />
              Authenticated WebSocket signaling · Direct peer-to-peer WebRTC media
            </p>
          </div>
        )}

        {/* State 2: Creating session / negotiating WebRTC */}
        {(status === 'creating-session' ||
          status === 'signaling-connected' ||
          status === 'connecting-webrtc' ||
          status === 'reconnecting' ||
          (status === 'connected' && !hasVideoTrack)) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/92 px-6 py-8 text-center backdrop-blur-sm">
            <Loader2 className="h-9 w-9 animate-spin text-sky-600" />
            <h3 className="mt-4 font-display text-lg font-semibold text-slate-900">
              {status === 'creating-session'
                ? 'Creating secure pairing session'
                : status === 'reconnecting'
                ? 'Reconnecting signaling session'
                : status === 'connecting-webrtc'
                ? 'Establishing WebRTC video stream'
                : status === 'connected'
                ? 'Peer connected · Waiting for video frame'
                : 'Android device connected · Negotiating SDP'}
            </h3>
            <p className="mt-1.5 max-w-md text-sm text-slate-600">
              {session
                ? `Session ${session.sessionId} · Waiting for live MediaProjection screen frames from your phone.`
                : 'Setting up authenticated WebSocket signaling channel and ICE servers.'}
            </p>
            {mobileMeta?.deviceName && (
              <p className="mt-2 font-mono text-xs text-sky-700">Device: {mobileMeta.deviceName}</p>
            )}
          </div>
        )}

        {/* State 3: Waiting for mobile with real QR Code & Session ID */}
        {status === 'waiting-for-mobile' && session && (
          <div className="absolute inset-0 overflow-y-auto px-5 py-5 kinetix-scroll">
            <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center gap-5 sm:flex-row sm:text-left text-center">
              {/* Real QR Code generated locally */}
              <div className="shrink-0 rounded-2xl border border-slate-200 bg-white p-3 shadow-xs">
                <img
                  src={session.qrDataUrl}
                  alt={`QR code to pair Android device with session ${session.sessionId}`}
                  className="h-40 w-40 sm:h-44 sm:w-44 block"
                />
              </div>

              <div className="min-w-0 flex-1 space-y-3">
                <div>
                  <h3 className="font-display text-lg font-semibold text-slate-900">
                    Scan with Android app
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Open Kinetix Screen Streamer on your Android phone, scan this QR code, and grant screen-capture permission.
                  </p>
                </div>

                {/* Session ID */}
                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
                  <div className="min-w-0 text-left">
                    <p className="text-[10px] font-medium text-slate-500">Session ID</p>
                    <p className="font-mono text-sm font-semibold text-slate-900 tracking-wide">
                      {session.sessionId}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopy('id', session.sessionId)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-sky-400 hover:text-sky-700 cursor-pointer shrink-0"
                  >
                    {copiedField === 'id' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedField === 'id' ? 'Copied' : 'Copy'}
                  </button>
                </div>

                {/* Manual pairing details toggle */}
                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-3 text-[11px]">
                  <span className="font-mono text-slate-500 tabular-nums">
                    Expires in {formatCountdown(remainingSeconds)}
                  </span>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => setShowManual((p) => !p)}
                    className="font-medium text-sky-700 hover:underline cursor-pointer"
                  >
                    {showManual ? 'Hide manual pairing' : 'Manual pairing payload'}
                  </button>
                </div>

                {showManual && (
                  <div className="rounded-lg border border-slate-200 bg-white p-2.5 text-left space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] text-slate-500 truncate">{session.wsUrl}</span>
                      <button
                        type="button"
                        onClick={() => void handleCopy('url', session.wsUrl)}
                        className="text-[10px] font-medium text-sky-700 hover:underline shrink-0 cursor-pointer"
                      >
                        {copiedField === 'url' ? 'Copied' : 'Copy WS'}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopy('json', session.pairingJson)}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:border-sky-400 hover:text-sky-700 cursor-pointer"
                    >
                      {copiedField === 'json' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedField === 'json' ? 'Pairing JSON Copied' : 'Copy Full Pairing Payload'}
                    </button>
                  </div>
                )}

                {!session.hasTurn && (
                  <p className="text-[11px] text-slate-500">
                    Using public STUN. For mobile data / strict NATs, add TURN credentials in <span className="font-mono">.env</span>.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* State 4: Error */}
        {status === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-white px-6 py-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-200 bg-rose-50 text-rose-600">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h3 className="mt-3.5 font-display text-lg font-semibold text-slate-900">
              Mobile stream disconnected
            </h3>
            <p className="mt-1.5 max-w-md text-sm text-slate-600">
              {errorMessage || 'Could not establish a real WebRTC stream with the mobile device.'}
            </p>
            <button
              type="button"
              onClick={onConnectMobile}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-sky-700 cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" />
              Start New Session
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
