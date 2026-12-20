import QRCode from 'qrcode';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  MobileConnectionStatus,
  MobileIceServer,
  MobilePeerMeta,
  MobileSessionInfo,
  MobileStreamStats,
} from '../types/vision';

interface CreateSessionResponse {
  sessionId: string;
  hostToken: string;
  mobileToken: string;
  expiresAt: number;
  httpUrl: string;
  wsUrl: string;
  iceServers: MobileIceServer[];
}

const EMPTY_STATS: MobileStreamStats = {
  width: 0,
  height: 0,
  fps: 0,
  bitrateKbps: 0,
  iceState: 'new',
  connectionState: 'new',
};

function buildWsUrlFromWindow(serverWsUrl: string): string {
  // Always connect to the same origin that created the session so the WebSocket
  // reaches the exact server instance holding the in-memory session map.
  if (typeof window !== 'undefined') {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws/signaling`;
  }
  return serverWsUrl;
}

export function useMobileStream() {
  const [status, setStatus] = useState<MobileConnectionStatus>('disconnected');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [session, setSession] = useState<MobileSessionInfo | null>(null);
  const [mobileMeta, setMobileMeta] = useState<MobilePeerMeta | null>(null);
  const [hasVideoTrack, setHasVideoTrack] = useState(false);
  const [stats, setStats] = useState<MobileStreamStats>(EMPTY_STATS);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  // Keep hostToken strictly in memory (never stored in localStorage/sessionStorage)
  const hostTokenRef = useRef<string>('');
  const sessionIdRef = useRef<string>('');
  const wsUrlRef = useRef<string>('');
  const iceServersRef = useRef<MobileIceServer[]>([]);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const statsTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const prevBytesReceivedRef = useRef<{ bytes: number; ts: number } | null>(null);
  const intentionalCloseRef = useRef(false);

  const stopStatsPolling = useCallback(() => {
    if (statsTimerRef.current !== null) {
      window.clearInterval(statsTimerRef.current);
      statsTimerRef.current = null;
    }
    prevBytesReceivedRef.current = null;
  }, []);

  const stopPing = useCallback(() => {
    if (pingTimerRef.current !== null) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
  }, []);

  const cleanupPeerConnection = useCallback(() => {
    stopStatsPolling();
    pendingCandidatesRef.current = [];
    setHasVideoTrack(false);
    setStats(EMPTY_STATS);

    if (pcRef.current) {
      pcRef.current.ontrack = null;
      pcRef.current.onicecandidate = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.oniceconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }

    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, [stopStatsPolling]);

  const attachVideoElement = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    if (el && streamRef.current && el.srcObject !== streamRef.current) {
      el.srcObject = streamRef.current;
      el.play().catch(() => {
        // Browser may require mute/interaction for autoplay
      });
    }
  }, []);

  const startStatsPolling = useCallback(() => {
    stopStatsPolling();
    statsTimerRef.current = window.setInterval(async () => {
      const pc = pcRef.current;
      const video = videoRef.current;
      if (!pc) return;

      let width = video?.videoWidth ?? 0;
      let height = video?.videoHeight ?? 0;
      let fps = 0;
      let bitrateKbps = 0;

      try {
        const report = await pc.getStats();
        report.forEach((stat) => {
          if (stat.type === 'inbound-rtp' && stat.kind === 'video') {
            if (typeof stat.frameWidth === 'number' && stat.frameWidth > 0) width = stat.frameWidth;
            if (typeof stat.frameHeight === 'number' && stat.frameHeight > 0) height = stat.frameHeight;
            if (typeof stat.framesPerSecond === 'number') fps = Math.round(stat.framesPerSecond);

            if (typeof stat.bytesReceived === 'number' && typeof stat.timestamp === 'number') {
              const prev = prevBytesReceivedRef.current;
              if (prev && stat.timestamp > prev.ts) {
                const deltaBytes = stat.bytesReceived - prev.bytes;
                const deltaSec = (stat.timestamp - prev.ts) / 1000;
                if (deltaSec > 0 && deltaBytes >= 0) {
                  bitrateKbps = Math.round((deltaBytes * 8) / 1000 / deltaSec);
                }
              }
              prevBytesReceivedRef.current = { bytes: stat.bytesReceived, ts: stat.timestamp };
            }
          }
        });
      } catch {
        // Ignore transient getStats errors during close
      }

      setStats({
        width,
        height,
        fps,
        bitrateKbps,
        iceState: pc.iceConnectionState,
        connectionState: pc.connectionState,
      });
    }, 1200);
  }, [stopStatsPolling]);

  const sendSignal = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Ignore send failure on closing socket
    }
  }, []);

  const ensurePeerConnection = useCallback((): RTCPeerConnection => {
    if (pcRef.current) {
      return pcRef.current;
    }

    const pc = new RTCPeerConnection({
      iceServers:
        iceServersRef.current.length > 0
          ? iceServersRef.current
          : [{ urls: 'stun:stun.l.google.com:19302' }],
    });

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        sendSignal({
          type: 'ice-candidate',
          candidate: {
            candidate: event.candidate.candidate,
            sdpMid: event.candidate.sdpMid,
            sdpMLineIndex: event.candidate.sdpMLineIndex,
          },
        });
      }
    };

    pc.ontrack = (event) => {
      const [remoteStream] = event.streams;
      if (remoteStream) {
        streamRef.current = remoteStream;
      } else {
        if (!streamRef.current) {
          streamRef.current = new MediaStream();
        }
        streamRef.current.addTrack(event.track);
      }

      if (videoRef.current && streamRef.current) {
        videoRef.current.srcObject = streamRef.current;
        videoRef.current.play().catch(() => {
          // User can click play if autoplay is restricted
        });
      }

      if (event.track.kind === 'video') {
        setHasVideoTrack(true);
        event.track.onended = () => {
          setHasVideoTrack(false);
        };
      }
    };

    const updateRealConnectionState = () => {
      const connState = pc.connectionState;
      const iceState = pc.iceConnectionState;

      setStats((prev) => ({
        ...prev,
        connectionState: connState,
        iceState,
      }));

      if (connState === 'connected') {
        setErrorMessage(null);
        setStatus('connected');
        startStatsPolling();
      } else if (connState === 'connecting' || iceState === 'checking') {
        setStatus('connecting-webrtc');
      } else if (connState === 'disconnected') {
        setStatus('reconnecting');
      } else if (connState === 'failed') {
        stopStatsPolling();
        setErrorMessage(
          'WebRTC peer connection failed. If your phone and PC are on different networks, configure a TURN server in .env.'
        );
        setStatus('error');
      } else if (connState === 'closed') {
        stopStatsPolling();
      }
    };

    pc.onconnectionstatechange = updateRealConnectionState;
    pc.oniceconnectionstatechange = updateRealConnectionState;

    pcRef.current = pc;
    return pc;
  }, [sendSignal, startStatsPolling, stopStatsPolling]);

  const flushPendingCandidates = useCallback(async (pc: RTCPeerConnection) => {
    const queue = pendingCandidatesRef.current;
    pendingCandidatesRef.current = [];
    for (const cand of queue) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // Ignore stale candidate errors
      }
    }
  }, []);

  const connectWebSocket = useCallback(
    (sessionId: string, hostToken: string, wsBaseUrl: string) => {
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
        wsRef.current = null;
      }
      stopPing();

      const wsUrl = new URL(wsBaseUrl);
      wsUrl.searchParams.set('sessionId', sessionId);
      wsUrl.searchParams.set('role', 'host');
      wsUrl.searchParams.set('token', hostToken);

      const ws = new WebSocket(wsUrl.toString());
      wsRef.current = ws;

      ws.onopen = () => {
        pingTimerRef.current = window.setInterval(() => {
          sendSignal({ type: 'ping' });
        }, 25_000);
      };

      ws.onmessage = async (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data));
        } catch {
          return;
        }

        const type = String(msg.type || '');

        if (type === 'session:joined') {
          const mobileConnected = Boolean(msg.mobileConnected);
          if (msg.mobileMeta && typeof msg.mobileMeta === 'object') {
            setMobileMeta(msg.mobileMeta as MobilePeerMeta);
          }
          if (typeof msg.expiresAt === 'number') {
            const exp = msg.expiresAt;
            setSession((prev) => (prev ? { ...prev, expiresAt: exp } : prev));
          }
          setStatus(mobileConnected ? 'signaling-connected' : 'waiting-for-mobile');
          return;
        }

        if (type === 'mobile:joined') {
          if (msg.mobileMeta && typeof msg.mobileMeta === 'object') {
            setMobileMeta(msg.mobileMeta as MobilePeerMeta);
          }
          setErrorMessage(null);
          setStatus('signaling-connected');
          return;
        }

        if (type === 'peer-meta' && msg.meta && typeof msg.meta === 'object') {
          setMobileMeta(msg.meta as MobilePeerMeta);
          return;
        }

        if (type === 'mobile:left') {
          cleanupPeerConnection();
          setMobileMeta(null);
          setStatus('waiting-for-mobile');
          return;
        }

        if (type === 'session:closed') {
          cleanupPeerConnection();
          stopPing();
          setMobileMeta(null);
          setSession(null);
          hostTokenRef.current = '';
          sessionIdRef.current = '';
          setStatus('disconnected');
          if (typeof msg.reason === 'string' && msg.reason !== 'Host disconnected') {
            setErrorMessage(msg.reason);
          }
          return;
        }

        if (type === 'offer' && typeof msg.sdp === 'string') {
          try {
            // Only reset if a prior connection was already negotiated or closed/failed,
            // so ICE candidates that arrived just before the first offer are preserved.
            if (
              pcRef.current &&
              (pcRef.current.remoteDescription?.type ||
                pcRef.current.connectionState === 'failed' ||
                pcRef.current.connectionState === 'closed')
            ) {
              cleanupPeerConnection();
            }
            setStatus('connecting-webrtc');
            const pc = ensurePeerConnection();
            await pc.setRemoteDescription(new RTCSessionDescription({ type: 'offer', sdp: msg.sdp }));
            await flushPendingCandidates(pc);
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            sendSignal({
              type: 'answer',
              sdp: answer.sdp,
            });
          } catch (err) {
            setErrorMessage(
              err instanceof Error ? `Failed to negotiate WebRTC offer: ${err.message}` : 'WebRTC offer negotiation failed.'
            );
            setStatus('error');
          }
          return;
        }

        if (type === 'ice-candidate' && msg.candidate && typeof msg.candidate === 'object') {
          const cand = msg.candidate as RTCIceCandidateInit;
          const pc = ensurePeerConnection();
          if (pc.remoteDescription && pc.remoteDescription.type) {
            try {
              await pc.addIceCandidate(new RTCIceCandidate(cand));
            } catch {
              // Ignore late ICE candidates
            }
          } else {
            pendingCandidatesRef.current.push(cand);
          }
        }
      };

      ws.onclose = (ev) => {
        stopPing();
        if (intentionalCloseRef.current) return;

        // Auth/expiration errors should not auto-reconnect
        if (ev.code === 4001 || ev.code === 4004 || ev.code === 4009) {
          cleanupPeerConnection();
          setSession(null);
          setErrorMessage(ev.reason || 'Signaling session ended.');
          setStatus('error');
          return;
        }

        if (sessionIdRef.current && hostTokenRef.current) {
          setStatus('reconnecting');
          reconnectTimerRef.current = window.setTimeout(() => {
            if (!intentionalCloseRef.current && sessionIdRef.current && hostTokenRef.current) {
              connectWebSocket(sessionIdRef.current, hostTokenRef.current, wsUrlRef.current);
            }
          }, 2000);
        }
      };

      ws.onerror = () => {
        // Error detail arrives on close event
      };
    },
    [cleanupPeerConnection, ensurePeerConnection, flushPendingCandidates, sendSignal, stopPing]
  );

  const disconnect = useCallback(async () => {
    intentionalCloseRef.current = true;
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    stopPing();

    const activeSessionId = sessionIdRef.current;
    const activeToken = hostTokenRef.current;

    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'disconnect' }));
        }
      } catch {
        // Ignore
      }
      wsRef.current.onclose = null;
      wsRef.current.close();
      wsRef.current = null;
    }

    cleanupPeerConnection();
    setMobileMeta(null);
    setSession(null);
    setErrorMessage(null);
    setStatus('disconnected');
    hostTokenRef.current = '';
    sessionIdRef.current = '';

    if (activeSessionId && activeToken) {
      try {
        await fetch(`/api/mobile/session/${encodeURIComponent(activeSessionId)}`, {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${activeToken}`,
          },
        });
      } catch {
        // Ignore network error during teardown
      }
    }
  }, [cleanupPeerConnection, stopPing]);

  const startSession = useCallback(async () => {
    await disconnect();
    intentionalCloseRef.current = false;
    setErrorMessage(null);
    setStatus('creating-session');

    try {
      const res = await fetch('/api/mobile/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });

      const contentType = res.headers.get('content-type') || '';
      const isJson = contentType.includes('application/json');

      if (!res.ok || !isJson) {
        if (isJson) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error || `Could not create signaling session (HTTP ${res.status}).`);
        }
        if (res.status === 404 || res.status === 405 || contentType.includes('text/html')) {
          throw new Error(
            'Signaling server not available on this URL (static hosting cannot run WebSocket signaling). Open the live Kinetix app server URL or run "npm start" with the Node backend.'
          );
        }
        throw new Error(`Could not create signaling session (HTTP ${res.status}).`);
      }

      const data = (await res.json()) as CreateSessionResponse;
      if (!data.sessionId || !data.hostToken || !data.mobileToken) {
        throw new Error('Signaling server returned an invalid session response.');
      }
      const wsUrl = buildWsUrlFromWindow(data.wsUrl);
      const httpUrl =
        typeof window !== 'undefined' ? window.location.origin : data.httpUrl;

      const hasTurn = (data.iceServers || []).some((s) => {
        const urls = Array.isArray(s.urls) ? s.urls : [s.urls];
        return urls.some((u) => /^turns?:/i.test(u));
      });

      const pairingObj = {
        v: 1,
        sessionId: data.sessionId,
        token: data.mobileToken,
        wsUrl,
        httpUrl,
      };
      const pairingJson = JSON.stringify(pairingObj);

      const qrDataUrl = await QRCode.toDataURL(pairingJson, {
        width: 280,
        margin: 1,
        color: {
          dark: '#0F172A',
          light: '#FFFFFF',
        },
        errorCorrectionLevel: 'M',
      });

      hostTokenRef.current = data.hostToken;
      sessionIdRef.current = data.sessionId;
      wsUrlRef.current = wsUrl;
      iceServersRef.current = data.iceServers || [];

      setSession({
        sessionId: data.sessionId,
        mobileToken: data.mobileToken,
        httpUrl,
        wsUrl,
        expiresAt: data.expiresAt,
        qrDataUrl,
        pairingJson,
        hasTurn,
      });

      setStatus('waiting-for-mobile');
      connectWebSocket(data.sessionId, data.hostToken, wsUrl);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to start mobile streaming session.'
      );
      setStatus('error');
    }
  }, [connectWebSocket, disconnect]);

  // Countdown timer for session expiry
  useEffect(() => {
    if (!session) {
      setRemainingSeconds(0);
      return;
    }
    const tick = () => {
      const secs = Math.max(0, Math.floor((session.expiresAt - Date.now()) / 1000));
      setRemainingSeconds(secs);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [session]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      intentionalCloseRef.current = true;
      if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
      stopPing();
      stopStatsPolling();
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
        wsRef.current = null;
      }
      if (pcRef.current) {
        pcRef.current.close();
        pcRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [stopPing, stopStatsPolling]);

  return {
    status,
    errorMessage,
    session,
    mobileMeta,
    hasVideoTrack,
    stats,
    remainingSeconds,
    attachVideoElement,
    startSession,
    disconnect,
  };
}
