// Supabase Edge Function: parse-food
// Recognizes food items and macros (КБЖУ) from text descriptions and/or food photos
// using Google Gemini API via server-side Supabase secret GEMINI_API_KEY.

declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): void;
};

interface NutritionItem {
  name: string;
  grams: number;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  isEstimated: boolean;
  coachNote: string;
}

interface ParseFoodRequest {
  mode?: 'text' | 'photo';
  text?: unknown;
  caption?: unknown;
  imageBase64?: unknown;
  mimeType?: unknown;
}

const MODEL_DISCOVERY_CACHE_TTL_MS = 10 * 60 * 1000;
const MODEL_DISCOVERY_TIMEOUT_MS = 10_000;
const EXCLUDED_MODEL_RE =
  /(embedding|aqa|imagen|veo|tts|audio|robotics|computer-use|deep-research|lyria|live|image-generation|bison|gecko|learnlm)/i;

let cachedDiscoveredModels: {
  models: string[];
  allGenerateContentModels: string[];
  fetchedAt: number;
} | null = null;

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

const MAX_IMAGE_BASE64_CHARS = 14_000_000; // ~10 MB raw image
const MAX_TEXT_CHARS = 2000;
const MAX_CAPTION_CHARS = 600;
const PER_MODEL_TIMEOUT_MS = 25_000;

const ZERO_CAL_DRINK_RE =
  /(вод[аыу]|минералк|чай без сахара|ч[её]рный чай|зел[её]ный чай|эспрессо|американо без молока|ч[её]рный кофе)/i;

const NUTRITION_ITEMS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: {
            type: 'STRING',
            description:
              'Короткое понятное название блюда или напитка на русском языке (например: «Макароны отварные (тарелка)», «Котлеты говяжьи домашние (4 шт)», «Батончик Snickers», «Кофе с молоком»).',
          },
          grams: {
            type: 'NUMBER',
            description: 'Оценочный или указанный вес/объём в граммах или миллилитрах (целое положительное число).',
          },
          calories: {
            type: 'NUMBER',
            description: 'Калорийность порции в ккал (целое число, > 0 для любой еды и калорийных напитков).',
          },
          protein: {
            type: 'NUMBER',
            description: 'Белки в граммах (целое число).',
          },
          fat: {
            type: 'NUMBER',
            description: 'Жиры в граммах (целое число).',
          },
          carbs: {
            type: 'NUMBER',
            description: 'Углеводы в граммах (целое число).',
          },
          isEstimated: {
            type: 'BOOLEAN',
            description: 'true, если вес оценен примерно по бытовым порциям без весов; false, если вес указан точно.',
          },
          coachNote: {
            type: 'STRING',
            description: 'Короткий практический комментарий нутрициолога по позиции (1 предложение на русском).',
          },
        },
        required: ['name', 'grams', 'calories', 'protein', 'fat', 'carbs', 'isEstimated', 'coachNote'],
      },
    },
    dayNote: {
      type: 'STRING',
      description: 'Краткий общий комментарий нутрициолога по всему приёму пищи (1–2 предложения на русском).',
    },
  },
  required: ['items', 'dayNote'],
};

function isAllowedOrigin(origin: string): boolean {
  if (origin === 'https://iyoshik.github.io') {
    return true;
  }
  try {
    const parsed = new URL(origin);
    const isHttp = parsed.protocol === 'http:' || parsed.protocol === 'https:';
    const isLocalHost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    return isHttp && isLocalHost;
  } catch {
    return false;
  }
}

function buildCorsHeaders(origin: string | null): Record<string, string> {
  const allowOrigin = origin && isAllowedOrigin(origin) ? origin : 'https://iyoshik.github.io';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  corsHeaders: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function normalizeModelId(raw: string): string {
  return raw.trim().replace(/^models\//i, '').trim();
}

function getExplicitConfiguredModels(): string[] {
  const candidates: string[] = [];
  const singleModel = normalizeModelId(Deno.env.get('GEMINI_MODEL') ?? '');
  if (singleModel) {
    candidates.push(singleModel);
  }
  const rawList = (Deno.env.get('GEMINI_MODELS') ?? Deno.env.get('AI_MODELS') ?? '').trim();
  if (rawList) {
    for (const item of rawList.split(',')) {
      const m = normalizeModelId(item);
      if (m) candidates.push(m);
    }
  }
  return Array.from(new Set(candidates));
}

function extractGeminiErrorDetail(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as { error?: { message?: unknown; status?: unknown } };
    const msg = typeof parsed?.error?.message === 'string' ? parsed.error.message.trim() : '';
    const st = typeof parsed?.error?.status === 'string' ? parsed.error.status.trim() : '';
    if (msg) {
      return (st ? `${st}: ${msg}` : msg).slice(0, 220);
    }
  } catch {
    // plain text body
  }
  return trimmed.replace(/\s+/g, ' ').slice(0, 180);
}

function scoreDiscoveredModel(modelId: string): number {
  const lower = modelId.toLowerCase();
  let score = 0;

  // Prefer Flash models (fast, multimodal, free-tier friendly)
  if (lower.includes('flash')) score += 100;
  else if (lower.includes('pro')) score += 40;

  // Prefer higher generation numbers (e.g., 3.x > 2.5 > 2.0 > 1.5)
  const verMatch = lower.match(/gemini-(\d+(?:\.\d+)?)/);
  if (verMatch) {
    const ver = Number(verMatch[1]);
    if (Number.isFinite(ver)) score += Math.round(ver * 15);
  }

  // Slight preference for stable over preview/exp, and standard flash over lite
  if (lower.includes('latest')) score += 8;
  if (lower.includes('lite')) score -= 4;
  if (lower.includes('preview') || lower.includes('exp')) score -= 6;
  if (lower.includes('thinking')) score -= 12;

  return score;
}

interface ModelDiscoveryResult {
  models: string[];
  allGenerateContentModels: string[];
  authError?: GeminiCallFailure;
  errorDetail?: string;
}

async function discoverGeminiModels(
  apiKey: string,
  forceRefresh = false
): Promise<ModelDiscoveryResult> {
  if (
    !forceRefresh &&
    cachedDiscoveredModels &&
    Date.now() - cachedDiscoveredModels.fetchedAt < MODEL_DISCOVERY_CACHE_TTL_MS &&
    cachedDiscoveredModels.models.length > 0
  ) {
    return {
      models: [...cachedDiscoveredModels.models],
      allGenerateContentModels: [...cachedDiscoveredModels.allGenerateContentModels],
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), MODEL_DISCOVERY_TIMEOUT_MS);

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=100`,
      {
        method: 'GET',
        signal: controller.signal,
      }
    );

    const rawText = await response.text();
    if (!response.ok) {
      const lower = rawText.toLowerCase();
      const detail = extractGeminiErrorDetail(rawText);
      if (
        response.status === 401 ||
        response.status === 403 ||
        lower.includes('api key not valid') ||
        lower.includes('api_key_invalid')
      ) {
        return {
          models: [],
          allGenerateContentModels: [],
          authError: {
            ok: false,
            status: 401,
            code: 'AUTH_INVALID',
            error: `Секрет GEMINI_API_KEY в Supabase отклонён Gemini API (${response.status})${
              detail ? `: ${detail}` : '.'
            }`,
            retryable: false,
            upstreamDetail: detail || undefined,
          },
        };
      }
      return {
        models: [],
        allGenerateContentModels: [],
        errorDetail: `ListModels HTTP ${response.status}${detail ? `: ${detail}` : ''}`,
      };
    }

    const parsed = JSON.parse(rawText) as {
      models?: Array<{
        name?: unknown;
        supportedGenerationMethods?: unknown;
      }>;
    };
    const rawModels = Array.isArray(parsed.models) ? parsed.models : [];
    const allGenerateContent: string[] = [];
    const preferred: string[] = [];

    for (const entry of rawModels) {
      if (!entry || typeof entry !== 'object') continue;
      const rawName = typeof entry.name === 'string' ? entry.name : '';
      const id = normalizeModelId(rawName);
      if (!id) continue;

      const methods = Array.isArray(entry.supportedGenerationMethods)
        ? entry.supportedGenerationMethods.map((m) => String(m))
        : [];
      if (!methods.includes('generateContent')) continue;

      allGenerateContent.push(id);
      if (!EXCLUDED_MODEL_RE.test(id)) {
        preferred.push(id);
      }
    }

    const uniqueAll = Array.from(new Set(allGenerateContent));
    const pool = preferred.length > 0 ? preferred : uniqueAll;
    const ranked = Array.from(new Set(pool))
      .sort((a, b) => scoreDiscoveredModel(b) - scoreDiscoveredModel(a))
      .slice(0, 8);

    if (ranked.length > 0) {
      cachedDiscoveredModels = {
        models: ranked,
        allGenerateContentModels: uniqueAll,
        fetchedAt: Date.now(),
      };
    }
    return { models: ranked, allGenerateContentModels: uniqueAll };
  } catch (err) {
    return {
      models: [],
      allGenerateContentModels: [],
      errorDetail: err instanceof Error ? err.message : 'ListModels request failed',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

function validateImageInput(
  rawBase64: unknown,
  rawMimeType: unknown
): { imageBase64: string; mimeType: string } | null {
  if (typeof rawBase64 !== 'string' || !rawBase64.trim()) return null;

  let cleaned = rawBase64.trim();
  let detectedMime = typeof rawMimeType === 'string' ? rawMimeType.trim().toLowerCase() : '';

  const dataUrlMatch = cleaned.match(/^data:([^;]+);base64,(.+)$/i);
  if (dataUrlMatch) {
    if (!detectedMime) {
      detectedMime = dataUrlMatch[1].trim().toLowerCase();
    }
    cleaned = dataUrlMatch[2].trim();
  }

  cleaned = cleaned.replace(/\s+/g, '');
  if (cleaned.length < 32 || cleaned.length > MAX_IMAGE_BASE64_CHARS) {
    return null;
  }

  if (!detectedMime) {
    detectedMime = 'image/jpeg';
  }
  if (detectedMime === 'image/jpg') {
    detectedMime = 'image/jpeg';
  }
  if (!ALLOWED_IMAGE_MIME_TYPES.has(detectedMime)) {
    return null;
  }

  return { imageBase64: cleaned, mimeType: detectedMime };
}

function parseJsonFromAiText(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('EMPTY_JSON_TEXT');
  }

  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const parsed = JSON.parse(unfenced);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fallback to extracting the outermost JSON object
  }

  const firstBrace = unfenced.indexOf('{');
  const lastBrace = unfenced.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const slice = unfenced.slice(firstBrace, lastBrace + 1);
    const parsed = JSON.parse(slice);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, unknown>;
    }
  }

  throw new Error('INVALID_JSON_PAYLOAD');
}

function sanitizeNutritionItems(rawItems: unknown[], defaultEstimated = true): NutritionItem[] {
  const result: NutritionItem[] = [];

  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    if (name.length < 2) continue;

    const rawGrams = Number(rec.grams);
    const grams =
      Number.isFinite(rawGrams) && rawGrams >= 10
        ? Math.min(3000, Math.round(rawGrams))
        : 100;

    const protein = Math.max(0, Math.min(400, Math.round(Number(rec.protein) || 0)));
    const fat = Math.max(0, Math.min(400, Math.round(Number(rec.fat) || 0)));
    const carbs = Math.max(0, Math.min(600, Math.round(Number(rec.carbs) || 0)));
    let calories = Math.max(0, Math.min(5000, Math.round(Number(rec.calories) || 0)));

    if (calories === 0 && (protein > 0 || fat > 0 || carbs > 0)) {
      calories = Math.min(5000, Math.round(protein * 4 + carbs * 4 + fat * 9));
    }

    const isZeroCalDrink = ZERO_CAL_DRINK_RE.test(name);
    if (calories <= 0 && !isZeroCalDrink) {
      continue;
    }

    result.push({
      name: name.slice(0, 140),
      grams,
      calories,
      protein,
      fat,
      carbs,
      isEstimated: typeof rec.isEstimated === 'boolean' ? rec.isEstimated : defaultEstimated,
      coachNote:
        typeof rec.coachNote === 'string' && rec.coachNote.trim().length > 0
          ? rec.coachNote.trim().slice(0, 260)
          : 'Порция оценена по бытовым меркам без весов.',
    });
  }

  return result;
}

function buildTextPrompt(text: string): string {
  return [
    'Ты — спортивный нутрициолог в RPG OS для Владимира (мужчина, 35 лет, 183 см, ~75 кг, цель — набор сухой мышечной массы, дневная цель ~2850 ккал и 143 г белка).',
    'Разбери текстовое описание съеденной еды и напитков БЕЗ фото и БЕЗ кухонных весов.',
    'Правила:',
    '1. Если перечислено несколько блюд или напитков — верни КАЖДУЮ позицию отдельным элементом в массиве items.',
    '2. Если вес не указан — оценивай по реалистичным бытовым порциям (тарелка варёных макарон ~250г, домашняя котлета ~85г × шт, батончик Snickers ~50г, американо с молоком ~250мл / ~45 ккал) и ставь isEstimated: true.',
    '3. Если указаны точные граммы — опирайся на них и ставь isEstimated: false.',
    '4. Никогда не ставь 0 ккал для еды или напитков с молоком/сахаром. 0 ккал допустимо только для воды, минералки или несладкого чая/чёрного кофе.',
    '5. Верни строго JSON по схеме: { "items": [{ "name", "grams", "calories", "protein", "fat", "carbs", "isEstimated", "coachNote" }], "dayNote": "..." }.',
    '',
    `Сообщение пользователя: «${text}»`,
  ].join('\n');
}

function buildPhotoPrompt(caption: string): string {
  return [
    'Ты — спортивный нутрициолог в RPG OS для Владимира (мужчина, 35 лет, 183 см, ~75 кг, цель — набор сухой мышечной массы, дневная цель ~2850 ккал и 143 г белка).',
    'Проанализируй фото еды (и подпись пользователя, если она указана).',
    caption
      ? `Подпись пользователя к фото (обязательно учти количество, состав и уточнения): «${caption}».`
      : 'Подписи нет — оцени по фотографии.',
    'Если вес не указан точно (нет весов) — оцени по реалистичным бытовым порциям и поставь isEstimated: true.',
    'Если на фото или в подписи несколько разных блюд/напитков — верни их отдельными позициями в массиве items или одним полным блюдом, если это единая тарелка. Никогда не ставь 0 ккал для реальной еды.',
    'Верни строго JSON по схеме: { "items": [{ "name", "grams", "calories", "protein", "fat", "carbs", "isEstimated", "coachNote" }], "dayNote": "..." }.',
  ].join('\n');
}

interface GeminiCallOutcome {
  ok: true;
  text: string;
  modelUsed: string;
}

interface GeminiCallFailure {
  ok: false;
  status: number;
  code: string;
  error: string;
  retryable: boolean;
  triedModels?: string[];
  availableModels?: string[];
  upstreamDetail?: string;
}

async function callGeminiCascade(params: {
  apiKey: string;
  prompt: string;
  image?: { imageBase64: string; mimeType: string };
}): Promise<GeminiCallOutcome | GeminiCallFailure> {
  const explicitModels = getExplicitConfiguredModels();
  let availableModels: string[] = [];
  let discoveryErrorDetail: string | undefined;
  let didLiveDiscovery = false;

  const queue: string[] = [];
  const seen = new Set<string>();
  const enqueue = (list: readonly string[]) => {
    for (const raw of list) {
      const m = normalizeModelId(raw);
      if (m && !seen.has(m)) {
        seen.add(m);
        queue.push(m);
      }
    }
  };

  if (explicitModels.length > 0) {
    enqueue(explicitModels);
  } else {
    didLiveDiscovery = true;
    const discovery = await discoverGeminiModels(params.apiKey, false);
    if (discovery.authError) {
      return discovery.authError;
    }
    availableModels = discovery.allGenerateContentModels;
    discoveryErrorDetail = discovery.errorDetail;
    enqueue(discovery.models);
  }

  if (queue.length === 0) {
    return {
      ok: false,
      status: 502,
      code: 'NO_AVAILABLE_MODELS',
      error: discoveryErrorDetail
        ? `Не удалось получить список доступных моделей Gemini (${discoveryErrorDetail}). Проверьте GEMINI_API_KEY или выберите пресет.`
        : 'Gemini API не вернул ни одной модели с поддержкой generateContent для текущего GEMINI_API_KEY. Проверьте ключ/проект или выберите пресет.',
      retryable: false,
      availableModels,
      upstreamDetail: discoveryErrorDetail,
    };
  }

  let lastFailure: GeminiCallFailure = {
    ok: false,
    status: 503,
    code: 'OVERLOADED_503',
    error: 'Сервер ИИ сейчас временно недоступен. Повторите через 15–30 секунд или выберите пресет.',
    retryable: true,
  };

  const parts: Array<Record<string, unknown>> = [{ text: params.prompt }];
  if (params.image) {
    parts.push({
      inlineData: {
        mimeType: params.image.mimeType,
        data: params.image.imageBase64,
      },
    });
  }

  const triedModels: string[] = [];

  for (let idx = 0; idx < queue.length; idx += 1) {
    const model = queue[idx];
    triedModels.push(model);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), PER_MODEL_TIMEOUT_MS);

    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(params.apiKey)}`;

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
            responseSchema: NUTRITION_ITEMS_SCHEMA,
          },
        }),
        signal: controller.signal,
      });

      const rawText = await response.text();
      if (!response.ok) {
        const lower = rawText.toLowerCase();
        const detail = extractGeminiErrorDetail(rawText);

        if (
          response.status === 401 ||
          response.status === 403 ||
          lower.includes('api key not valid') ||
          lower.includes('api_key_invalid')
        ) {
          return {
            ok: false,
            status: 401,
            code: 'AUTH_INVALID',
            error: `Секрет GEMINI_API_KEY в Supabase отклонён Gemini API (${response.status})${
              detail ? `: ${detail}` : '.'
            }`,
            retryable: false,
            triedModels,
            availableModels,
            upstreamDetail: detail || undefined,
          };
        }

        if (response.status === 429 || lower.includes('resource_exhausted') || lower.includes('quota')) {
          lastFailure = {
            ok: false,
            status: 429,
            code: 'RATE_LIMIT_429',
            error:
              'Достигнут временный лимит бесплатного Gemini API (429). Подождите 20–40 секунд или выберите пресет ниже.',
            retryable: true,
            triedModels,
            availableModels,
            upstreamDetail: detail || undefined,
          };
          continue;
        }

        if (response.status === 503 || response.status >= 500) {
          lastFailure = {
            ok: false,
            status: 503,
            code: 'OVERLOADED_503',
            error:
              'Модели Gemini сейчас перегружены (503). Повторите через 15–30 секунд или выберите пресет ниже.',
            retryable: true,
            triedModels,
            availableModels,
            upstreamDetail: detail || undefined,
          };
          continue;
        }

        if (response.status === 404) {
          if (!didLiveDiscovery) {
            didLiveDiscovery = true;
            const fresh = await discoverGeminiModels(params.apiKey, true);
            if (fresh.authError) return fresh.authError;
            availableModels = fresh.allGenerateContentModels;
            discoveryErrorDetail = fresh.errorDetail ?? discoveryErrorDetail;
            enqueue(fresh.models);
          }
          const availableText =
            availableModels.length > 0
              ? ` Доступные модели (generateContent): ${availableModels.slice(0, 12).join(', ')}.`
              : discoveryErrorDetail
                ? ` Ошибка ListModels: ${discoveryErrorDetail}.`
                : ' Список доступных моделей пуст.';
          lastFailure = {
            ok: false,
            status: 502,
            code: 'MODEL_UNAVAILABLE',
            error: `Модели [${triedModels.join(', ')}] вернули 404.${availableText}${
              detail ? ` Ответ API: ${detail}` : ''
            }`,
            retryable: true,
            triedModels,
            availableModels,
            upstreamDetail: detail || discoveryErrorDetail || undefined,
          };
          continue;
        }

        const availableText =
          availableModels.length > 0
            ? ` Доступные модели: ${availableModels.slice(0, 12).join(', ')}.`
            : '';
        lastFailure = {
          ok: false,
          status: 502,
          code: 'PROVIDER_ERROR',
          error: `Ошибка Gemini API (HTTP ${response.status}, модель ${model})${
            detail ? `: ${detail}.` : '.'
          }${availableText}`,
          retryable: false,
          triedModels,
          availableModels,
          upstreamDetail: detail || undefined,
        };
        continue;
      }

      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        lastFailure = {
          ok: false,
          status: 502,
          code: 'INVALID_JSON',
          error: 'Некорректный JSON-ответ от Gemini API. Повторите запрос.',
          retryable: true,
        };
        continue;
      }

      const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
      const firstCandidate = candidates[0] as
        | { content?: { parts?: Array<{ text?: unknown }> } }
        | undefined;
      const contentParts = Array.isArray(firstCandidate?.content?.parts)
        ? firstCandidate.content.parts
        : [];
      const textOut = contentParts
        .map((p) => (typeof p?.text === 'string' ? p.text : ''))
        .join('')
        .trim();

      if (!textOut) {
        lastFailure = {
          ok: false,
          status: 502,
          code: 'EMPTY_RESPONSE',
          error: 'ИИ вернул пустой ответ. Повторите запрос или уточните описание.',
          retryable: true,
        };
        continue;
      }

      return {
        ok: true,
        text: textOut,
        modelUsed: model,
      };
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      lastFailure = isAbort
        ? {
            ok: false,
            status: 504,
            code: 'TIMEOUT',
            error: 'Превышено время ожидания ответа от Gemini API. Повторите запрос или выберите пресет.',
            retryable: true,
          }
        : {
            ok: false,
            status: 502,
            code: 'NETWORK_ERROR',
            error: 'Сетевой сбой при обращении к Gemini API. Повторите запрос или выберите пресет.',
            retryable: true,
          };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  return lastFailure;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const origin = req.headers.get('origin');
  const corsHeaders = buildCorsHeaders(origin);

  if (origin && !isAllowedOrigin(origin)) {
    return jsonResponse(
      { error: 'Доступ с этого источника запрещён политикой CORS.', code: 'CORS_FORBIDDEN' },
      403,
      corsHeaders
    );
  }

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse(
      { error: 'Поддерживается только POST-запрос.', code: 'METHOD_NOT_ALLOWED' },
      405,
      corsHeaders
    );
  }

  const apiKey = (Deno.env.get('GEMINI_API_KEY') ?? '').trim();
  if (!apiKey) {
    return jsonResponse(
      {
        error:
          'На сервере Supabase не настроен секрет GEMINI_API_KEY. Добавьте GEMINI_API_KEY в Edge Function Secrets или выберите пресет ниже.',
        code: 'MISSING_GEMINI_API_KEY',
        retryable: false,
      },
      503,
      corsHeaders
    );
  }

  let body: ParseFoodRequest;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('EMPTY_BODY');
    }
    body = parsed as ParseFoodRequest;
  } catch {
    return jsonResponse(
      { error: 'Некорректное JSON-тело запроса.', code: 'BAD_REQUEST', retryable: false },
      400,
      corsHeaders
    );
  }

  const hasImage = typeof body.imageBase64 === 'string' && body.imageBase64.trim().length > 0;
  const resolvedMode: 'text' | 'photo' = body.mode === 'photo' || hasImage ? 'photo' : 'text';

  let prompt = '';
  let imagePayload: { imageBase64: string; mimeType: string } | undefined;

  if (resolvedMode === 'photo') {
    const validatedImage = validateImageInput(body.imageBase64, body.mimeType);
    if (!validatedImage) {
      return jsonResponse(
        {
          error:
            'Некорректное изображение еды (поддерживаются JPG, PNG, WEBP, HEIC до 10 МБ). Повторите выбор фото или опишите еду текстом.',
          code: 'INVALID_IMAGE',
          retryable: false,
        },
        400,
        corsHeaders
      );
    }
    imagePayload = validatedImage;
    const rawCaption =
      typeof body.caption === 'string'
        ? body.caption
        : typeof body.text === 'string'
          ? body.text
          : '';
    const caption = rawCaption.trim().slice(0, MAX_CAPTION_CHARS);
    prompt = buildPhotoPrompt(caption);
  } else {
    const rawText = typeof body.text === 'string' ? body.text.trim() : '';
    if (rawText.length < 2) {
      return jsonResponse(
        {
          error:
            'Опишите, что вы съели или выпили (например: тарелка макарон, 4 котлеты и кофе с молоком).',
          code: 'EMPTY_TEXT',
          retryable: false,
        },
        400,
        corsHeaders
      );
    }
    if (rawText.length > MAX_TEXT_CHARS) {
      return jsonResponse(
        {
          error: `Описание слишком длинное (максимум ${MAX_TEXT_CHARS} символов). Сократите текст и повторите.`,
          code: 'TEXT_TOO_LONG',
          retryable: false,
        },
        400,
        corsHeaders
      );
    }
    prompt = buildTextPrompt(rawText);
  }

  const aiResult = await callGeminiCascade({
    apiKey,
    prompt,
    image: imagePayload,
  });

  if (!aiResult.ok) {
    return jsonResponse(
      {
        error: aiResult.error,
        code: aiResult.code,
        retryable: aiResult.retryable,
        ...(aiResult.triedModels ? { triedModels: aiResult.triedModels } : {}),
        ...(aiResult.availableModels ? { availableModels: aiResult.availableModels } : {}),
        ...(aiResult.upstreamDetail ? { upstreamDetail: aiResult.upstreamDetail } : {}),
      },
      aiResult.status,
      corsHeaders
    );
  }

  let parsedAi: Record<string, unknown>;
  try {
    parsedAi = parseJsonFromAiText(aiResult.text);
  } catch {
    return jsonResponse(
      {
        error:
          'Не удалось разобрать структуру ответа ИИ (запись с 0 ккал не создана). Повторите запрос или выберите пресет.',
        code: 'INVALID_AI_JSON',
        retryable: true,
      },
      422,
      corsHeaders
    );
  }

  const rawList = Array.isArray(parsedAi.items)
    ? parsedAi.items
    : typeof parsedAi.name === 'string'
      ? [parsedAi]
      : [];

  const items = sanitizeNutritionItems(rawList, true);
  if (items.length === 0) {
    return jsonResponse(
      {
        error:
          resolvedMode === 'photo'
            ? 'Не удалось определить блюдо и его калорийность по фото (запись с 0 ккал не создана). Добавьте текстовую подпись или выберите пресет.'
            : 'Не удалось выделить конкретные продукты и КБЖУ из текста (запись с 0 ккал не создана). Уточните названия блюд или выберите пресет.',
        code: 'EMPTY_NUTRITION',
        retryable: false,
      },
      422,
      corsHeaders
    );
  }

  const dayNote =
    typeof parsedAi.dayNote === 'string' && parsedAi.dayNote.trim().length > 0
      ? parsedAi.dayNote.trim().slice(0, 320)
      : items[0].coachNote || 'Порции оценены примерно по бытовым меркам без весов.';

  return jsonResponse(
    {
      ...items[0],
      items,
      dayNote,
      modelUsed: aiResult.modelUsed,
      mode: resolvedMode,
    },
    200,
    corsHeaders
  );
});
