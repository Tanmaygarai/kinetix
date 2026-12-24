import {
  AlertTriangle,
  Camera,
  CameraOff,
  Check,
  Cloud,
  Copy,
  History,
  ImagePlus,
  Loader2,
  Maximize2,
  Minimize2,
  MonitorUp,
  RefreshCw,
  ScanEye,
  Sparkles,
  SwitchCamera,
  Trash2,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CameraErrorInfo, CameraStatus, UserSettings } from '../types/vision';
import {
  classifyColorName,
  localObjectDetector,
  type LocalDetectionBox,
} from '../vision/localObjectDetector';
import type { VideoDeviceOption } from '../vision/useHandTracker';

type ScanLanguage = 'banglish' | 'bn' | 'en';
type ScannerEngineMode = 'offline' | 'cloud';

interface ColorSwatch {
  name: string;
  hex: string;
}

export interface ScanObjectResult {
  objectName: string;
  objectNameBengali: string;
  category: string;
  primaryColorName: string;
  primaryColorHex: string;
  secondaryColors: ColorSwatch[];
  material: string;
  confidence: 'high' | 'medium' | 'low';
  description: string;
  scannedAt: string;
  source?: ScannerEngineMode;
}

interface ObjectScannerViewProps {
  cameraStatus: CameraStatus;
  errorInfo: CameraErrorInfo | null;
  sourceType: 'webcam' | 'window';
  cameraLabel: string;
  userSettings: UserSettings;
  availableCameras: VideoDeviceOption[];
  selectedDeviceId: string;
  attachVideoElement: (video: HTMLVideoElement | null) => void;
  onStartCamera: () => void;
  onStartWindowCapture: () => void;
  onStopCamera: () => void;
  onFlipFacingMode: () => void;
  onSelectCamera: (deviceId: string) => void;
  onRefreshCameras: () => Promise<VideoDeviceOption[]>;
}

const HISTORY_KEY = 'kinetix_scanner_history_v1';

function loadHistory(): ScanObjectResult[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed.slice(0, 8) as ScanObjectResult[]) : [];
  } catch {
    return [];
  }
}

function saveHistory(items: ScanObjectResult[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, 8)));
  } catch {
    // Ignore storage errors
  }
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function mapBoxToViewport(
  box: LocalDetectionBox,
  mediaW: number,
  mediaH: number,
  viewW: number,
  viewH: number,
  fit: 'cover' | 'contain',
  mirrored: boolean
): { left: number; top: number; width: number; height: number } | null {
  if (mediaW <= 0 || mediaH <= 0 || viewW <= 0 || viewH <= 0) return null;
  const scale =
    fit === 'cover'
      ? Math.max(viewW / mediaW, viewH / mediaH)
      : Math.min(viewW / mediaW, viewH / mediaH);
  const renderedW = mediaW * scale;
  const renderedH = mediaH * scale;
  const offsetX = (viewW - renderedW) / 2;
  const offsetY = (viewH - renderedH) / 2;

  const normX = mirrored ? 1 - box.x - box.width : box.x;
  const rawLeft = offsetX + normX * renderedW;
  const rawTop = offsetY + box.y * renderedH;
  const rawW = box.width * renderedW;
  const rawH = box.height * renderedH;

  const left = Math.max(0, rawLeft);
  const top = Math.max(0, rawTop);
  const right = Math.min(viewW, rawLeft + rawW);
  const bottom = Math.min(viewH, rawTop + rawH);
  if (right - left < 8 || bottom - top < 8) return null;
  return { left, top, width: right - left, height: bottom - top };
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = src;
  });
}

function speakResult(result: ScanObjectResult, language: ScanLanguage): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const text =
      language === 'bn'
        ? `${result.objectNameBengali}। রং ${result.primaryColorName}।`
        : language === 'en'
        ? `${result.objectName}. Primary color is ${result.primaryColorName}.`
        : `Eta ${result.objectName}. Color holo ${result.primaryColorName}.`;
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = language === 'bn' ? 'bn-BD' : 'en-US';
    utter.rate = 1.0;
    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore speech synthesis errors on unsupported browsers
  }
}

export function ObjectScannerView({
  cameraStatus,
  errorInfo,
  sourceType,
  cameraLabel,
  userSettings,
  availableCameras,
  selectedDeviceId,
  attachVideoElement,
  onStartCamera,
  onStartWindowCapture,
  onStopCamera,
  onFlipFacingMode,
  onSelectCamera,
  onRefreshCameras,
}: ObjectScannerViewProps) {
  const [engineMode, setEngineMode] = useState<ScannerEngineMode>('offline');
  const [language, setLanguage] = useState<ScanLanguage>('banglish');
  const [autoScan, setAutoScan] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [loadingOfflineModel, setLoadingOfflineModel] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [result, setResult] = useState<ScanObjectResult | null>(null);
  const [detectedBoxes, setDetectedBoxes] = useState<LocalDetectionBox[]>([]);
  const [boxMediaDims, setBoxMediaDims] = useState<{ w: number; h: number; fit: 'cover' | 'contain'; mirrored: boolean }>({
    w: 0,
    h: 0,
    fit: 'cover',
    mirrored: false,
  });
  const [viewportDims, setViewportDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [history, setHistory] = useState<ScanObjectResult[]>(() => loadHistory());
  const [liveCenterColor, setLiveCenterColor] = useState<{ name: string; hex: string }>({
    name: 'Slate Gray',
    hex: '#64748b',
  });
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [copiedHex, setCopiedHex] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [scannerFullscreen, setScannerFullscreen] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inFlightRef = useRef(false);
  const offlineReadyRef = useRef(false);

  const handleVideoRef = useCallback(
    (node: HTMLVideoElement | null) => {
      videoElRef.current = node;
      attachVideoElement(node);
    },
    [attachVideoElement]
  );

  const isRunning = cameraStatus === 'active';
  const isBusy = cameraStatus === 'requesting' || cameraStatus === 'loading-model';
  const hasError =
    cameraStatus === 'error' ||
    cameraStatus === 'permission-denied' ||
    cameraStatus === 'no-camera';

  // Track viewport size for accurate bounding box overlay alignment
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      setViewportDims({ w: rect.width, h: rect.height });
    };
    updateSize();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Instant local center-pixel color sampler with human color name (zero latency, zero API cost)
  useEffect(() => {
    if (!isRunning) return;
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = 24;
    sampleCanvas.height = 24;
    const ctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const timer = window.setInterval(() => {
      const video = videoElRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0) return;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const box = Math.min(vw, vh) * 0.14;
      const sx = (vw - box) / 2;
      const sy = (vh - box) / 2;
      ctx.drawImage(video, sx, sy, box, box, 0, 0, 24, 24);
      const data = ctx.getImageData(0, 0, 24, 24).data;
      let r = 0;
      let g = 0;
      let b = 0;
      const count = data.length / 4;
      for (let i = 0; i < data.length; i += 4) {
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
      }
      const avgR = r / count;
      const avgG = g / count;
      const avgB = b / count;
      setLiveCenterColor({
        name: classifyColorName(avgR, avgG, avgB),
        hex: rgbToHex(avgR, avgG, avgB),
      });
    }, 260);

    return () => window.clearInterval(timer);
  }, [isRunning]);

  const recordResult = useCallback(
    (payload: ScanObjectResult) => {
      setResult(payload);
      setHistory((prev) => {
        const next = [payload, ...prev].slice(0, 8);
        saveHistory(next);
        return next;
      });
      if (voiceEnabled) {
        speakResult(payload, language);
      }
    },
    [language, voiceEnabled]
  );

  const runOfflineDetection = useCallback(
    async (
      source: HTMLVideoElement | HTMLImageElement,
      fit: 'cover' | 'contain',
      mirrored: boolean
    ) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      setScanning(true);
      setScanError(null);
      if (!offlineReadyRef.current) {
        setLoadingOfflineModel(true);
      }

      try {
        const detected = await localObjectDetector.detect(source, language);
        offlineReadyRef.current = true;
        const w = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
        const h = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
        setDetectedBoxes(detected.boxes);
        setBoxMediaDims({ w, h, fit, mirrored });

        const { boxes: _boxes, ...rest } = detected;
        void _boxes;
        recordResult(rest);
      } catch {
        setAutoScan(false);
        setScanError(
          'Offline detector could not load on this browser. Check your internet once to cache the model or try uploading a photo.'
        );
      } finally {
        setLoadingOfflineModel(false);
        inFlightRef.current = false;
        setScanning(false);
      }
    },
    [language, recordResult]
  );

  const identifyImagePayload = useCallback(
    async (base64DataUrl: string, mimeType: string) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      setScanning(true);
      setScanError(null);
      setDetectedBoxes([]);

      try {
        const response = await fetch('/api/vision/identify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: base64DataUrl,
            mimeType,
            language,
          }),
        });

        const contentType = response.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          setAutoScan(false);
          const isVercel =
            typeof window !== 'undefined' && window.location.hostname.endsWith('.vercel.app');
          setScanError(
            isVercel
              ? 'Vercel does not have the latest /api/vision/identify serverless function yet. Switch to Offline (Free) mode or push this update to GitHub with GEMINI_API_KEY configured.'
              : 'Object Scanner cloud backend is not available on this URL. Switch to Offline (Free) mode or open the live server URL.'
          );
          return;
        }

        const payload = (await response.json()) as ScanObjectResult & { error?: string };
        if (!response.ok) {
          if (response.status === 503 || response.status === 403 || response.status === 429) {
            setAutoScan(false);
          }
          setScanError(payload.error || 'Could not identify object. Please try again.');
          return;
        }

        recordResult({ ...payload, source: 'cloud' });
      } catch {
        setScanError('Network error while contacting Cloud AI. You can switch to Offline (Free) mode anytime.');
      } finally {
        inFlightRef.current = false;
        setScanning(false);
      }
    },
    [language, recordResult]
  );

  const captureAndIdentify = useCallback(async () => {
    const video = videoElRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0) {
      setScanError('Start the camera first, or upload a photo to identify.');
      return;
    }

    setPreviewImageUrl(null);
    if (engineMode === 'offline') {
      await runOfflineDetection(video, 'cover', Boolean(userSettings.mirrorCamera));
      return;
    }

    const maxW = 640;
    const scale = Math.min(1, maxW / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(160, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(120, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
    await identifyImagePayload(dataUrl, 'image/jpeg');
  }, [engineMode, identifyImagePayload, runOfflineDetection, userSettings.mirrorCamera]);

  // Auto-scan interval when toggled on (faster in free offline mode)
  useEffect(() => {
    if (!autoScan || !isRunning) return;
    const delayMs = engineMode === 'offline' ? 1800 : 4500;
    const interval = window.setInterval(() => {
      if (!inFlightRef.current) {
        void captureAndIdentify();
      }
    }, delayMs);
    return () => window.clearInterval(interval);
  }, [autoScan, captureAndIdentify, engineMode, isRunning]);

  // Lock body scroll while scanner is fullscreen
  useEffect(() => {
    if (!scannerFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [scannerFullscreen]);

  // Space shortcut to scan quickly; Escape to exit fullscreen
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape' && scannerFullscreen) {
        setScannerFullscreen(false);
        return;
      }
      if (e.code === 'Space' && isRunning && !scanning) {
        e.preventDefault();
        void captureAndIdentify();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [captureAndIdentify, isRunning, scannerFullscreen, scanning]);

  const handleStartCameraFs = useCallback(() => {
    setScannerFullscreen(true);
    onStartCamera();
  }, [onStartCamera]);

  const handleStartWindowFs = useCallback(() => {
    setScannerFullscreen(true);
    onStartWindowCapture();
  }, [onStartWindowCapture]);

  // Stop speech when leaving view
  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const handleSwitchMode = (nextMode: ScannerEngineMode) => {
    if (nextMode === engineMode) return;
    setEngineMode(nextMode);
    setAutoScan(false);
    setScanError(null);
    if (nextMode === 'cloud') {
      setDetectedBoxes([]);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setScanError('Please upload a JPEG, PNG, or WebP image.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setScanError('Image is too large. Please pick an image under 4 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      const url = typeof reader.result === 'string' ? reader.result : '';
      if (!url) return;
      setPreviewImageUrl(url);
      setDetectedBoxes([]);
      if (engineMode === 'offline') {
        try {
          const img = await loadImageElement(url);
          await runOfflineDetection(img, 'contain', false);
        } catch {
          setScanError('Could not read the uploaded image. Please pick another photo.');
        }
        return;
      }
      void identifyImagePayload(url, file.type);
    };
    reader.readAsDataURL(file);
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshCameras();
    } finally {
      window.setTimeout(() => setRefreshing(false), 300);
    }
  };

  const handleCopyHex = async (hex: string) => {
    try {
      await navigator.clipboard.writeText(hex);
      setCopiedHex(hex);
      window.setTimeout(() => setCopiedHex(null), 1500);
    } catch {
      // Ignore clipboard errors
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Ignore clipboard errors
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-gradient-to-b from-white via-sky-50/40 to-slate-50">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
              Object &amp; Color Scanner
            </h1>
            <p className="mt-0.5 text-sm text-slate-600">
              Detect object name, Bengali label, material, and exact color — free in-browser offline mode or Cloud AI (Gemini).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Engine mode switch: Offline (Free) vs Cloud AI (Gemini) */}
            <div
              className="inline-flex rounded-xl border border-slate-200 bg-white p-1"
              role="group"
              aria-label="Scanner engine mode"
            >
              <button
                type="button"
                onClick={() => handleSwitchMode('offline')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer transition-colors ${
                  engineMode === 'offline'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title="100% free local browser detection (no API key required)"
              >
                <WifiOff className="h-3.5 w-3.5" />
                Offline (Free)
              </button>
              <button
                type="button"
                onClick={() => handleSwitchMode('cloud')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer transition-colors ${
                  engineMode === 'cloud'
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title="High-detail cloud recognition using Gemini API"
              >
                <Cloud className="h-3.5 w-3.5" />
                Cloud AI (Gemini)
              </button>
            </div>

            {/* Language toggle */}
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
              {(
                [
                  ['banglish', 'Banglish'],
                  ['bn', 'বাংলা'],
                  ['en', 'English'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setLanguage(id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer transition-colors ${
                    language === id
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setVoiceEnabled((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                voiceEnabled
                  ? 'border-sky-200 bg-sky-50 text-sky-700'
                  : 'border-slate-200 bg-white text-slate-600'
              }`}
              title="Toggle voice readout"
            >
              {voiceEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
              Voice {voiceEnabled ? 'On' : 'Off'}
            </button>
          </div>
        </div>

        {/* Main grid */}
        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(320px,0.85fr)]">
          {/* LEFT: Camera Scanner Stage */}
          <section
            className={
              scannerFullscreen
                ? 'fixed inset-0 z-50 flex h-dvh w-screen flex-col overflow-hidden bg-slate-950'
                : 'overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm'
            }
          >
            {/* Bar */}
            <div
              className={`flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5 ${
                scannerFullscreen
                  ? 'border-white/10 bg-slate-950/95 text-white'
                  : 'border-slate-200 bg-white text-slate-900'
              }`}
            >
              <div
                className={`flex items-center gap-2 text-xs font-semibold ${
                  scannerFullscreen ? 'text-white' : 'text-slate-900'
                }`}
              >
                <span
                  className={`inline-block h-2 w-2 rounded-full ${
                    isRunning ? 'bg-emerald-500' : hasError ? 'bg-rose-500' : 'bg-slate-400'
                  }`}
                />
                <span>{isRunning ? (sourceType === 'window' ? 'Window Feed' : cameraLabel || 'Live Camera') : 'Camera Ready'}</span>
                {scannerFullscreen && (
                  <span
                    className={`hidden sm:inline rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      engineMode === 'offline'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-violet-500/25 text-violet-200'
                    }`}
                  >
                    {engineMode === 'offline' ? 'Offline' : 'Cloud AI'}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {availableCameras.length > 0 && (
                  <select
                    value={selectedDeviceId}
                    onChange={(e) => onSelectCamera(e.target.value)}
                    aria-label="Choose camera source"
                    className="max-w-[160px] truncate rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800"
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
                  className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:border-sky-400 hover:text-sky-700 cursor-pointer"
                  title="Refresh cameras"
                  aria-label="Refresh cameras"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={onFlipFacingMode}
                  className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:border-sky-400 hover:text-sky-700 cursor-pointer"
                  title="Switch front/rear camera"
                  aria-label="Flip camera"
                >
                  <SwitchCamera className="h-3.5 w-3.5" />
                </button>

                {isRunning || isBusy ? (
                  <button
                    type="button"
                    onClick={() => {
                      setAutoScan(false);
                      setDetectedBoxes([]);
                      setScannerFullscreen(false);
                      onStopCamera();
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                  >
                    <CameraOff className="h-3.5 w-3.5" />
                    Stop
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStartCameraFs}
                    className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 cursor-pointer"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    Start
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setScannerFullscreen((prev) => !prev)}
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold cursor-pointer ${
                    scannerFullscreen
                      ? 'bg-white/15 text-white hover:bg-white/25'
                      : 'border border-slate-200 bg-white text-slate-700 hover:border-sky-400 hover:text-sky-700'
                  }`}
                  title={scannerFullscreen ? 'Exit fullscreen (Esc)' : 'Fullscreen scanner'}
                  aria-label={scannerFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                >
                  {scannerFullscreen ? (
                    <Minimize2 className="h-3.5 w-3.5" />
                  ) : (
                    <Maximize2 className="h-3.5 w-3.5" />
                  )}
                  {scannerFullscreen && <span className="hidden sm:inline">Exit</span>}
                </button>
              </div>
            </div>

            {/* Viewport */}
            <div
              ref={viewportRef}
              className={`relative w-full overflow-hidden bg-slate-950 ${
                scannerFullscreen ? 'flex-1 min-h-0' : 'aspect-[4/3]'
              }`}
            >
              <video
                ref={handleVideoRef}
                playsInline
                muted
                autoPlay
                className={`h-full w-full object-cover ${
                  userSettings.mirrorCamera ? '-scale-x-100' : ''
                } ${isRunning && !previewImageUrl ? 'opacity-100' : 'opacity-0'}`}
              />

              {previewImageUrl && (
                <img
                  src={previewImageUrl}
                  alt="Uploaded object preview"
                  className="absolute inset-0 h-full w-full object-contain bg-slate-950"
                />
              )}

              {/* Live Offline Detection Bounding Boxes */}
              {engineMode === 'offline' &&
                detectedBoxes.length > 0 &&
                (isRunning || previewImageUrl) && (
                  <div className="pointer-events-none absolute inset-0 overflow-hidden">
                    {detectedBoxes.map((box, idx) => {
                      const mapped = mapBoxToViewport(
                        box,
                        boxMediaDims.w,
                        boxMediaDims.h,
                        viewportDims.w,
                        viewportDims.h,
                        boxMediaDims.fit,
                        boxMediaDims.mirrored
                      );
                      if (!mapped) return null;
                      const isPrimary = idx === 0;
                      const pct = Math.round(box.score * 100);
                      return (
                        <div
                          key={`${box.label}-${idx}`}
                          style={{
                            left: mapped.left,
                            top: mapped.top,
                            width: mapped.width,
                            height: mapped.height,
                          }}
                          className={`absolute rounded-xl border-2 transition-all duration-150 ${
                            isPrimary
                              ? 'border-emerald-400 bg-emerald-400/10'
                              : 'border-cyan-400/80 bg-cyan-400/5'
                          }`}
                        >
                          <div
                            className={`absolute ${mapped.top < 28 ? 'top-1 left-1' : '-top-6 left-0'} flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-semibold text-white shadow-sm ${
                              isPrimary ? 'bg-emerald-600' : 'bg-cyan-700/90'
                            }`}
                          >
                            <span
                              className="h-2.5 w-2.5 rounded-full border border-white/80 shrink-0"
                              style={{ backgroundColor: box.primaryColor.hex }}
                            />
                            <span>
                              {box.label} · {pct}%
                            </span>
                            {box.bengali !== box.label && (
                              <span className="opacity-90">({box.bengali})</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

              {/* Center target reticle + live pixel color swatch when camera is active */}
              {isRunning && !previewImageUrl && (
                <>
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div
                      className={`h-36 w-36 rounded-2xl border-2 transition-colors ${
                        scanning
                          ? 'border-cyan-400 shadow-[0_0_0_9999px_rgba(2,6,23,0.22)]'
                          : 'border-white/80 shadow-[0_0_0_9999px_rgba(2,6,23,0.16)]'
                      }`}
                    >
                      <div className="flex h-full w-full items-center justify-center">
                        <span className="h-2.5 w-2.5 rounded-full border-2 border-white" />
                      </div>
                    </div>
                  </div>

                  <div className="absolute bottom-3 left-3 flex items-center gap-2 rounded-xl bg-slate-950/85 px-3 py-1.5 text-xs text-white border border-white/15">
                    <span
                      className="h-4 w-4 rounded-full border border-white/70 shrink-0"
                      style={{ backgroundColor: liveCenterColor.hex }}
                    />
                    <span className="text-[11px] font-semibold text-white">{liveCenterColor.name}</span>
                    <span className="font-mono text-[11px] text-slate-300 uppercase">
                      {liveCenterColor.hex}
                    </span>
                  </div>
                </>
              )}

              {isBusy && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/95 p-6 text-center">
                  <Loader2 className="h-8 w-8 animate-spin text-sky-600" />
                  <p className="mt-3 text-sm font-semibold text-slate-900">
                    {cameraStatus === 'requesting'
                      ? 'Waiting for camera permission...'
                      : 'Preparing camera feed...'}
                  </p>
                </div>
              )}

              {cameraStatus === 'stopped' && !previewImageUrl && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-50 p-6 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-sky-200 bg-sky-50 text-sky-600">
                    <ScanEye className="h-6 w-6" />
                  </div>
                  <h2 className="mt-3.5 font-display text-lg font-semibold text-slate-900">
                    Point at any object to identify it
                  </h2>
                  <p className="mt-1 max-w-sm text-xs sm:text-sm text-slate-600">
                    Start your webcam (or rear camera on mobile) and hold an object inside the center box, or upload a photo.
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleStartCameraFs}
                      className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-sky-700 cursor-pointer"
                    >
                      <Camera className="h-4 w-4" />
                      Start Camera
                    </button>
                    <button
                      type="button"
                      onClick={handleStartWindowFs}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-800 hover:border-sky-500 cursor-pointer"
                    >
                      <MonitorUp className="h-4 w-4 text-sky-600" />
                      Window
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-800 hover:border-sky-500 cursor-pointer"
                    >
                      <ImagePlus className="h-4 w-4 text-violet-600" />
                      Upload Photo
                    </button>
                  </div>
                </div>
              )}

              {hasError && errorInfo && !previewImageUrl && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-white p-6 text-center">
                  <AlertTriangle className="h-7 w-7 text-rose-600" />
                  <h3 className="mt-2 font-display text-base font-semibold text-slate-900">
                    {errorInfo.title}
                  </h3>
                  <p className="mt-1 max-w-sm text-xs text-slate-600">{errorInfo.message}</p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={handleStartCameraFs}
                      className="rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 cursor-pointer"
                    >
                      Retry Camera
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-sky-400 cursor-pointer"
                    >
                      Upload Photo Instead
                    </button>
                    {errorInfo.code === 'permission-denied' && (
                      <button
                        type="button"
                        onClick={() => void handleCopyUrl()}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 cursor-pointer"
                      >
                        {copiedUrl ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedUrl ? 'Copied' : 'Copy URL'}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Compact docked Detection Result inside fullscreen mode */}
            {scannerFullscreen && (result || scanError) && (
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/10 bg-slate-900/95 px-4 py-2.5 text-white">
                {scanError && !result ? (
                  <p className="text-xs text-rose-300">{scanError}</p>
                ) : result ? (
                  <div className="flex flex-wrap items-center gap-3 min-w-0">
                    <span
                      className="h-8 w-8 shrink-0 rounded-lg border border-white/30"
                      style={{ backgroundColor: result.primaryColorHex }}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-display text-sm sm:text-base font-semibold text-white truncate">
                          {result.objectName}
                        </span>
                        {result.objectNameBengali && (
                          <span className="text-xs font-medium text-sky-300 truncate">
                            {result.objectNameBengali}
                          </span>
                        )}
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            result.source === 'offline'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-violet-500/25 text-violet-200'
                          }`}
                        >
                          {result.source === 'offline' ? 'Offline' : 'Cloud AI'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300">
                        {result.primaryColorName}{' '}
                        <span className="font-mono uppercase text-slate-400">{result.primaryColorHex}</span>
                        {result.material ? ` · ${result.material}` : ''}
                      </p>
                    </div>
                  </div>
                ) : null}

                {result && (
                  <button
                    type="button"
                    onClick={() => speakResult(result, language)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20 cursor-pointer"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    Speak
                  </button>
                )}
              </div>
            )}

            {/* Scanner Action Footer */}
            <div
              className={`flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 ${
                scannerFullscreen
                  ? 'border-white/10 bg-slate-950/95'
                  : 'border-slate-200 bg-slate-50/90'
              }`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void captureAndIdentify()}
                  disabled={scanning || !isRunning}
                  className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold text-white shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer ${
                    engineMode === 'offline'
                      ? 'bg-gradient-to-r from-emerald-600 to-teal-600'
                      : 'bg-gradient-to-r from-sky-600 to-violet-600'
                  }`}
                >
                  {scanning ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  {scanning
                    ? loadingOfflineModel
                      ? 'Loading model...'
                      : 'Scanning...'
                    : engineMode === 'offline'
                    ? 'Scan Object (Space)'
                    : 'Identify Object (Space)'}
                </button>

                <button
                  type="button"
                  onClick={() => setAutoScan((prev) => !prev)}
                  disabled={!isRunning}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold cursor-pointer disabled:opacity-45 ${
                    autoScan
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-sky-400'
                  }`}
                >
                  Auto-Scan: {autoScan ? `On (${engineMode === 'offline' ? '1.8s' : '4.5s'})` : 'Off'}
                </button>
              </div>

              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => void handleFileUpload(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={scanning}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:border-sky-400 cursor-pointer disabled:opacity-50"
                >
                  <ImagePlus className="h-3.5 w-3.5 text-violet-600" />
                  Upload Photo
                </button>
                {previewImageUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewImageUrl(null);
                      setDetectedBoxes([]);
                    }}
                    className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Back to Live
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* RIGHT: Result Card & History */}
          <aside className="flex flex-col gap-4">
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Detection Result
                  </h2>
                  {result && (
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                        result.source === 'offline'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-violet-50 text-violet-700 border border-violet-200'
                      }`}
                    >
                      {result.source === 'offline' ? 'Offline' : 'Cloud AI'}
                    </span>
                  )}
                </div>
                {result && (
                  <button
                    type="button"
                    onClick={() => speakResult(result, language)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-sky-400 hover:text-sky-700 cursor-pointer"
                  >
                    <Volume2 className="h-3 w-3" />
                    Speak
                  </button>
                )}
              </div>

              {scanError && (
                <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                  {scanError}
                </div>
              )}

              {!result && !scanning && !scanError && (
                <div className="py-10 text-center">
                  <ScanEye className="mx-auto h-8 w-8 text-slate-300" />
                  <p className="mt-2 text-sm font-medium text-slate-700">
                    {engineMode === 'offline'
                      ? 'Offline detector ready (free, no API key)'
                      : 'Cloud AI detector ready'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Hold an object in front of your camera and press{' '}
                    <span className="font-semibold">
                      {engineMode === 'offline' ? 'Scan Object' : 'Identify Object'}
                    </span>{' '}
                    or <span className="font-semibold">Space</span>.
                  </p>
                </div>
              )}

              {scanning && !result && (
                <div className="py-10 text-center">
                  <Loader2 className="mx-auto h-7 w-7 animate-spin text-sky-600" />
                  <p className="mt-2 text-xs font-medium text-slate-600">
                    {loadingOfflineModel
                      ? 'Loading local detector (first scan only)...'
                      : 'Analyzing object & colors...'}
                  </p>
                </div>
              )}

              {result && (
                <div className="mt-3.5 space-y-4">
                  {/* Object name & Bengali label */}
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
                        {result.objectName}
                      </h3>
                      <p className="mt-0.5 text-base font-medium text-sky-700">
                        {result.objectNameBengali}
                      </p>
                    </div>
                    <span
                      className={`rounded-lg px-2 py-1 text-[10px] font-semibold uppercase tracking-wide ${
                        result.confidence === 'high'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : result.confidence === 'medium'
                          ? 'bg-amber-50 text-amber-700 border border-amber-200'
                          : 'bg-rose-50 text-rose-700 border border-rose-200'
                      }`}
                    >
                      {result.confidence}
                    </span>
                  </div>

                  {result.description && (
                    <p className="text-sm leading-relaxed text-slate-600">{result.description}</p>
                  )}

                  {/* Primary color card */}
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="flex items-center gap-3">
                      <span
                        className="h-11 w-11 rounded-xl border border-black/10 shadow-xs shrink-0"
                        style={{ backgroundColor: result.primaryColorHex }}
                      />
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          Primary Color
                        </p>
                        <p className="text-sm font-semibold text-slate-900">
                          {result.primaryColorName}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500 uppercase">
                          {result.primaryColorHex}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyHex(result.primaryColorHex)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:border-sky-400 cursor-pointer"
                    >
                      {copiedHex === result.primaryColorHex ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedHex === result.primaryColorHex ? 'Copied' : 'Copy'}
                    </button>
                  </div>

                  {/* Secondary colors */}
                  {result.secondaryColors.length > 0 && (
                    <div>
                      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Other Visible Colors
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {result.secondaryColors.map((c, idx) => (
                          <button
                            key={`${c.hex}-${idx}`}
                            type="button"
                            onClick={() => void handleCopyHex(c.hex)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 hover:border-sky-400 cursor-pointer"
                            title={`Copy ${c.hex}`}
                          >
                            <span
                              className="h-3 w-3 rounded-full border border-black/15"
                              style={{ backgroundColor: c.hex }}
                            />
                            <span>{c.name}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Category & Material */}
                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        Category
                      </p>
                      <p className="mt-0.5 text-xs font-semibold text-slate-800">{result.category}</p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        Material
                      </p>
                      <p className="mt-0.5 text-xs font-semibold text-slate-800">{result.material}</p>
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* Recent Scan History */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <History className="h-3.5 w-3.5 text-sky-600" />
                  Recent Scans
                </h2>
                {history.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setHistory([]);
                      saveHistory([]);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                    Clear
                  </button>
                )}
              </div>

              {history.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-400">
                  Scanned objects will appear here.
                </p>
              ) : (
                <div className="mt-2 space-y-1.5">
                  {history.map((item, idx) => (
                    <button
                      key={`${item.scannedAt}-${idx}`}
                      type="button"
                      onClick={() => setResult(item)}
                      className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/60 px-2.5 py-2 text-left hover:border-sky-200 hover:bg-sky-50/60 cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="h-4 w-4 rounded-full border border-black/15 shrink-0"
                          style={{ backgroundColor: item.primaryColorHex }}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-slate-900">
                            {item.objectName}
                          </p>
                          <p className="truncate text-[10px] text-slate-500">
                            {item.primaryColorName} · {item.objectNameBengali}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-0.5 shrink-0">
                        <span className="font-mono text-[10px] text-slate-400">
                          {new Date(item.scannedAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        <span
                          className={`text-[9px] font-semibold ${
                            item.source === 'offline' ? 'text-emerald-600' : 'text-violet-600'
                          }`}
                        >
                          {item.source === 'offline' ? 'Offline' : 'Cloud'}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </aside>
        </div>
      </div>
    </div>
  );
}
