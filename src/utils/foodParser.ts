import type { FoodEntry } from '../types/rpg';
import { getSupabaseConfig } from './supabaseSync';

export const ZERO_CAL_DRINK_RE =
  /(вод[аыу]|минералк|чай без сахара|ч[её]рный чай|зел[её]ный чай|эспрессо|американо без молока|ч[её]рный кофе)/i;

export type ParseFoodPayload =
  | {
      mode: 'text';
      text: string;
    }
  | {
      mode: 'photo';
      imageBase64: string;
      mimeType: string;
      caption?: string;
    };

export interface ParseFoodResult {
  entries: Omit<FoodEntry, 'id' | 'timestamp'>[];
  dayNote?: string;
  modelUsed?: string;
}

export function getParseFoodFunctionUrl(): string {
  let overrideUrl = '';
  try {
    overrideUrl = String(import.meta.env?.VITE_PARSE_FOOD_URL ?? '').trim();
  } catch {
    // Non-Vite runtime (e.g., Node verification script)
  }
  if (!overrideUrl && typeof process !== 'undefined' && process.env) {
    overrideUrl = String(process.env.VITE_PARSE_FOOD_URL ?? '').trim();
  }
  if (overrideUrl) {
    return overrideUrl.replace(/\/+$/, '');
  }
  const { url } = getSupabaseConfig();
  return `${url}/functions/v1/parse-food`;
}

export function formatNutritionErrorMessage(
  status: number,
  rawMessage: string,
  code?: string
): string {
  const normalizedCode = (code ?? '').trim().toUpperCase();
  const trimmed = rawMessage.trim();

  if (normalizedCode === 'MISSING_GEMINI_API_KEY') {
    return 'В Supabase не задан секрет GEMINI_API_KEY для функции parse-food. Добавьте секрет в Supabase Secrets или выберите пресет ниже.';
  }

  if (status === 404 || normalizedCode === 'NOT_FOUND') {
    return 'Edge Function parse-food ещё не развёрнута в Supabase (404). Разверните supabase/functions/parse-food или выберите пресет ниже.';
  }

  if (
    trimmed &&
    !trimmed.startsWith('{') &&
    !trimmed.startsWith('[') &&
    !trimmed.startsWith('<') &&
    !/^failed to fetch$/i.test(trimmed) &&
    !/^load failed$/i.test(trimmed) &&
    !/^networkerror/i.test(trimmed)
  ) {
    return trimmed;
  }

  if (status === 503) {
    return 'Сервер ИИ сейчас перегружен или секрет не настроен (503). Повторите через 15–30 секунд или выберите пресет ниже.';
  }
  if (status === 429) {
    return 'Достигнут временный лимит бесплатного API (429). Подождите 20–40 секунд или выберите пресет ниже.';
  }
  if (status === 504 || status === 408) {
    return 'Превышено время ожидания ответа от ИИ. Проверьте интернет и повторите или выберите пресет ниже.';
  }
  if (status === 401 || status === 403) {
    return 'Запрос отклонён сервером (401/403). Проверьте настройку verify_jwt = false у функции parse-food и секрет GEMINI_API_KEY, либо выберите пресет ниже.';
  }
  if (
    status === 0 &&
    (/failed to fetch/i.test(trimmed) ||
      /load failed/i.test(trimmed) ||
      /networkerror/i.test(trimmed))
  ) {
    return 'Нет связи с Supabase Edge Function parse-food (сетевой сбой или CORS). Проверьте интернет, статус функции в Supabase или выберите пресет ниже.';
  }

  return 'Не удалось распознать питание (временный сбой ответа). Запись с 0 ккал не создана — повторите запрос или выберите пресет.';
}

export function extractValidNutritionEntries(
  data: Record<string, unknown>,
  targetDateKey: string
): Omit<FoodEntry, 'id' | 'timestamp'>[] {
  const rawList: unknown[] = Array.isArray(data.items)
    ? data.items
    : typeof data.name === 'string'
      ? [data]
      : [];

  const entries: Omit<FoodEntry, 'id' | 'timestamp'>[] = [];
  for (const raw of rawList) {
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

    if (calories <= 0 && !ZERO_CAL_DRINK_RE.test(name)) {
      continue;
    }

    entries.push({
      name,
      grams,
      calories,
      protein,
      fat,
      carbs,
      isEstimated: typeof rec.isEstimated === 'boolean' ? rec.isEstimated : true,
      coachNote:
        typeof rec.coachNote === 'string' && rec.coachNote.trim().length > 0
          ? rec.coachNote.trim()
          : undefined,
      photoDataUrl: undefined,
      isoDate: targetDateKey,
    });
  }
  return entries;
}

export async function requestParseFood(options: {
  payload: ParseFoodPayload;
  targetDateKey: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<ParseFoodResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error(
      'Нет подключения к интернету. Запись с 0 ккал не создана — проверьте сеть или выберите пресет ниже.'
    );
  }

  const endpoint = getParseFoodFunctionUrl();
  const { anonKey } = getSupabaseConfig();
  const fetcher = options.fetchImpl ?? fetch;

  const response = await fetcher(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
    },
    body: JSON.stringify(options.payload),
    signal: options.signal,
  });

  const rawText = await response.text();
  let parsedBody: Record<string, unknown> = {};
  if (rawText.trim()) {
    try {
      parsedBody = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsedBody = { error: rawText };
    }
  }

  if (!response.ok) {
    const code = typeof parsedBody.code === 'string' ? parsedBody.code : undefined;
    const msg =
      typeof parsedBody.error === 'string' && parsedBody.error.trim().length > 0
        ? parsedBody.error
        : typeof parsedBody.message === 'string' && parsedBody.message.trim().length > 0
          ? parsedBody.message
          : rawText;
    throw new Error(formatNutritionErrorMessage(response.status, msg, code));
  }

  const entries = extractValidNutritionEntries(parsedBody, options.targetDateKey);
  if (entries.length === 0) {
    throw new Error(
      options.payload.mode === 'photo'
        ? 'Не удалось определить состав и калорийность блюда (запись с 0 ккал не создана). Добавьте короткую подпись к фото или выберите пресет ниже.'
        : 'Не удалось выделить продукты и КБЖУ из текста (запись с 0 ккал не создана). Уточните названия блюд или выберите пресет ниже.'
    );
  }

  const dayNote =
    typeof parsedBody.dayNote === 'string' && parsedBody.dayNote.trim()
      ? parsedBody.dayNote.trim()
      : entries[0].coachNote;

  const modelUsed =
    typeof parsedBody.modelUsed === 'string' && parsedBody.modelUsed.trim()
      ? parsedBody.modelUsed.trim()
      : undefined;

  return { entries, dayNote, modelUsed };
}
