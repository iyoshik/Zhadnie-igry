import { GoogleGenAI, type Schema } from '@google/genai';

export type AiProviderKind = 'gemini' | 'openrouter' | 'deepseek' | 'openai_compatible';

export type AiErrorCode =
  | 'MISSING_API_KEY'
  | 'AUTH_INVALID'
  | 'OVERLOADED_503'
  | 'RATE_LIMIT_429'
  | 'TIMEOUT'
  | 'ABORTED'
  | 'NETWORK_ERROR'
  | 'EMPTY_RESPONSE'
  | 'INVALID_JSON'
  | 'PROVIDER_ERROR';

export class AiProviderError extends Error {
  public readonly status: number;
  public readonly code: AiErrorCode;
  public readonly retryable: boolean;

  constructor(message: string, options: { status: number; code: AiErrorCode; retryable?: boolean }) {
    super(message);
    this.name = 'AiProviderError';
    this.status = options.status;
    this.code = options.code;
    this.retryable = Boolean(options.retryable);
  }
}

/**
 * Free-tier default cascade of current Gemini models (no legacy 2.5 names).
 * Can be overridden at any time via env without touching UI code:
 *   AI_PROVIDER=gemini | openrouter | deepseek | openai_compatible
 *   AI_MODELS=model1,model2,...   (or AI_MODEL=single-model)
 *   AI_VISION_MODELS=model1,model2,...
 *   AI_API_KEY / GEMINI_API_KEY / OPENROUTER_API_KEY / DEEPSEEK_API_KEY
 *   AI_BASE_URL=https://...
 *   AI_TIMEOUT_MS=32000
 */
export const DEFAULT_FREE_GEMINI_CASCADE = [
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
] as const;

const LEGACY_BLOCKED_MODELS = new Set(['gemini-2.5-pro', 'gemini-2.5-flash']);

const DEFAULT_PROVIDER_MODELS: Record<Exclude<AiProviderKind, 'gemini'>, string[]> = {
  openrouter: ['google/gemini-3.8-flash', 'deepseek/deepseek-chat'],
  deepseek: ['deepseek-chat'],
  openai_compatible: ['gpt-4o-mini'],
};

const DEFAULT_PROVIDER_URLS: Record<Exclude<AiProviderKind, 'gemini'>, string> = {
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  deepseek: 'https://api.deepseek.com/v1/chat/completions',
  openai_compatible: 'https://api.openai.com/v1/chat/completions',
};

export interface AiRuntimeConfig {
  provider: AiProviderKind;
  apiKey: string;
  baseUrl?: string;
  textModels: string[];
  visionModels: string[];
  audioModels: string[];
  timeoutMs: number;
}

function parseModelListEnv(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((m) => m.trim())
    .filter((m) => m.length > 0 && !LEGACY_BLOCKED_MODELS.has(m.toLowerCase()));
}

export function resolveAiRuntimeConfig(): AiRuntimeConfig {
  const rawProvider = (process.env.AI_PROVIDER || 'gemini').trim().toLowerCase();
  const provider: AiProviderKind =
    rawProvider === 'openrouter' ||
    rawProvider === 'deepseek' ||
    rawProvider === 'openai_compatible'
      ? rawProvider
      : 'gemini';

  const apiKey = (() => {
    if (provider === 'gemini') {
      return (process.env.GEMINI_API_KEY || process.env.AI_API_KEY || '').trim();
    }
    if (provider === 'openrouter') {
      return (process.env.OPENROUTER_API_KEY || process.env.AI_API_KEY || '').trim();
    }
    if (provider === 'deepseek') {
      return (process.env.DEEPSEEK_API_KEY || process.env.AI_API_KEY || '').trim();
    }
    return (process.env.AI_API_KEY || process.env.OPENAI_API_KEY || '').trim();
  })();

  const envModels = parseModelListEnv(process.env.AI_MODELS || process.env.AI_MODEL);
  const envVisionModels = parseModelListEnv(process.env.AI_VISION_MODELS);
  const envAudioModels = parseModelListEnv(process.env.AI_AUDIO_MODELS);

  const defaultCascade =
    provider === 'gemini'
      ? [...DEFAULT_FREE_GEMINI_CASCADE]
      : [...DEFAULT_PROVIDER_MODELS[provider]];

  const textModels = envModels.length > 0 ? envModels : defaultCascade;
  const visionModels = envVisionModels.length > 0 ? envVisionModels : textModels;
  const audioModels = envAudioModels.length > 0 ? envAudioModels : textModels;

  const parsedTimeout = Number(process.env.AI_TIMEOUT_MS);
  const timeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout >= 8_000 && parsedTimeout <= 120_000
      ? Math.round(parsedTimeout)
      : 32_000;

  const baseUrl =
    provider === 'gemini'
      ? undefined
      : (process.env.AI_BASE_URL || DEFAULT_PROVIDER_URLS[provider]).trim();

  return {
    provider,
    apiKey,
    baseUrl,
    textModels,
    visionModels,
    audioModels,
    timeoutMs,
  };
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AiProviderError('Запрос отменён пользователем.', { status: 499, code: 'ABORTED' }));
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new AiProviderError('Запрос отменён пользователем.', { status: 499, code: 'ABORTED' }));
    };
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function computeBackoffMs(attemptIndex: number): number {
  const base = 1100 * Math.pow(2, attemptIndex);
  const jitter = Math.floor(Math.random() * 450);
  return Math.min(6000, base + jitter);
}

interface ClassifiedError {
  status: number;
  code: AiErrorCode;
  retrySameModel: boolean;
  tryNextModel: boolean;
  userMessage: string;
}

function extractRawStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const rec = err as { status?: unknown; code?: unknown; statusCode?: unknown };
  for (const candidate of [rec.status, rec.statusCode, rec.code]) {
    if (typeof candidate === 'number' && candidate >= 100 && candidate <= 599) {
      return candidate;
    }
  }
  return null;
}

function classifyProviderError(err: unknown): ClassifiedError {
  if (err instanceof AiProviderError) {
    return {
      status: err.status,
      code: err.code,
      retrySameModel: err.code === 'OVERLOADED_503' || err.code === 'RATE_LIMIT_429',
      tryNextModel:
        err.code === 'OVERLOADED_503' ||
        err.code === 'RATE_LIMIT_429' ||
        err.code === 'TIMEOUT' ||
        err.code === 'EMPTY_RESPONSE',
      userMessage: err.message,
    };
  }

  const rawStatus = extractRawStatus(err);
  const msg = (err instanceof Error ? err.message : String(err ?? '')).trim();
  const lower = msg.toLowerCase();

  if (lower.includes('aborted') || (err instanceof Error && err.name === 'AbortError')) {
    return {
      status: 499,
      code: 'ABORTED',
      retrySameModel: false,
      tryNextModel: false,
      userMessage: 'Запрос был отменён.',
    };
  }

  if (rawStatus === 401 || rawStatus === 403 || lower.includes('api key') || lower.includes('unauthorized') || lower.includes('permission denied')) {
    return {
      status: 401,
      code: 'AUTH_INVALID',
      retrySameModel: false,
      tryNextModel: false,
      userMessage:
        'Ключ API отклонён провайдером (401/403). Проверьте GEMINI_API_KEY / AI_API_KEY в настройках сервера.',
    };
  }

  if (
    rawStatus === 429 ||
    lower.includes('429') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('resource_exhausted') ||
    lower.includes('too many requests')
  ) {
    return {
      status: 429,
      code: 'RATE_LIMIT_429',
      retrySameModel: true,
      tryNextModel: true,
      userMessage:
        'Достигнут временный лимит бесплатного API (429). Каскад резервных моделей тоже занят — повторите через 20–40 секунд.',
    };
  }

  if (
    rawStatus === 503 ||
    rawStatus === 502 ||
    rawStatus === 500 ||
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('temporarily unavailable')
  ) {
    return {
      status: 503,
      code: 'OVERLOADED_503',
      retrySameModel: true,
      tryNextModel: true,
      userMessage:
        'Сервер ИИ сейчас перегружен (503). Мы попробовали несколько моделей из резервного каскада — повторите через 15–30 секунд.',
    };
  }

  if (
    rawStatus === 404 ||
    lower.includes('not found') ||
    lower.includes('is not found') ||
    lower.includes('unsupported model') ||
    lower.includes('does not exist')
  ) {
    return {
      status: 503,
      code: 'PROVIDER_ERROR',
      retrySameModel: false,
      tryNextModel: true,
      userMessage: 'Выбранная модель временно недоступна у провайдера — переключаемся на резервную.',
    };
  }

  if (
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('etimedout') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed') ||
    lower.includes('enotfound') ||
    lower.includes('network')
  ) {
    return {
      status: 504,
      code: lower.includes('timeout') ? 'TIMEOUT' : 'NETWORK_ERROR',
      retrySameModel: true,
      tryNextModel: true,
      userMessage:
        'Сбой сети или превышено время ожидания ответа от ИИ. Проверьте интернет и повторите запрос.',
    };
  }

  const looksLikeRawJson = msg.startsWith('{') || msg.startsWith('[');
  return {
    status: 502,
    code: 'PROVIDER_ERROR',
    retrySameModel: false,
    tryNextModel: true,
    userMessage:
      !msg || looksLikeRawJson
        ? 'Провайдер ИИ вернул некорректный ответ. Попробуйте повторить запрос через несколько секунд.'
        : msg,
  };
}

export interface AiCallOptions {
  kind: 'text' | 'vision' | 'audio';
  systemInstruction?: string;
  userPrompt: string;
  image?: {
    mimeType: string;
    data: string;
  };
  audio?: {
    mimeType: string;
    data: string;
  };
  jsonMode?: boolean;
  geminiResponseSchema?: Schema;
  signal?: AbortSignal;
  label?: string;
}

export interface AiCallResult {
  text: string;
  modelUsed: string;
  provider: AiProviderKind;
}

async function runWithTimeout<T>(
  work: (attemptSignal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  outerSignal?: AbortSignal
): Promise<T> {
  if (outerSignal?.aborted) {
    throw new AiProviderError('Запрос отменён пользователем.', { status: 499, code: 'ABORTED' });
  }

  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onOuterAbort = () => {
    controller.abort();
  };
  outerSignal?.addEventListener('abort', onOuterAbort, { once: true });

  const abortPromise = new Promise<never>((_, reject) => {
    controller.signal.addEventListener(
      'abort',
      () => {
        if (timedOut) {
          reject(
            new AiProviderError(
              'Превышено время ожидания ответа от ИИ. Попробуйте повторить запрос.',
              { status: 504, code: 'TIMEOUT', retryable: true }
            )
          );
        } else {
          reject(
            new AiProviderError('Запрос отменён пользователем.', { status: 499, code: 'ABORTED' })
          );
        }
      },
      { once: true }
    );
  });

  try {
    return await Promise.race([work(controller.signal), abortPromise]);
  } finally {
    clearTimeout(timer);
    outerSignal?.removeEventListener('abort', onOuterAbort);
  }
}

async function invokeGeminiModel(
  client: GoogleGenAI,
  model: string,
  options: AiCallOptions,
  timeoutMs: number
): Promise<string> {
  return runWithTimeout(
    async () => {
      const parts: Array<
        { inlineData: { mimeType: string; data: string } } | { text: string }
      > = [];
      if (options.image) {
        parts.push({
          inlineData: {
            mimeType: options.image.mimeType,
            data: options.image.data,
          },
        });
      }
      if (options.audio) {
        parts.push({
          inlineData: {
            mimeType: options.audio.mimeType,
            data: options.audio.data,
          },
        });
      }
      parts.push({ text: options.userPrompt });

      const hasInlineMedia = Boolean(options.image || options.audio);
      const response = await client.models.generateContent({
        model,
        contents: hasInlineMedia ? { parts } : options.userPrompt,
        config: {
          ...(options.systemInstruction ? { systemInstruction: options.systemInstruction } : {}),
          ...(options.jsonMode ? { responseMimeType: 'application/json' } : {}),
          ...(options.geminiResponseSchema ? { responseSchema: options.geminiResponseSchema } : {}),
        },
      });

      const text = (response.text ?? '').trim();
      if (!text) {
        throw new AiProviderError(
          'Модель вернула пустой ответ без текста. Пробуем резервную модель...',
          { status: 502, code: 'EMPTY_RESPONSE', retryable: true }
        );
      }
      return text;
    },
    timeoutMs,
    options.signal
  );
}

async function invokeOpenAiCompatibleModel(
  cfg: AiRuntimeConfig,
  model: string,
  options: AiCallOptions
): Promise<string> {
  const url = cfg.baseUrl!;
  return runWithTimeout(
    async (attemptSignal) => {
      const messages: Array<{ role: string; content: unknown }> = [];
      if (options.systemInstruction) {
        messages.push({ role: 'system', content: options.systemInstruction });
      }
      if (options.image) {
        messages.push({
          role: 'user',
          content: [
            { type: 'text', text: options.userPrompt },
            {
              type: 'image_url',
              image_url: {
                url: `data:${options.image.mimeType};base64,${options.image.data}`,
              },
            },
          ],
        });
      } else {
        messages.push({ role: 'user', content: options.userPrompt });
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      };
      if (cfg.provider === 'openrouter') {
        headers['HTTP-Referer'] = process.env.APP_URL || 'http://localhost:3000';
        headers['X-Title'] = 'Greedy Games RPG OS';
      }

      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages,
          ...(options.jsonMode ? { response_format: { type: 'json_object' } } : {}),
        }),
        signal: attemptSignal,
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        const err = new Error(errBody || `HTTP ${response.status}`) as Error & { status?: number };
        err.status = response.status;
        throw err;
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = (data?.choices?.[0]?.message?.content ?? '').trim();
      if (!text) {
        throw new AiProviderError('Провайдер вернул пустой ответ без текста.', {
          status: 502,
          code: 'EMPTY_RESPONSE',
          retryable: true,
        });
      }
      return text;
    },
    cfg.timeoutMs,
    options.signal
  );
}

/**
 * Unified AI invocation with model cascade, exponential backoff + jitter on 503/429,
 * per-attempt timeout, and AbortController cancellation support.
 */
export async function callAiWithCascade(options: AiCallOptions): Promise<AiCallResult> {
  const cfg = resolveAiRuntimeConfig();
  if (!cfg.apiKey) {
    const keyHint =
      cfg.provider === 'gemini'
        ? 'GEMINI_API_KEY'
        : cfg.provider === 'openrouter'
          ? 'OPENROUTER_API_KEY'
          : cfg.provider === 'deepseek'
            ? 'DEEPSEEK_API_KEY'
            : 'AI_API_KEY';
    throw new AiProviderError(
      `На сервере не задан ${keyHint}. Добавьте ключ в .env / Secrets и перезапустите сервер.`,
      { status: 500, code: 'MISSING_API_KEY', retryable: false }
    );
  }

  const models =
    options.kind === 'vision'
      ? cfg.visionModels
      : options.kind === 'audio'
        ? cfg.audioModels
        : cfg.textModels;

  if (options.audio && cfg.provider !== 'gemini') {
    throw new AiProviderError(
      'Распознавание голосовых (.ogg) требует AI_PROVIDER=gemini и ключа GEMINI_API_KEY.',
      { status: 400, code: 'PROVIDER_ERROR', retryable: false }
    );
  }
  const geminiClient =
    cfg.provider === 'gemini'
      ? new GoogleGenAI({
          apiKey: cfg.apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        })
      : null;

  let lastClassified: ClassifiedError | null = null;
  const tag = options.label || options.kind;

  for (let mIdx = 0; mIdx < models.length; mIdx += 1) {
    const model = models[mIdx];
    const maxAttemptsForModel = 2; // 1 initial try + 1 backoff retry before stepping to next cascade model

    for (let attempt = 0; attempt < maxAttemptsForModel; attempt += 1) {
      if (options.signal?.aborted) {
        throw new AiProviderError('Запрос отменён пользователем.', {
          status: 499,
          code: 'ABORTED',
          retryable: false,
        });
      }

      try {
        const text =
          cfg.provider === 'gemini' && geminiClient
            ? await invokeGeminiModel(geminiClient, model, options, cfg.timeoutMs)
            : await invokeOpenAiCompatibleModel(cfg, model, options);

        return {
          text,
          modelUsed: model,
          provider: cfg.provider,
        };
      } catch (err) {
        const classified = classifyProviderError(err);
        lastClassified = classified;

        if (classified.code === 'ABORTED' || classified.code === 'AUTH_INVALID') {
          throw new AiProviderError(classified.userMessage, {
            status: classified.status,
            code: classified.code,
            retryable: false,
          });
        }

        const hasMoreAttemptsOnModel = attempt + 1 < maxAttemptsForModel && classified.retrySameModel;
        const hasNextModel = mIdx + 1 < models.length && classified.tryNextModel;

        if (hasMoreAttemptsOnModel) {
          const delay = computeBackoffMs(attempt);
          console.warn(
            `[AI:${tag}] ${model} failed (${classified.code}), retry #${attempt + 1} in ${delay}ms...`
          );
          await sleepWithAbort(delay, options.signal);
          continue;
        }

        if (hasNextModel) {
          const delay = 350 + Math.floor(Math.random() * 250);
          console.warn(
            `[AI:${tag}] ${model} failed (${classified.code}), falling back to ${models[mIdx + 1]} in ${delay}ms...`
          );
          await sleepWithAbort(delay, options.signal);
          break;
        }

        throw new AiProviderError(classified.userMessage, {
          status: classified.status,
          code: classified.code,
          retryable: classified.retrySameModel || classified.tryNextModel,
        });
      }
    }
  }

  throw new AiProviderError(
    lastClassified?.userMessage ||
      'Не удалось получить ответ от ИИ после перебора резервных моделей. Попробуйте повторить через 15–30 секунд.',
    {
      status: lastClassified?.status ?? 503,
      code: lastClassified?.code ?? 'OVERLOADED_503',
      retryable: true,
    }
  );
}

/**
 * Extracts and parses JSON from an LLM text response (strips optional ```json ... ``` fences).
 */
export function parseJsonFromAiText<T>(rawText: string): T {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Try extracting the outermost JSON object if the model added brief surrounding text
    const startObj = cleaned.indexOf('{');
    const endObj = cleaned.lastIndexOf('}');
    if (startObj >= 0 && endObj > startObj) {
      try {
        return JSON.parse(cleaned.slice(startObj, endObj + 1)) as T;
      } catch {
        // fall through
      }
    }
    throw new AiProviderError(
      'ИИ вернул ответ в некорректном формате JSON (данные не сохранены). Повторите запрос.',
      { status: 502, code: 'INVALID_JSON', retryable: true }
    );
  }
}

export function formatAiHttpError(err: unknown): {
  status: number;
  error: string;
  code: AiErrorCode;
  retryable: boolean;
} {
  if (err instanceof AiProviderError) {
    return {
      status: err.status,
      error: err.message,
      code: err.code,
      retryable: err.retryable,
    };
  }
  const classified = classifyProviderError(err);
  return {
    status: classified.status,
    error: classified.userMessage,
    code: classified.code,
    retryable: classified.retrySameModel || classified.tryNextModel,
  };
}
