import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const IS_PROD = process.env.NODE_ENV === 'production';

const SESSION_TTL_MS = 15 * 60 * 1000; // 15 minutes idle expiry
const MAX_SESSIONS = 200;
const MAX_WS_PAYLOAD_BYTES = 64 * 1024; // 64 KB
const CREATE_RATE_LIMIT_MAX = 20;
const CREATE_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const VISION_RATE_LIMIT_MAX = 20;
const VISION_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

const SESSION_ID_REGEX = /^KX-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const ALLOWED_SIGNAL_TYPES = new Set([
  'offer',
  'answer',
  'ice-candidate',
  'peer-meta',
  'ping',
  'disconnect',
]);

interface SignalingSession {
  id: string;
  hostTokenHash: Buffer;
  mobileTokenHash: Buffer;
  createdAt: number;
  lastActivityAt: number;
  expiresAt: number;
  hostWs: WebSocket | null;
  mobileWs: WebSocket | null;
  mobileMeta: {
    deviceName?: string;
    width?: number;
    height?: number;
  } | null;
}

const sessions = new Map<string, SignalingSession>();
const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();
const visionRateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

let geminiClient: GoogleGenAI | null = null;
let cachedGeminiKey = '';
function getGeminiClient(): GoogleGenAI | null {
  const raw = process.env.GEMINI_API_KEY?.trim() || '';
  const apiKey = raw.replace(/^['"]|['"]$/g, '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  if (!geminiClient || cachedGeminiKey !== apiKey) {
    cachedGeminiKey = apiKey;
    geminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return geminiClient;
}

function redactErrorDetail(raw: string): string {
  return raw
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[redacted-key]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

function checkVisionRateLimit(ip: string): boolean {
  const now = Date.now();
  const existing = visionRateLimitBuckets.get(ip);
  if (!existing || now >= existing.resetAt) {
    visionRateLimitBuckets.set(ip, { count: 1, resetAt: now + VISION_RATE_LIMIT_WINDOW_MS });
    return true;
  }
  if (existing.count >= VISION_RATE_LIMIT_MAX) return false;
  existing.count += 1;
  return true;
}

function safeHex(val: unknown, fallback = '#64748b'): string {
  return typeof val === 'string' && HEX_COLOR_REGEX.test(val.trim()) ? val.trim().toLowerCase() : fallback;
}

function safeText(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  return val.trim().slice(0, maxLen) || fallback;
}

function sha256(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function timingSafeMatch(token: string, expectedHash: Buffer): boolean {
  if (!token || token.length < 16 || token.length > 256) return false;
  const candidate = sha256(token);
  if (candidate.length !== expectedHash.length) return false;
  return crypto.timingSafeEqual(candidate, expectedHash);
}

function generateSessionId(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += alphabet[bytes[i] % alphabet.length];
    if (i === 3) out += '-';
  }
  return `KX-${out}`;
}

function generateToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

function extractBearerToken(req: Request): string {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return '';
  return auth.slice(7).trim();
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function checkCreateRateLimit(ip: string): boolean {
  const now = Date.now();
  const existing = rateLimitBuckets.get(ip);
  if (!existing || now >= existing.resetAt) {
    rateLimitBuckets.set(ip, { count: 1, resetAt: now + CREATE_RATE_LIMIT_WINDOW_MS });
    return true;
  }
  if (existing.count >= CREATE_RATE_LIMIT_MAX) {
    return false;
  }
  existing.count += 1;
  return true;
}

function sendJson(ws: WebSocket | null, payload: Record<string, unknown>): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // Socket may close between readyState check and send
  }
}

function closeSession(sessionId: string, reason: string): void {
  const session = sessions.get(sessionId);
  if (!session) return;
  sessions.delete(sessionId);

  sendJson(session.hostWs, { type: 'session:closed', sessionId, reason });
  sendJson(session.mobileWs, { type: 'session:closed', sessionId, reason });

  if (session.hostWs && session.hostWs.readyState <= WebSocket.OPEN) {
    session.hostWs.close(1000, reason);
  }
  if (session.mobileWs && session.mobileWs.readyState <= WebSocket.OPEN) {
    session.mobileWs.close(1000, reason);
  }
}

function buildIceServers(): Array<{ urls: string | string[]; username?: string; credential?: string }> {
  const servers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
    {
      urls: [
        'stun:stun.l.google.com:19302',
        'stun:stun1.l.google.com:19302',
      ],
    },
  ];

  // Optional custom STUN server list
  const extraStun = process.env.STUN_URL?.trim();
  if (extraStun && /^stuns?:\/\//i.test(extraStun)) {
    servers.push({ urls: extraStun });
  }

  // Optional TURN server configured via server-side environment variables
  const turnUrl = process.env.TURN_URL?.trim();
  const turnUsername = process.env.TURN_USERNAME?.trim();
  const turnCredential = process.env.TURN_CREDENTIAL?.trim();
  if (turnUrl && /^turns?:\/\//i.test(turnUrl)) {
    const turnEntry: { urls: string; username?: string; credential?: string } = { urls: turnUrl };
    if (turnUsername) turnEntry.username = turnUsername;
    if (turnCredential) turnEntry.credential = turnCredential;
    servers.push(turnEntry);
  }

  return servers;
}

function getBaseUrls(req: Request): { httpUrl: string; wsUrl: string } {
  const configuredAppUrl = process.env.APP_URL?.trim();
  if (configuredAppUrl && /^https?:\/\//i.test(configuredAppUrl) && !configuredAppUrl.includes('MY_APP_URL')) {
    const clean = configuredAppUrl.replace(/\/+$/, '');
    const ws = clean.replace(/^http/i, 'ws') + '/ws/signaling';
    return { httpUrl: clean, wsUrl: ws };
  }

  const forwardedProto = req.headers['x-forwarded-proto'];
  const proto = typeof forwardedProto === 'string'
    ? forwardedProto.split(',')[0].trim()
    : req.protocol || 'http';
  const safeProto = proto === 'https' ? 'https' : 'http';
  const hostHeader = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  const host = typeof hostHeader === 'string' ? hostHeader.split(',')[0].trim() : `localhost:${PORT}`;

  const httpUrl = `${safeProto}://${host}`;
  const wsProto = safeProto === 'https' ? 'wss' : 'ws';
  return { httpUrl, wsUrl: `${wsProto}://${host}/ws/signaling` };
}

function sanitizeMeta(raw: unknown): { deviceName?: string; width?: number; height?: number } | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const meta: { deviceName?: string; width?: number; height?: number } = {};
  if (typeof obj.deviceName === 'string') {
    meta.deviceName = obj.deviceName.replace(/[^\w\s().-]/g, '').slice(0, 64);
  }
  if (typeof obj.width === 'number' && Number.isFinite(obj.width) && obj.width > 0 && obj.width <= 10000) {
    meta.width = Math.round(obj.width);
  }
  if (typeof obj.height === 'number' && Number.isFinite(obj.height) && obj.height > 0 && obj.height <= 10000) {
    meta.height = Math.round(obj.height);
  }
  return meta;
}

// Periodically prune expired sessions and rate limit buckets
setInterval(() => {
  const now = Date.now();
  for (const [id, session] of sessions.entries()) {
    if (now >= session.expiresAt) {
      closeSession(id, 'Session expired');
    }
  }
  for (const [ip, bucket] of rateLimitBuckets.entries()) {
    if (now >= bucket.resetAt) {
      rateLimitBuckets.delete(ip);
    }
  }
  for (const [ip, bucket] of visionRateLimitBuckets.entries()) {
    if (now >= bucket.resetAt) {
      visionRateLimitBuckets.delete(ip);
    }
  }
}, 60_000).unref();

async function main(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  const smallJsonParser = express.json({ limit: '16kb' });
  app.use((req, res, next) => {
    if (req.path === '/api/vision/identify') {
      next();
      return;
    }
    smallJsonParser(req, res, next);
  });

  // Baseline security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, activeSessions: sessions.size });
  });

  // Public WebRTC ICE configuration (STUN + optional TURN from server env)
  app.get('/api/webrtc/config', (_req: Request, res: Response) => {
    const iceServers = buildIceServers();
    const hasTurn = iceServers.some((s) => {
      const urls = Array.isArray(s.urls) ? s.urls : [s.urls];
      return urls.some((u) => /^turns?:/i.test(u));
    });
    res.json({ iceServers, hasTurn });
  });

  // Create a new authenticated Mobile Screen Streaming session
  app.post('/api/mobile/session', (req: Request, res: Response) => {
    const ip = getClientIp(req);
    if (!checkCreateRateLimit(ip)) {
      res.status(429).json({ error: 'Too many sessions created. Please wait a few minutes and try again.' });
      return;
    }

    if (sessions.size >= MAX_SESSIONS) {
      // Drop oldest idle session with no mobile connected if cap reached
      for (const [id, s] of sessions.entries()) {
        if (!s.mobileWs) {
          closeSession(id, 'Session reclaimed');
          break;
        }
      }
      if (sessions.size >= MAX_SESSIONS) {
        res.status(503).json({ error: 'Signaling server is busy. Please retry shortly.' });
        return;
      }
    }

    let sessionId = generateSessionId();
    while (sessions.has(sessionId)) {
      sessionId = generateSessionId();
    }

    const hostToken = generateToken();
    const mobileToken = generateToken();
    const now = Date.now();
    const expiresAt = now + SESSION_TTL_MS;

    const session: SignalingSession = {
      id: sessionId,
      hostTokenHash: sha256(hostToken),
      mobileTokenHash: sha256(mobileToken),
      createdAt: now,
      lastActivityAt: now,
      expiresAt,
      hostWs: null,
      mobileWs: null,
      mobileMeta: null,
    };

    sessions.set(sessionId, session);

    const { httpUrl, wsUrl } = getBaseUrls(req);

    res.status(201).json({
      sessionId,
      hostToken,
      mobileToken,
      expiresAt,
      httpUrl,
      wsUrl,
      iceServers: buildIceServers(),
    });
  });

  // Fetch authenticated session status
  app.get('/api/mobile/session/:id', (req: Request, res: Response) => {
    const sessionId = String(req.params.id || '').toUpperCase();
    if (!SESSION_ID_REGEX.test(sessionId)) {
      res.status(400).json({ error: 'Invalid session ID format.' });
      return;
    }

    const session = sessions.get(sessionId);
    if (!session || Date.now() >= session.expiresAt) {
      res.status(404).json({ error: 'Session not found or expired.' });
      return;
    }

    const token = extractBearerToken(req);
    const isHost = timingSafeMatch(token, session.hostTokenHash);
    const isMobile = timingSafeMatch(token, session.mobileTokenHash);
    if (!isHost && !isMobile) {
      res.status(401).json({ error: 'Unauthorized session token.' });
      return;
    }

    res.json({
      sessionId: session.id,
      hostConnected: Boolean(session.hostWs && session.hostWs.readyState === WebSocket.OPEN),
      mobileConnected: Boolean(session.mobileWs && session.mobileWs.readyState === WebSocket.OPEN),
      mobileMeta: session.mobileMeta,
      expiresAt: session.expiresAt,
    });
  });

  // Explicitly disconnect and destroy session (host only)
  app.delete('/api/mobile/session/:id', (req: Request, res: Response) => {
    const sessionId = String(req.params.id || '').toUpperCase();
    if (!SESSION_ID_REGEX.test(sessionId)) {
      res.status(400).json({ error: 'Invalid session ID format.' });
      return;
    }

    const session = sessions.get(sessionId);
    if (!session) {
      res.status(200).json({ ok: true });
      return;
    }

    const token = extractBearerToken(req);
    if (!timingSafeMatch(token, session.hostTokenHash)) {
      res.status(401).json({ error: 'Unauthorized session token.' });
      return;
    }

    closeSession(sessionId, 'Host disconnected');
    res.json({ ok: true });
  });

  // Object & Color Scanner powered by Gemini Vision (server-side only)
  app.post(
    '/api/vision/identify',
    express.json({ limit: '4mb' }),
    async (req: Request, res: Response) => {
      const ip = getClientIp(req);
      if (!checkVisionRateLimit(ip)) {
        res.status(429).json({
          error: 'Too many scan requests. Please wait a moment before scanning again.',
        });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'Object Scanner AI key is not configured on the server. Please check GEMINI_API_KEY in Settings > Secrets.',
        });
        return;
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const rawImage = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
      const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : 'image/jpeg';
      const language =
        body.language === 'bn' || body.language === 'en' || body.language === 'banglish'
          ? body.language
          : 'banglish';

      if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
        res.status(400).json({ error: 'Unsupported image type. Use JPEG, PNG, or WebP.' });
        return;
      }

      const cleanedBase64 = rawImage.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
      if (
        cleanedBase64.length < 100 ||
        cleanedBase64.length > 3_500_000 ||
        !/^[A-Za-z0-9+/=]+$/.test(cleanedBase64.slice(0, 128))
      ) {
        res.status(400).json({ error: 'Invalid or oversized camera frame payload.' });
        return;
      }

      const langInstruction =
        language === 'bn'
          ? 'Write "description" in clear, natural Bengali script.'
          : language === 'en'
          ? 'Write "description" in concise, natural English.'
          : 'Write "description" in short, natural Banglish (Bengali written in English letters).';

      try {
        const interaction = await ai.interactions.create({
          model: 'gemini-helium',
          input: [
            {
              type: 'image',
              mime_type: mimeType,
              data: cleanedBase64,
            },
            {
              type: 'text',
              text:
                'Identify the main object shown in the center of this camera frame (ignore the background wall/desk unless it is the only thing visible). ' +
                'Return its exact common name in English and Bengali, category, primary visible color name and accurate hex code, up to 3 secondary colors, material, confidence level, and a short 1-sentence description. ' +
                langInstruction,
            },
          ],
          system_instruction:
            'You are a precise real-time camera object and color identifier. Be honest if the object is blurry, dark, or unclear by setting confidence to "low". Always return accurate JSON matching the schema.',
          generation_config: {
            thinking_level: 'minimal',
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                objectName: { type: 'string', description: 'Short common name of the object in English.' },
                objectNameBengali: { type: 'string', description: 'Common name of the object in Bengali script.' },
                category: { type: 'string', description: 'Category such as Electronics, Drinkware, Fruit, Book, Tool, Clothing, Hand, etc.' },
                primaryColorName: { type: 'string', description: 'Dominant visible color name in English (e.g., Sky Blue, Matte Black, Crimson Red).' },
                primaryColorHex: { type: 'string', description: 'Exact #RRGGBB hex color code for the primary color.' },
                secondaryColors: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      hex: { type: 'string' },
                    },
                    required: ['name', 'hex'],
                  },
                },
                material: { type: 'string', description: 'Likely material (Plastic, Metal, Glass, Wood, Fabric, Paper, etc.).' },
                confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
                description: { type: 'string', description: 'One concise sentence describing the object and its appearance.' },
              },
              required: [
                'objectName',
                'objectNameBengali',
                'category',
                'primaryColorName',
                'primaryColorHex',
                'secondaryColors',
                'material',
                'confidence',
                'description',
              ],
            },
          },
          store: false,
        });

        const rawJson = interaction.output_text?.trim();
        if (!rawJson) {
          res.status(502).json({ error: 'Vision model returned an empty response. Try again in better light.' });
          return;
        }

        const parsed = JSON.parse(rawJson) as Record<string, unknown>;
        const rawSec = Array.isArray(parsed.secondaryColors) ? parsed.secondaryColors : [];
        const secondaryColors = rawSec.slice(0, 3).map((item) => {
          const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
          return {
            name: safeText(obj.name, 40, 'Neutral'),
            hex: safeHex(obj.hex, '#94a3b8'),
          };
        });

        const confRaw = parsed.confidence;
        const confidence =
          confRaw === 'high' || confRaw === 'medium' || confRaw === 'low' ? confRaw : 'medium';

        res.json({
          objectName: safeText(parsed.objectName, 80, 'Unknown object'),
          objectNameBengali: safeText(parsed.objectNameBengali, 80, 'অজানা বস্তু'),
          category: safeText(parsed.category, 48, 'General'),
          primaryColorName: safeText(parsed.primaryColorName, 48, 'Unknown'),
          primaryColorHex: safeHex(parsed.primaryColorHex, '#64748b'),
          secondaryColors,
          material: safeText(parsed.material, 40, 'Unknown'),
          confidence,
          description: safeText(parsed.description, 260, ''),
          scannedAt: new Date().toISOString(),
        });
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : 'Vision identification failed.';
        const safeMsg = redactErrorDetail(rawMsg);
        const lower = rawMsg.toLowerCase();
        if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
          res.status(429).json({
            error: 'AI quota reached temporarily. Please wait a bit or check your key in Settings > Secrets.',
          });
          return;
        }
        if (
          lower.includes('403') ||
          lower.includes('api_key') ||
          lower.includes('api key') ||
          lower.includes('permission')
        ) {
          res.status(403).json({
            error: `Vision API key was rejected (${safeMsg}). Please verify GEMINI_API_KEY in Settings > Secrets.`,
          });
          return;
        }
        console.error('[vision/identify] error:', err);
        res.status(502).json({
          error: `Could not identify the object right now (${safeMsg}). Please try scanning again.`,
        });
      }
    }
  );

  // Return JSON 404 for any unmatched /api routes instead of falling through to SPA HTML
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Static / Vite middleware
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('.wasm')) {
            res.setHeader('Content-Type', 'application/wasm');
          } else if (filePath.endsWith('.task') || filePath.endsWith('.tflite')) {
            res.setHeader('Content-Type', 'application/octet-stream');
          }
        },
      })
    );

    app.get(/^(?!\/api\/|\/ws\/).*/, (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const server = http.createServer(app);

  // WebSocket signaling server attached on the same port 3000
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
  });

  server.on('upgrade', (req, socket, head) => {
    const rawUrl = req.url || '';
    let parsed: URL;
    try {
      parsed = new URL(rawUrl, `http://${req.headers.host || 'localhost'}`);
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    if (parsed.pathname !== '/ws/signaling') {
      // Allow other upgrades (e.g., Vite HMR when enabled) to be ignored here
      if (IS_PROD) {
        socket.destroy();
      }
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
    let url: URL;
    try {
      url = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);
    } catch {
      ws.close(4000, 'Invalid signaling URL');
      return;
    }

    const sessionId = (url.searchParams.get('sessionId') || '').trim().toUpperCase();
    const role = (url.searchParams.get('role') || '').trim().toLowerCase();
    const token = (url.searchParams.get('token') || '').trim();

    if (!SESSION_ID_REGEX.test(sessionId) || (role !== 'host' && role !== 'mobile')) {
      ws.close(4000, 'Invalid sessionId or role');
      return;
    }

    const session = sessions.get(sessionId);
    if (!session || Date.now() >= session.expiresAt) {
      ws.close(4004, 'Session not found or expired');
      return;
    }

    const expectedHash = role === 'host' ? session.hostTokenHash : session.mobileTokenHash;
    if (!timingSafeMatch(token, expectedHash)) {
      ws.close(4001, 'Authentication failed');
      return;
    }

    // Attach socket cleanly (replace stale closed socket if any)
    if (role === 'host') {
      if (session.hostWs && session.hostWs !== ws && session.hostWs.readyState === WebSocket.OPEN) {
        session.hostWs.close(4009, 'Replaced by newer host connection');
      }
      session.hostWs = ws;
    } else {
      if (session.mobileWs && session.mobileWs !== ws && session.mobileWs.readyState === WebSocket.OPEN) {
        session.mobileWs.close(4009, 'Another mobile device is already streaming');
      }
      session.mobileWs = ws;
    }

    const now = Date.now();
    session.lastActivityAt = now;
    session.expiresAt = now + SESSION_TTL_MS;

    // Send initial state sync to the newly joined peer
    sendJson(ws, {
      type: 'session:joined',
      sessionId: session.id,
      role,
      hostConnected: Boolean(session.hostWs && session.hostWs.readyState === WebSocket.OPEN),
      mobileConnected: Boolean(session.mobileWs && session.mobileWs.readyState === WebSocket.OPEN),
      mobileMeta: session.mobileMeta,
      expiresAt: session.expiresAt,
    });

    // Notify opposite peer
    const peer = role === 'host' ? session.mobileWs : session.hostWs;
    sendJson(peer, {
      type: role === 'host' ? 'host:joined' : 'mobile:joined',
      sessionId: session.id,
      mobileMeta: role === 'mobile' ? session.mobileMeta : undefined,
    });

    ws.on('message', (data) => {
      let parsedMsg: Record<string, unknown>;
      try {
        const text =
          typeof data === 'string'
            ? data
            : Buffer.isBuffer(data)
            ? data.toString('utf8')
            : Array.isArray(data)
            ? Buffer.concat(data).toString('utf8')
            : Buffer.from(data).toString('utf8');
        const raw = JSON.parse(text);
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          sendJson(ws, { type: 'error', message: 'Invalid signaling payload.' });
          return;
        }
        parsedMsg = raw as Record<string, unknown>;
      } catch {
        sendJson(ws, { type: 'error', message: 'Malformed JSON signaling message.' });
        return;
      }

      const msgType = typeof parsedMsg.type === 'string' ? parsedMsg.type : '';
      if (!ALLOWED_SIGNAL_TYPES.has(msgType)) {
        sendJson(ws, { type: 'error', message: 'Unsupported signaling message type.' });
        return;
      }

      const currentSession = sessions.get(sessionId);
      if (!currentSession) {
        ws.close(4004, 'Session expired');
        return;
      }

      const ts = Date.now();
      currentSession.lastActivityAt = ts;
      currentSession.expiresAt = ts + SESSION_TTL_MS;

      if (msgType === 'ping') {
        sendJson(ws, { type: 'pong', ts });
        return;
      }

      if (msgType === 'disconnect') {
        const otherPeer = role === 'host' ? currentSession.mobileWs : currentSession.hostWs;
        sendJson(otherPeer, {
          type: role === 'host' ? 'host:left' : 'mobile:left',
          sessionId: currentSession.id,
          reason: 'Peer requested disconnect',
        });
        ws.close(1000, 'Disconnected');
        return;
      }

      if (msgType === 'peer-meta' && role === 'mobile') {
        const cleanMeta = sanitizeMeta(parsedMsg.meta);
        if (cleanMeta) {
          currentSession.mobileMeta = cleanMeta;
          sendJson(currentSession.hostWs, {
            type: 'peer-meta',
            sessionId: currentSession.id,
            meta: cleanMeta,
          });
        }
        return;
      }

      // WebRTC SDP offer / answer / ICE candidate relay strictly within the same session
      const targetPeer = role === 'host' ? currentSession.mobileWs : currentSession.hostWs;
      if (!targetPeer || targetPeer.readyState !== WebSocket.OPEN) {
        sendJson(ws, { type: 'peer:offline', sessionId: currentSession.id });
        return;
      }

      if (msgType === 'offer' || msgType === 'answer') {
        const sdp = parsedMsg.sdp;
        if (typeof sdp !== 'string' || sdp.length === 0 || sdp.length > 48_000) {
          sendJson(ws, { type: 'error', message: 'Invalid SDP payload.' });
          return;
        }
        sendJson(targetPeer, {
          type: msgType,
          sessionId: currentSession.id,
          sdp,
          from: role,
        });
        return;
      }

      if (msgType === 'ice-candidate') {
        const candidate = parsedMsg.candidate;
        if (!candidate || typeof candidate !== 'object') {
          sendJson(ws, { type: 'error', message: 'Invalid ICE candidate.' });
          return;
        }
        const candObj = candidate as Record<string, unknown>;
        if (typeof candObj.candidate !== 'string' || candObj.candidate.length > 2048) {
          sendJson(ws, { type: 'error', message: 'Invalid ICE candidate string.' });
          return;
        }
        sendJson(targetPeer, {
          type: 'ice-candidate',
          sessionId: currentSession.id,
          from: role,
          candidate: {
            candidate: candObj.candidate,
            sdpMid: typeof candObj.sdpMid === 'string' ? candObj.sdpMid.slice(0, 64) : null,
            sdpMLineIndex:
              typeof candObj.sdpMLineIndex === 'number' && Number.isInteger(candObj.sdpMLineIndex)
                ? candObj.sdpMLineIndex
                : null,
          },
        });
      }
    });

    ws.on('close', () => {
      const currentSession = sessions.get(sessionId);
      if (!currentSession) return;

      if (role === 'host' && currentSession.hostWs === ws) {
        currentSession.hostWs = null;
        sendJson(currentSession.mobileWs, {
          type: 'host:left',
          sessionId: currentSession.id,
        });
      } else if (role === 'mobile' && currentSession.mobileWs === ws) {
        currentSession.mobileWs = null;
        currentSession.mobileMeta = null;
        sendJson(currentSession.hostWs, {
          type: 'mobile:left',
          sessionId: currentSession.id,
        });
      }
    });
  });

  server.listen(PORT, HOST, () => {
    console.log(`Kinetix server listening on http://${HOST}:${PORT} (${IS_PROD ? 'production' : 'development'})`);
  });
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
