import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY не задан на сервере. Проверьте настройки Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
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

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTemporaryOverloadError(err: unknown): boolean {
  if (!err) return false;
  const record = err as { status?: unknown; code?: unknown; message?: unknown };
  if (record.status === 503 || record.code === 503) return true;
  const text = [
    typeof record.message === 'string' ? record.message : '',
    err instanceof Error ? err.message : String(err),
  ]
    .join(' ')
    .toLowerCase();
  return (
    text.includes('503') ||
    text.includes('unavailable') ||
    text.includes('high demand') ||
    text.includes('overloaded') ||
    text.includes('temporarily unavailable')
  );
}

function formatVisionErrorForClient(err: unknown, context: 'food' | 'item'): {
  status: number;
  error: string;
  code?: string;
  retryable?: boolean;
} {
  if (isTemporaryOverloadError(err)) {
    return {
      status: 503,
      code: 'MODEL_OVERLOADED',
      retryable: true,
      error:
        context === 'food'
          ? 'Сервис распознавания еды сейчас перегружен (временная ошибка 503). Мы сделали 2 автоповтора — попробуйте снова через 15–30 секунд или добавьте блюдо из быстрых пресетов.'
          : 'Сервис распознавания сейчас перегружен (временная ошибка 503). Попробуйте повторить через 15–30 секунд.',
    };
  }

  const rawMsg = err instanceof Error ? err.message : '';
  const trimmed = rawMsg.trim();
  const looksLikeRawJson = trimmed.startsWith('{') || trimmed.startsWith('[');
  if (!trimmed || looksLikeRawJson) {
    return {
      status: 500,
      error:
        context === 'food'
          ? 'Не удалось распознать блюдо через Gemini Vision. Попробуйте снять фото ближе или выберите пресет.'
          : 'Не удалось распознать предмет через Gemini Vision. Попробуйте другое фото.',
    };
  }
  return { status: 500, error: trimmed };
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

function formatAdvisorErrorForClient(err: unknown): {
  status: number;
  error: string;
  code?: string;
  retryable?: boolean;
} {
  if (isTemporaryOverloadError(err)) {
    return {
      status: 503,
      code: 'MODEL_OVERLOADED',
      retryable: true,
      error:
        'AI-советник временно перегружен (ошибка 503). Выполнено 2 автоповтора — попробуйте снова через 15–30 секунд.',
    };
  }

  const rawMsg = err instanceof Error ? err.message : '';
  const trimmed = rawMsg.trim();
  if (trimmed.includes('GEMINI_API_KEY')) {
    return {
      status: 500,
      code: 'MISSING_API_KEY',
      error:
        'На сервере не задан GEMINI_API_KEY. Добавьте ключ в переменные окружения (.env / Secrets) и перезапустите сервер.',
    };
  }

  const looksLikeRawJson = trimmed.startsWith('{') || trimmed.startsWith('[');
  if (!trimmed || looksLikeRawJson) {
    return {
      status: 500,
      error: 'Не удалось получить ответ от AI-советника. Проверьте соединение и повторите запрос.',
    };
  }

  return { status: 500, error: trimmed };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '12mb' }));

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Gemini Vision: Inventory Item Recognition
  app.post('/api/vision/item', async (req: Request, res: Response) => {
    try {
      const payload = validateImagePayload(req.body);
      if (!payload) {
        res.status(400).json({ error: 'Некорректное изображение. Выберите или сфотографируйте предмет.' });
        return;
      }

      const ai = getGeminiClient();

      const prompt =
        'Ты — система анализа экипировки для персональной RPG OS «Жадные Игры» (владелец Владимир, 35 лет, AI-разработчик, тренируется с собственным весом/турником, развивает YouTube). ' +
        'Проанализируй предмет на фотографии. Определи точное название предмета на русском языке, его основной цвет (название на русском и hex-код), категорию, RPG-грейд (gray, green, blue, purple или gold в зависимости от практической ценности/технологичности/состояния вещи), короткое описание и реалистичные бонусы к 1-3 характеристикам (strength, flexibility, endurance, intelligence, focus, discipline, resilience, charisma, mastery) от +1 до +6.';

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: payload.mimeType,
                data: payload.data,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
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
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini Vision вернул пустой ответ. Попробуйте другое фото.' });
        return;
      }

      const parsed = JSON.parse(rawText);
      res.json(parsed);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ошибка анализа фото через Gemini Vision API';
      console.error('[Vision Item Error]', err);
      res.status(500).json({ error: message });
    }
  });

  // Gemini Vision: Food & Macros (КБЖУ) Recognition
  app.post('/api/vision/food', async (req: Request, res: Response) => {
    try {
      const payload = validateImagePayload(req.body);
      if (!payload) {
        res.status(400).json({ error: 'Некорректное изображение еды. Сделайте фото порции.' });
        return;
      }

      const ai = getGeminiClient();

      const prompt =
        'Ты — спортивный нутрициолог в RPG OS для Владимира (мужчина, 35 лет, 183 см, 75.3 кг, цель — набор сухой мышечной массы, дневная цель ~2850 ккал и 143 г белка). ' +
        'Распознай еду/блюдо на фотографии, оцени примерный вес порции в граммах и рассчитай реалистичные КБЖУ (калории, белки, жиры, углеводы). ' +
        'Дай короткий, конкретный совет тренера (1 предложение) на русском языке.';

      const retryDelaysMs = [1800, 2400];
      let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
      let lastErr: unknown = null;

      for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
        try {
          response = await ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: payload.mimeType,
                    data: payload.data,
                  },
                },
                { text: prompt },
              ],
            },
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING, description: 'Название блюда или продуктов на русском' },
                  grams: { type: Type.INTEGER, description: 'Примерный вес порции в граммах' },
                  calories: { type: Type.INTEGER, description: 'Калорийность порции (ккал)' },
                  protein: { type: Type.INTEGER, description: 'Белки в граммах' },
                  fat: { type: Type.INTEGER, description: 'Жиры в граммах' },
                  carbs: { type: Type.INTEGER, description: 'Углеводы в граммах' },
                  coachNote: { type: Type.STRING, description: 'Краткий практичный совет тренера на русском' },
                },
                required: ['name', 'grams', 'calories', 'protein', 'fat', 'carbs', 'coachNote'],
              },
            },
          });
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (attempt < retryDelaysMs.length && isTemporaryOverloadError(err)) {
            console.warn(
              `[Vision Food] Temporary 503/overload on attempt ${attempt + 1}, retrying in ${retryDelaysMs[attempt]}ms...`
            );
            await sleepMs(retryDelaysMs[attempt]);
            continue;
          }
          throw err;
        }
      }

      if (!response) {
        throw lastErr ?? new Error('Пустой ответ Gemini Vision');
      }

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini Vision не смог распознать блюдо. Попробуйте снять ближе.' });
        return;
      }

      const parsed = JSON.parse(rawText);
      res.json(parsed);
    } catch (err) {
      console.error('[Vision Food Error]', err);
      const formatted = formatVisionErrorForClient(err, 'food');
      res.status(formatted.status).json({
        error: formatted.error,
        ...(formatted.code ? { code: formatted.code } : {}),
        ...(formatted.retryable ? { retryable: formatted.retryable } : {}),
      });
    }
  });

  // AI-Штаб / Советники (строго по явному клику пользователя, без фоновых запросов)
  app.post('/api/advisors/run', async (req: Request, res: Response) => {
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

      const ai = getGeminiClient();
      const systemInstruction = `${ADVISOR_COMMON_STYLE_RULES}\n\n${ADVISOR_ROLE_PROMPTS[role]}`;
      const userPrompt = rawContext
        ? `Краткая сводка дня из RPG OS (только для контекста, не пересказывай целиком):\n${rawContext}\n\nЗапрос пользователя:\n${rawInput}`
        : rawInput;

      const retryDelaysMs = [1800, 2400];
      let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
      let lastErr: unknown = null;

      for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
        try {
          response = await ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: userPrompt,
            config: {
              systemInstruction,
            },
          });
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (attempt < retryDelaysMs.length && isTemporaryOverloadError(err)) {
            console.warn(
              `[Advisor:${role}] Temporary 503/overload on attempt ${attempt + 1}, retrying in ${retryDelaysMs[attempt]}ms...`
            );
            await sleepMs(retryDelaysMs[attempt]);
            continue;
          }
          throw err;
        }
      }

      if (!response) {
        throw lastErr ?? new Error('Пустой ответ от Gemini');
      }

      const text = (response.text ?? '').trim();
      if (!text) {
        res.status(502).json({
          error: 'AI-советник вернул пустой ответ. Уточните запрос и попробуйте снова.',
        });
        return;
      }

      res.json({
        text,
        role,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      console.error('[Advisor Run Error]', err);
      const formatted = formatAdvisorErrorForClient(err);
      res.status(formatted.status).json({
        error: formatted.error,
        ...(formatted.code ? { code: formatted.code } : {}),
        ...(formatted.retryable ? { retryable: formatted.retryable } : {}),
      });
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
      app.get('/{*splat}', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Жадные Игры — RPG OS server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
