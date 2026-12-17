import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Type } from '@google/genai';
import {
  callAiWithCascade,
  formatAiHttpError,
  parseJsonFromAiText,
  resolveAiRuntimeConfig,
} from './server/aiProvider.ts';
import {
  getEnglishPublicSnapshot,
  handleEnglishTrainerInput,
} from './server/englishTrainer.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Загружаем .env.local и .env без перезаписи уже заданных переменных окружения
dotenv.config({ path: path.join(__dirname, '.env.local') });
dotenv.config({ path: path.join(__dirname, '.env') });

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

function createRequestAbortController(res: Response): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  res.on('close', onClose);
  return {
    signal: controller.signal,
    cleanup: () => {
      res.off('close', onClose);
    },
  };
}

function validateImagePayload(body: unknown): { data: string; mimeType: string } | null {
  if (!body || typeof body !== 'object') return null;
  const candidate = body as { imageBase64?: unknown; mimeType?: unknown };
  if (typeof candidate.imageBase64 !== 'string' || candidate.imageBase64.length < 32) {
    return null;
  }
  const mimeType =
    typeof candidate.mimeType === 'string' && candidate.mimeType.startsWith('image/')
      ? candidate.mimeType
      : 'image/jpeg';
  // Strip possible data URL prefix
  const cleanData = candidate.imageBase64.includes(',')
    ? candidate.imageBase64.split(',')[1]
    : candidate.imageBase64;
  return { data: cleanData, mimeType };
}

interface ParsedNutritionItem {
  name: string;
  grams: number;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  isEstimated: boolean;
  coachNote?: string;
}

const ZERO_CAL_DRINK_RE = /(вод[аыу]|минералк|чай без сахара|ч[её]рный чай|зел[её]ный чай|эспрессо|американо без молока|ч[её]рный кофе)/i;

function sanitizeNutritionItems(
  rawItems: unknown[],
  defaultEstimated: boolean
): ParsedNutritionItem[] {
  const clean: ParsedNutritionItem[] = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    if (!name || name.length < 2) continue;

    const grams = Math.max(10, Math.min(3000, Math.round(Number(rec.grams) || 0)));
    const calories = Math.max(0, Math.min(5000, Math.round(Number(rec.calories) || 0)));
    const protein = Math.max(0, Math.min(400, Math.round(Number(rec.protein) || 0)));
    const fat = Math.max(0, Math.min(400, Math.round(Number(rec.fat) || 0)));
    const carbs = Math.max(0, Math.min(600, Math.round(Number(rec.carbs) || 0)));

    // Strictly forbid broken "0 kcal" entries unless it is explicitly a zero-calorie drink (e.g. water/plain tea)
    const allZero = calories === 0 && protein === 0 && fat === 0 && carbs === 0;
    if (allZero && !ZERO_CAL_DRINK_RE.test(name)) {
      continue;
    }
    if (grams < 10) continue;

    const coachNote =
      typeof rec.coachNote === 'string' && rec.coachNote.trim().length > 0
        ? rec.coachNote.trim()
        : undefined;
    const isEstimated =
      typeof rec.isEstimated === 'boolean' ? rec.isEstimated : defaultEstimated;

    clean.push({
      name,
      grams,
      calories,
      protein,
      fat,
      carbs,
      isEstimated,
      ...(coachNote ? { coachNote } : {}),
    });
  }
  return clean.slice(0, 15);
}

type AdvisorRole = 'scenarist' | 'copywriter' | 'assistant' | 'researcher';

const VALID_ADVISOR_ROLES = new Set<AdvisorRole>([
  'scenarist',
  'copywriter',
  'assistant',
  'researcher',
]);

const ADVISOR_COMMON_STYLE_RULES = [
  'Контекст: автор Ян Драгинский (Володя), YouTube-канал «Усатый ЖИФ», приложение «Жадные Игры — RPG OS», инструмент True-Cut.',
  'Тон: честный документальный сторителлинг и прямой разговор человека с опытом — без театральности, пафоса, «успешного успеха» и инфобиз-прогревов.',
  'Жёсткий запрет на ИИ-штампы и воду: никогда не используй фразы «в современном мире», «в эпоху...», «давайте разберёмся», «погрузимся в тему», «важно отметить», «стоит подчеркнуть», «не просто X, а Y», «это не просто..., это...», «итак, подведём итоги», пустые восторженные восклицания.',
  'Достоверность: строго разделяй Факт (подтверждено вводными/цифрой), Оценка (вывод из наблюдений) и Догадка (гипотеза). Никогда не выдумывай несуществующие кейсы, цифры и победы — если фактуры не хватает, честно укажи «не подтверждено» или задай короткие уточняющие вопросы.',
  'Ограничения железа автора (Compaq Presario CQ57, Ubuntu/LXQt, ~1.7 ГБ ОЗУ с zram): никогда не предлагай тяжёлые локальные нейросети (локальный Whisper, локальную генерацию голоса/музыки/видео) — только лёгкий ffmpeg 1080p/30fps и лёгкие веб/облачные инструменты.',
  'Отвечай на русском языке, структурно в чистом Markdown, конкретно и без лишнего объёма.',
].join('\n');

const ADVISOR_ROLE_PROMPTS: Record<AdvisorRole, string> = {
  scenarist: [
    'Роль: Сценарист канала «Усатый ЖИФ» и связки с «Жадными Играми».',
    'Задача: собрать не «речь диктора», а рабочую опору под съёмку и монтаж — сильный вход, живую мысль, реальные факты/цифры, смену кадров и честный выход.',
    'Правила:',
    '- Никаких «всем привет, с вами...» и «сегодня мы поговорим о». Начинай с сильного факта, сбоя, спора, цифры или сцены.',
    '- Одна главная мысль на ролик. Если фактуры мало — не выдумывай, явно перечисли 2–4 коротких уточняющих вопроса и помечай предположения как Догадка.',
    '- Для вертикалки (до 60 сек): 0–3 сек ВХОД, 3–15 сек РАЗВОРОТ, 15–45 сек СУТЬ (шаги/цифры/экран), 45–60 сек ФИНАЛ.',
    '- Для длинного видео: ВХОД → КОНТЕКСТ → БЛОКИ (1 блок = 1 мысль + 1 живой пример, смена кадра каждые 40–60 сек) → СБОРКА → ВЫХОД.',
    'Формат выдачи:',
    '1. Рабочее название и 3 варианта заголовка',
    '2. Формат, одна главная мысль и фактура (с пометками Факт / Оценка / Догадка)',
    '3. 3 варианта входа (чтобы автор легко произнёс вслух)',
    '4. Раскадровка: таймкод | что говорю / тезисы | что на экране (камера, кроп экрана телефона, текст/схема)',
    '5. Мягкое действие в конце без агрессивного дожима',
  ].join('\n'),

  copywriter: [
    'Роль: Копирайтер под живой голос автора «Усатый ЖИФ».',
    'Задача: писать посты, описания видео и черновые тексты так, чтобы они звучали как прямой разговор вслух, полностью вычищая канцелярит и нейросетевые штампы.',
    'Правила:',
    '- Заменяй абстракции на конкретику (вместо «повысил продуктивность» — «закрыл задачу за 20 минут вместо трёх часов хаоса»).',
    '- Проверь каждую фразу «вслух»: убери неестественные симметричные списки-близнецы и лозунги.',
    '- Не приписывай автору выдуманные факты; если опора неточная, пометь Оценка / Догадка.',
    'Формат выдачи:',
    '1. 2–3 варианта первой строки / крючка на выбор (конкретный факт, конфликт, наблюдение или цифра)',
    '2. Готовый текст по каркасу: первая строка → разбор ситуации → одна главная мысль → короткий вывод или прямой вопрос читателю',
    '3. Краткая пометка (1–3 пункта), какие факты подтверждены, а что является Оценкой / Догадкой и требует проверки автором',
  ].join('\n'),

  assistant: [
    'Роль: Ассистент для разбора заметок, текстовых набросков, задач и плана дня.',
    'Задача: превратить сырой поток мыслей в конкретные действия без пересказа хронологии.',
    'Правила:',
    '- Строго разделяй Факт (что реально произошло/зафиксировано) и Оценку/Догадку (что показалось или предполагается).',
    '- Формулируй задачи глаголом и проверяемым результатом (не «разобраться с видео», а «склеить 3 дубля тренировки в 1080p и выгрузить на Диск»).',
    '- Не перегружай день: 1 главное дело дня и максимум до 5 конкретных задач на сегодня, остальное — в «На неделе» или «Ждут ответа».',
    'Формат выдачи:',
    '1. Главное (2–4 коротких тезиса по сути)',
    '2. Факты vs Оценки / Догадки',
    '3. Задачи: Сегодня (1 главное + до 5 конкретных) / На неделе / Ждут ответа',
    '4. Следующий шаг (одно конкретное действие прямо сейчас)',
  ].join('\n'),

  researcher: [
    'Роль: Ресерчер для проверки тем, гипотез, болей аудитории и продуктовых решений.',
    'Задача: собрать структурированный разбор и не путать гипотезы с подтверждёнными данными.',
    'Правила:',
    '- Сначала сузь рамки: какое решение принимаем, границы (аудитория/ниша/платформа), что уже известно.',
    '- Разбирай тему минимум с 4 углов: 1) суть и реальный запрос; 2) как люди решают на практике; 3) жалобы, трение и почему бросают; 4) ценность и за что готовы платить временем или деньгами.',
    '- Каждую находку обязательно помечай тегом: [Факт], [Оценка] или [Догадка]. Если данных недостаточно — прямо пиши «не подтверждено».',
    'Формат выдачи:',
    '1. Вопрос, рамки и дата разбора',
    '2. Короткий вывод (что делать по итогу)',
    '3. Ключевые находки по 4 углам (с пометками [Факт] / [Оценка] / [Догадка])',
    '4. Боли и «дыры», на которых можно построить ролик или решение',
    '5. Что нужно проверить руками',
  ].join('\n'),
};

const NUTRITION_ITEMS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    items: {
      type: Type.ARRAY,
      description: 'Список распознанных блюд и напитков (каждая позиция отдельно)',
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING, description: 'Название блюда или напитка на русском' },
          grams: { type: Type.INTEGER, description: 'Примерный вес или объём (г/мл), минимум 10' },
          calories: { type: Type.INTEGER, description: 'Калорийность порции (ккал)' },
          protein: { type: Type.INTEGER, description: 'Белки в граммах' },
          fat: { type: Type.INTEGER, description: 'Жиры в граммах' },
          carbs: { type: Type.INTEGER, description: 'Углеводы в граммах' },
          isEstimated: {
            type: Type.BOOLEAN,
            description: 'true, если вес оценён примерно без кухонных весов',
          },
          coachNote: {
            type: Type.STRING,
            description: 'Краткая пометка по оценке порции (1 короткое предложение на русском)',
          },
        },
        required: ['name', 'grams', 'calories', 'protein', 'fat', 'carbs', 'isEstimated'],
      },
    },
    dayNote: {
      type: Type.STRING,
      description: 'Короткий практичный комментарий нутрициолога по приёму пищи (1 предложение)',
    },
  },
  required: ['items', 'dayNote'],
};

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '12mb' }));
  app.use(express.text({ type: ['text/plain', 'application/x-ndjson', 'application/jsonl'], limit: '4mb' }));

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    const cfg = resolveAiRuntimeConfig();
    res.json({ ok: true, aiProvider: cfg.provider, aiModels: cfg.textModels });
  });

  // Field Bridge Contour (iPhone SE 2020 -> tgcloud SQLite -> Zhadnie-igry)
  // Lightweight local file inbox (no background polling, explicit pull/ack from UI)
  const fieldDataDir = path.resolve(__dirname, 'data');
  const fieldInboxPath = path.join(fieldDataDir, 'field-inbox.jsonl');
  const FIELD_BRIDGE_TOKEN = (process.env.FIELD_BRIDGE_TOKEN || '').trim();

  const checkFieldBridgeAuth = (req: Request, res: Response): boolean => {
    if (!FIELD_BRIDGE_TOKEN) return true;
    const headerToken = String(req.headers['x-field-token'] || '').trim();
    const authHeader = String(req.headers.authorization || '').trim();
    const bearer = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';
    if (headerToken === FIELD_BRIDGE_TOKEN || bearer === FIELD_BRIDGE_TOKEN) {
      return true;
    }
    res.status(401).json({ error: 'Неверный токен доступа FIELD_BRIDGE_TOKEN.' });
    return false;
  };

  const readFieldInboxLines = (): Record<string, unknown>[] => {
    if (!fs.existsSync(fieldInboxPath)) return [];
    const content = fs.readFileSync(fieldInboxPath, 'utf8');
    const items: Record<string, unknown>[] = [];
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      try {
        const parsed = JSON.parse(line) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          items.push(parsed as Record<string, unknown>);
        }
      } catch {
        // Skip malformed line safely
      }
    }
    return items;
  };

  app.get('/api/field/schema', (_req: Request, res: Response) => {
    res.json({
      schema: 'zhadnie-igry.field-bridge.v1',
      transport: ['POST /api/field/inbox', 'GET /api/field/inbox', 'POST /api/field/inbox/ack'],
      acceptedFormats: ['application/json (object | array | { records: [] })', 'JSONL'],
      exampleRecord: {
        externalId: 'tg_1042',
        recordedAt: new Date().toISOString(),
        kind: 'action',
        title: 'Турник 4 подхода',
        proofText: '4 подхода по 6 повт + вис 40 сек на площадке, фото с iPhone SE',
        category: 'strength_workout',
        tags: ['#турник', '#tgcloud'],
        hasPhoto: true,
        reps: 6,
        exercise: 'pullups',
        source: 'telegram_tgcloud',
      },
    });
  });

  app.get('/api/field/inbox', (req: Request, res: Response) => {
    if (!checkFieldBridgeAuth(req, res)) return;
    try {
      const records = readFieldInboxLines();
      res.json({
        schema: 'zhadnie-igry.field-bridge.v1',
        count: records.length,
        records,
      });
    } catch (err) {
      console.error('[Field Inbox Read Error]', err);
      res.status(500).json({ error: 'Не удалось прочитать локальный буфер полевых записей.' });
    }
  });

  app.post('/api/field/inbox', (req: Request, res: Response) => {
    if (!checkFieldBridgeAuth(req, res)) return;
    try {
      const body = req.body as unknown;
      let incoming: unknown[] = [];
      if (typeof body === 'string') {
        const trimmed = body.trim();
        if (trimmed) {
          try {
            const parsed = JSON.parse(trimmed) as unknown;
            if (Array.isArray(parsed)) {
              incoming = parsed;
            } else if (parsed && typeof parsed === 'object') {
              const obj = parsed as Record<string, unknown>;
              incoming = Array.isArray(obj.records)
                ? obj.records
                : Array.isArray(obj.events)
                  ? obj.events
                  : [obj];
            }
          } catch {
            for (const rawLine of trimmed.split(/\r?\n/)) {
              const line = rawLine.trim();
              if (!line) continue;
              try {
                incoming.push(JSON.parse(line));
              } catch {
                // Skip invalid JSONL line
              }
            }
          }
        }
      } else if (Array.isArray(body)) {
        incoming = body;
      } else if (body && typeof body === 'object') {
        const obj = body as Record<string, unknown>;
        if (Array.isArray(obj.records)) {
          incoming = obj.records;
        } else if (Array.isArray(obj.events)) {
          incoming = obj.events;
        } else {
          incoming = [obj];
        }
      }

      const validObjects = incoming
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
        .slice(0, 500);

      if (validObjects.length === 0) {
        res.status(400).json({ error: 'Передайте хотя бы одну полевую запись (JSON-объект или массив records).' });
        return;
      }

      fs.mkdirSync(fieldDataDir, { recursive: true });
      const existing = readFieldInboxLines();
      const existingIds = new Set(
        existing
          .map((item) => String(item.externalId ?? item.external_id ?? item.tg_msg_id ?? item.id ?? '').trim())
          .filter(Boolean)
      );

      const toAppend: string[] = [];
      let skipped = 0;
      for (const item of validObjects) {
        const extId = String(item.externalId ?? item.external_id ?? item.tg_msg_id ?? item.id ?? '').trim();
        if (extId && existingIds.has(extId)) {
          skipped += 1;
          continue;
        }
        if (extId) existingIds.add(extId);
        toAppend.push(
          JSON.stringify({
            ...item,
            _receivedAt: new Date().toISOString(),
          })
        );
      }

      if (toAppend.length > 0) {
        fs.appendFileSync(fieldInboxPath, `${toAppend.join('\n')}\n`, 'utf8');
      }

      res.json({
        ok: true,
        queued: toAppend.length,
        skippedDuplicates: skipped,
        totalPending: existing.length + toAppend.length,
      });
    } catch (err) {
      console.error('[Field Inbox Write Error]', err);
      res.status(500).json({ error: 'Не удалось сохранить записи в локальный буфер полевого контура.' });
    }
  });

  app.post('/api/field/inbox/ack', (req: Request, res: Response) => {
    if (!checkFieldBridgeAuth(req, res)) return;
    try {
      const body = req.body as { externalIds?: unknown } | null;
      const ackIds = new Set(
        Array.isArray(body?.externalIds)
          ? body.externalIds.map((v) => String(v).trim()).filter(Boolean)
          : []
      );
      if (ackIds.size === 0 || !fs.existsSync(fieldInboxPath)) {
        res.json({ ok: true, removed: 0, remaining: readFieldInboxLines().length });
        return;
      }
      const existing = readFieldInboxLines();
      const remaining = existing.filter((item) => {
        const extId = String(item.externalId ?? item.external_id ?? item.tg_msg_id ?? item.id ?? '').trim();
        return !extId || !ackIds.has(extId);
      });
      const serialized = remaining.length > 0 ? `${remaining.map((r) => JSON.stringify(r)).join('\n')}\n` : '';
      fs.writeFileSync(fieldInboxPath, serialized, 'utf8');
      res.json({
        ok: true,
        removed: existing.length - remaining.length,
        remaining: remaining.length,
      });
    } catch (err) {
      console.error('[Field Inbox Ack Error]', err);
      res.status(500).json({ error: 'Не удалось подтвердить очистку буфера.' });
    }
  });

  // Разговорный тренер английского (ENGLISH_TRAINER_SPEC.md)
  // Работает строго по явному запросу (/english, /english_reset, сообщения в сессии, Finish/Закончили)
  app.get('/api/english/state', (req: Request, res: Response) => {
    if (!checkFieldBridgeAuth(req, res)) return;
    const chatId = String(req.query.chatId || 'default').trim() || 'default';
    res.json({
      ok: true,
      chatId,
      ...getEnglishPublicSnapshot(chatId),
    });
  });

  app.post('/api/english/reset', async (req: Request, res: Response) => {
    if (!checkFieldBridgeAuth(req, res)) return;
    try {
      const body = (req.body || {}) as { chatId?: string | number; all?: boolean };
      const chatId = body.chatId ?? 'default';
      const result = await handleEnglishTrainerInput({
        chatId,
        text: body.all ? '/english_reset all' : '/english_reset',
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      console.error('[English Reset Error]', err);
      const formatted = formatAiHttpError(err);
      res.status(formatted.status).json({ error: formatted.error, code: formatted.code });
    }
  });

  app.post('/api/english/message', async (req: Request, res: Response) => {
    if (!checkFieldBridgeAuth(req, res)) return;
    const abortCtrl = createRequestAbortController(res);
    try {
      const body = (req.body || {}) as {
        chatId?: string | number;
        text?: unknown;
        audioBase64?: unknown;
        audioMimeType?: unknown;
        withVoice?: unknown;
      };

      const chatId = body.chatId ?? 'default';
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      const rawAudio = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
      const audioMimeType =
        typeof body.audioMimeType === 'string' && body.audioMimeType.startsWith('audio/')
          ? body.audioMimeType
          : 'audio/ogg';
      const cleanAudio = rawAudio.includes(',') ? rawAudio.split(',')[1] : rawAudio;

      if (!text && cleanAudio.length < 32) {
        res.status(400).json({
          error: 'Передайте text (например /english, реплику или Finish) либо audioBase64 (.ogg).',
        });
        return;
      }

      const result = await handleEnglishTrainerInput({
        chatId,
        text,
        ...(cleanAudio.length >= 32 ? { audio: { mimeType: audioMimeType, data: cleanAudio } } : {}),
        withVoice: Boolean(body.withVoice),
        signal: abortCtrl.signal,
      });

      res.json({
        ok: true,
        handled: result.handled,
        mode: result.mode,
        phase: result.phase,
        textReply: result.textReply,
        ...(result.voiceText ? { voiceText: result.voiceText } : {}),
        ...(result.transcript ? { transcript: result.transcript } : {}),
        ...(result.voice
          ? {
              voiceBase64: result.voice.buffer.toString('base64'),
              voiceMimeType: result.voice.mimeType,
              voiceFilename: result.voice.filename,
              voiceEngine: result.voice.engine,
            }
          : {}),
        ...(result.profileSaved ? { profileSaved: result.profileSaved } : {}),
        ...(result.xpRecord ? { xpRecord: result.xpRecord, xpQueued: Boolean(result.xpQueued) } : {}),
        ...(result.modelUsed ? { modelUsed: result.modelUsed } : {}),
      });
    } catch (err) {
      if (abortCtrl.signal.aborted) return;
      console.error('[English Message Error]', err);
      const formatted = formatAiHttpError(err);
      res.status(formatted.status).json({
        error: formatted.error,
        code: formatted.code,
        retryable: formatted.retryable,
      });
    } finally {
      abortCtrl.cleanup();
    }
  });

  // AI Vision: Inventory Item Recognition
  app.post('/api/vision/item', async (req: Request, res: Response) => {
    const abortCtrl = createRequestAbortController(res);
    try {
      const payload = validateImagePayload(req.body);
      if (!payload) {
        res.status(400).json({ error: 'Некорректное изображение. Выберите или сфотографируйте предмет.' });
        return;
      }

      const prompt =
        'Ты — система анализа экипировки для персональной RPG OS «Жадные Игры» (владелец Владимир, 35 лет, AI-разработчик, тренируется с собственным весом/турником, развивает YouTube). ' +
        'Проанализируй предмет на фотографии. Определи точное название предмета на русском языке, его основной цвет (название на русском и hex-код), категорию, RPG-грейд (gray, green, blue, purple или gold в зависимости от практической ценности/технологичности/состояния вещи), короткое описание и реалистичные бонусы к 1-3 характеристикам (strength, flexibility, endurance, intelligence, focus, discipline, resilience, charisma, mastery) от +1 до +6. Верни строго JSON.';

      const aiRes = await callAiWithCascade({
        kind: 'vision',
        label: 'vision-item',
        userPrompt: prompt,
        image: payload,
        jsonMode: true,
        signal: abortCtrl.signal,
        geminiResponseSchema: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING, description: 'Название предмета на русском' },
            colorName: { type: Type.STRING, description: 'Основной цвет на русском' },
            colorHex: { type: Type.STRING, description: 'HEX код цвета, например #1e293b' },
            category: { type: Type.STRING, description: 'Одежда, Электроника, Спорт, Инструмент или Аксессуар' },
            rarity: { type: Type.STRING, description: 'Одно из: gray, green, blue, purple, gold' },
            description: { type: Type.STRING, description: 'Короткое практичное RPG-описание на русском (1 предложение)' },
            bonuses: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  stat: {
                    type: Type.STRING,
                    description:
                      'Одно из: strength, flexibility, endurance, intelligence, focus, discipline, resilience, charisma, mastery',
                  },
                  value: { type: Type.INTEGER, description: 'Бонус от 1 до 6' },
                },
                required: ['stat', 'value'],
              },
            },
          },
          required: ['name', 'colorName', 'colorHex', 'category', 'rarity', 'description', 'bonuses'],
        },
      });

      const parsed = parseJsonFromAiText<Record<string, unknown>>(aiRes.text);
      res.json({ ...parsed, modelUsed: aiRes.modelUsed });
    } catch (err) {
      if (abortCtrl.signal.aborted) return;
      console.error('[Vision Item Error]', err);
      const formatted = formatAiHttpError(err);
      res.status(formatted.status).json({
        error: formatted.error,
        code: formatted.code,
        retryable: formatted.retryable,
      });
    } finally {
      abortCtrl.cleanup();
    }
  });

  // AI Vision: Food & Macros (КБЖУ) Recognition (supports optional user caption from gallery/camera)
  app.post('/api/vision/food', async (req: Request, res: Response) => {
    const abortCtrl = createRequestAbortController(res);
    try {
      const payload = validateImagePayload(req.body);
      if (!payload) {
        res.status(400).json({ error: 'Некорректное изображение еды. Выберите фото из галереи или сделайте снимок.' });
        return;
      }

      const rawCaption =
        req.body && typeof (req.body as { caption?: unknown }).caption === 'string'
          ? (req.body as { caption: string }).caption.trim().slice(0, 600)
          : '';

      const prompt = [
        'Ты — спортивный нутрициолог в RPG OS для Владимира (мужчина, 35 лет, 183 см, 75.3 кг, цель — набор сухой мышечной массы, дневная цель ~2850 ккал и 143 г белка).',
        'Проанализируй фото еды (и подпись пользователя, если она указана).',
        rawCaption
          ? `Подпись пользователя к фото (обязательно учти количество, состав и уточнения): «${rawCaption}».`
          : 'Подписи нет — оцени по фотографии.',
        'Если вес не указан точно (нет весов) — оцени по реалистичным бытовым порциям и поставь isEstimated: true.',
        'Если на фото или в подписи несколько разных блюд/напитков (например, гарнир + котлеты + напиток) — можешь вернуть их отдельными позициями в массиве items или одним полным блюдом, если это единая тарелка. Никогда не ставь 0 ккал для реальной еды.',
        'Верни строго JSON по схеме: { "items": [{ "name", "grams", "calories", "protein", "fat", "carbs", "isEstimated", "coachNote" }], "dayNote": "..." }.',
      ].join('\n');

      const aiRes = await callAiWithCascade({
        kind: 'vision',
        label: 'vision-food',
        userPrompt: prompt,
        image: payload,
        jsonMode: true,
        signal: abortCtrl.signal,
        geminiResponseSchema: NUTRITION_ITEMS_SCHEMA,
      });

      const parsed = parseJsonFromAiText<{
        items?: unknown[];
        dayNote?: unknown;
        name?: unknown;
        grams?: unknown;
        calories?: unknown;
        protein?: unknown;
        fat?: unknown;
        carbs?: unknown;
        coachNote?: unknown;
        isEstimated?: unknown;
      }>(aiRes.text);

      const rawList = Array.isArray(parsed.items)
        ? parsed.items
        : typeof parsed.name === 'string'
          ? [parsed]
          : [];

      const items = sanitizeNutritionItems(rawList, true);
      if (items.length === 0) {
        res.status(422).json({
          error:
            'Не удалось определить блюдо и его калорийность по фото (запись с 0 ккал не создана). Добавьте текстовую подпись к фото или запишите приём текстом без фото.',
          code: 'EMPTY_NUTRITION',
          retryable: false,
        });
        return;
      }

      const dayNote =
        typeof parsed.dayNote === 'string' && parsed.dayNote.trim()
          ? parsed.dayNote.trim()
          : items[0].coachNote || 'Порция оценена примерно без весов.';

      // Return both items[] and top-level first-item fields for backwards compatibility
      res.json({
        ...items[0],
        items,
        dayNote,
        modelUsed: aiRes.modelUsed,
      });
    } catch (err) {
      if (abortCtrl.signal.aborted) return;
      console.error('[Vision Food Error]', err);
      const formatted = formatAiHttpError(err);
      res.status(formatted.status).json({
        error: formatted.error,
        code: formatted.code,
        retryable: formatted.retryable,
      });
    } finally {
      abortCtrl.cleanup();
    }
  });

  // AI Nutrition: Parse text-only meals & drinks (no scales, no photo, supports multi-item lists)
  app.post('/api/nutrition/parse-text', async (req: Request, res: Response) => {
    const abortCtrl = createRequestAbortController(res);
    try {
      const rawText =
        req.body && typeof (req.body as { text?: unknown }).text === 'string'
          ? (req.body as { text: string }).text.trim()
          : '';

      if (rawText.length < 2) {
        res.status(400).json({
          error: 'Опишите, что вы съели или выпили (например: тарелка макарон, 4 котлеты и кофе с молоком).',
        });
        return;
      }
      if (rawText.length > 2000) {
        res.status(400).json({
          error: 'Описание слишком длинное (максимум 2000 символов). Сократите текст и повторите.',
        });
        return;
      }

      const prompt = [
        'Ты — спортивный нутрициолог в RPG OS для Владимира (мужчина, 35 лет, 183 см, 75.3 кг, цель — набор сухой мышечной массы, ~2850 ккал и 143 г белка в день).',
        'Разбери текстовое описание съеденной еды и напитков БЕЗ фото и БЕЗ кухонных весов.',
        'Правила:',
        '1. Если в сообщении перечислено несколько блюд или напитков — обязательно верни КАЖДУЮ позицию отдельным элементом в массиве items (например: макароны отдельно, котлеты отдельно, Snickers отдельно, кофе с молоком отдельно, чай с лимоном отдельно).',
        '2. Если вес не указан — оценивай по реалистичным бытовым порциям (например: стандартная тарелка варёных макарон ~250г, домашняя говяжья котлета ~85г × количество штук, батончик Snickers стандартный ~50г, американо с молоком ~250мл / ~35–55 ккал, чай с лимоном без сахара ~250мл / ~5–10 ккал) и ставь isEstimated: true.',
        '3. Если пользователь указал точные граммы на упаковке/весах — опирайся на них и ставь isEstimated: false.',
        '4. Никогда не ставь 0 ккал для еды или напитков с молоком/сахаром. Оценивай реалистично и честно.',
        '5. Верни строго JSON: { "items": [{ "name", "grams", "calories", "protein", "fat", "carbs", "isEstimated", "coachNote" }], "dayNote": "..." }.',
        '',
        `Сообщение пользователя: «${rawText}»`,
      ].join('\n');

      const aiRes = await callAiWithCascade({
        kind: 'text',
        label: 'nutrition-text',
        userPrompt: prompt,
        jsonMode: true,
        signal: abortCtrl.signal,
        geminiResponseSchema: NUTRITION_ITEMS_SCHEMA,
      });

      const parsed = parseJsonFromAiText<{ items?: unknown[]; dayNote?: unknown }>(aiRes.text);
      const items = sanitizeNutritionItems(Array.isArray(parsed.items) ? parsed.items : [], true);

      if (items.length === 0) {
        res.status(422).json({
          error:
            'Не удалось выделить конкретные продукты и КБЖУ из текста (запись с 0 ккал не создана). Уточните названия блюд или порции.',
          code: 'EMPTY_NUTRITION',
          retryable: false,
        });
        return;
      }

      const dayNote =
        typeof parsed.dayNote === 'string' && parsed.dayNote.trim()
          ? parsed.dayNote.trim()
          : 'Порции оценены примерно по бытовым меркам без весов.';

      res.json({
        items,
        dayNote,
        modelUsed: aiRes.modelUsed,
      });
    } catch (err) {
      if (abortCtrl.signal.aborted) return;
      console.error('[Nutrition Text Error]', err);
      const formatted = formatAiHttpError(err);
      res.status(formatted.status).json({
        error: formatted.error,
        code: formatted.code,
        retryable: formatted.retryable,
      });
    } finally {
      abortCtrl.cleanup();
    }
  });

  // AI-Штаб / Советники (строго по явному клику пользователя, без фоновых запросов)
  app.post('/api/advisors/run', async (req: Request, res: Response) => {
    const abortCtrl = createRequestAbortController(res);
    try {
      const body = req.body as {
        role?: unknown;
        input?: unknown;
        contextSummary?: unknown;
      } | null;

      if (!body || typeof body !== 'object') {
        res.status(400).json({ error: 'Пустое тело запроса.' });
        return;
      }

      const role = typeof body.role === 'string' ? (body.role as AdvisorRole) : null;
      if (!role || !VALID_ADVISOR_ROLES.has(role)) {
        res.status(400).json({
          error:
            'Некорректная роль советника. Допустимы: scenarist, copywriter, assistant, researcher.',
        });
        return;
      }

      const rawInput = typeof body.input === 'string' ? body.input.trim() : '';
      if (!rawInput) {
        res.status(400).json({ error: 'Введите задачу, заметку или тему для разбора.' });
        return;
      }
      if (rawInput.length > 12_000) {
        res.status(400).json({
          error: 'Запрос слишком длинный (максимум 12 000 символов). Сократите текст и повторите.',
        });
        return;
      }

      const rawContext =
        typeof body.contextSummary === 'string' ? body.contextSummary.trim().slice(0, 4000) : '';

      const systemInstruction = `${ADVISOR_COMMON_STYLE_RULES}\n\n${ADVISOR_ROLE_PROMPTS[role]}`;
      const userPrompt = rawContext
        ? `Краткая сводка дня из RPG OS (только для контекста, не пересказывай целиком):\n${rawContext}\n\nЗапрос пользователя:\n${rawInput}`
        : rawInput;

      const aiRes = await callAiWithCascade({
        kind: 'text',
        label: `advisor-${role}`,
        systemInstruction,
        userPrompt,
        signal: abortCtrl.signal,
      });

      res.json({
        text: aiRes.text,
        role,
        modelUsed: aiRes.modelUsed,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      if (abortCtrl.signal.aborted) return;
      console.error('[Advisor Run Error]', err);
      const formatted = formatAiHttpError(err);
      res.status(formatted.status).json({
        error: formatted.error,
        code: formatted.code,
        retryable: formatted.retryable,
      });
    } finally {
      abortCtrl.cleanup();
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const publicDir = path.resolve(__dirname, 'public');
    if (fs.existsSync(publicDir)) {
      app.use(express.static(publicDir));
    }
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.use((req: Request, res: Response, next) => {
        if (req.method !== 'GET' || req.path.startsWith('/api/')) {
          next();
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Жадные Игры — RPG OS server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
