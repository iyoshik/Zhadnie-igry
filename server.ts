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

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini Vision не смог распознать блюдо. Попробуйте снять ближе.' });
        return;
      }

      const parsed = JSON.parse(rawText);
      res.json(parsed);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ошибка распознавания еды через Gemini Vision API';
      console.error('[Vision Food Error]', err);
      res.status(500).json({ error: message });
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
