import { GoogleGenAI } from '@google/genai';

interface VercelLikeRequest {
  method?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}

interface VercelLikeResponse {
  status: (code: number) => VercelLikeResponse;
  json: (payload: Record<string, unknown>) => void;
  setHeader: (name: string, value: string) => void;
  end: () => void;
}

const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
const VISION_RATE_LIMIT_MAX = 20;
const VISION_RATE_LIMIT_WINDOW_MS = 60 * 1000;

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

let cachedClient: GoogleGenAI | null = null;
let cachedKey = '';
function getGeminiClient(): GoogleGenAI | null {
  const raw = process.env.GEMINI_API_KEY?.trim() || '';
  const apiKey = raw.replace(/^['"]|['"]$/g, '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  if (!cachedClient || cachedKey !== apiKey) {
    cachedKey = apiKey;
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedClient;
}

function redactErrorDetail(raw: string): string {
  return raw
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[redacted-key]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

function getClientIp(req: VercelLikeRequest): string {
  const fwd = req.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) return fwd.split(',')[0].trim();
  if (Array.isArray(fwd) && fwd[0]) return fwd[0].split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const existing = rateBuckets.get(ip);
  if (!existing || now >= existing.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + VISION_RATE_LIMIT_WINDOW_MS });
    return true;
  }
  if (existing.count >= VISION_RATE_LIMIT_MAX) return false;
  existing.count += 1;
  return true;
}

function safeHex(val: unknown, fallback = '#64748b'): string {
  return typeof val === 'string' && HEX_COLOR_REGEX.test(val.trim())
    ? val.trim().toLowerCase()
    : fallback;
}

function safeText(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  return val.trim().slice(0, maxLen) || fallback;
}

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
): Promise<void> {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }

  const ip = getClientIp(req);
  if (!checkRateLimit(ip)) {
    res.status(429).json({
      error: 'Too many scan requests. Please wait a moment before scanning again.',
    });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'GEMINI_API_KEY is missing on this deployment. Add GEMINI_API_KEY in Vercel Settings > Environment Variables and redeploy.',
    });
    return;
  }

  let body: Record<string, unknown> = {};
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
    body = req.body as Record<string, unknown>;
  } else if (typeof req.body === 'string') {
    try {
      const parsed = JSON.parse(req.body);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
  }

  const rawImage = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
  const mimeType =
    typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : 'image/jpeg';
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
            objectName: {
              type: 'string',
              description: 'Short common name of the object in English.',
            },
            objectNameBengali: {
              type: 'string',
              description: 'Common name of the object in Bengali script.',
            },
            category: {
              type: 'string',
              description:
                'Category such as Electronics, Drinkware, Fruit, Book, Tool, Clothing, Hand, etc.',
            },
            primaryColorName: {
              type: 'string',
              description: 'Dominant visible color name in English.',
            },
            primaryColorHex: {
              type: 'string',
              description: 'Exact #RRGGBB hex color code for the primary color.',
            },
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
            material: {
              type: 'string',
              description: 'Likely material (Plastic, Metal, Glass, Wood, Fabric, Paper, etc.).',
            },
            confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
            description: {
              type: 'string',
              description: 'One concise sentence describing the object and its appearance.',
            },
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
      res
        .status(502)
        .json({ error: 'Vision model returned an empty response. Try again in better light.' });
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

    res.status(200).json({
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
        error: 'AI quota reached temporarily. Please wait a bit or check GEMINI_API_KEY.',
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
        error: `Vision API key was rejected (${safeMsg}). Check GEMINI_API_KEY in Vercel/Settings (no quotes, no HTTP referrer restriction).`,
      });
      return;
    }
    res.status(502).json({
      error: `Could not identify the object right now (${safeMsg}). Please try scanning again.`,
    });
  }
}
