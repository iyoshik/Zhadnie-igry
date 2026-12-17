import { Type } from '@google/genai';
import { callAiWithCascade, parseJsonFromAiText } from './aiProvider';
import {
  appendEnglishXpToFieldInbox,
  getEnglishChatBucket,
  mergeMistakesIntoMemory,
  mergeVocabularyIntoMemory,
  pickReviewItems,
  saveEnglishChatBucket,
  type EnglishChatBucket,
  type EnglishDialogueTurn,
  type EnglishMistakeDraft,
  type EnglishProfile,
  type EnglishSessionDraft,
  type EnglishWordDraft,
  type EnglishXpBridgeRecord,
} from './englishTrainerStorage';
import { synthesizeEnglishVoiceOgg, type SynthesizedVoiceResult } from './englishTts';

export interface EnglishTrainerInput {
  chatId: string | number;
  text?: string;
  audio?: {
    mimeType: string;
    data: string; // base64 without data: prefix
  };
  withVoice?: boolean;
  signal?: AbortSignal;
}

export interface EnglishTrainerResult {
  handled: boolean;
  mode: EnglishChatBucket['english_state']['mode'];
  phase: 'command' | 'calibration' | 'practice' | 'finish';
  textReply: string;
  voiceText?: string;
  transcript?: string;
  voice?: SynthesizedVoiceResult | null;
  profileSaved?: EnglishProfile;
  xpRecord?: EnglishXpBridgeRecord;
  xpQueued?: boolean;
  modelUsed?: string;
}

const FINISH_COMMAND_RE =
  /^(?:\/english_finish|\/finish|finish|done|stop|end|закончили|закончить|завершить|финиш|хватит|стоп)(?:[.!?,\s]*)$/i;

const CALIBRATION_MIN_TURNS = 5;
const CALIBRATION_MAX_TURNS = 7;

const CALIBRATION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    transcript: {
      type: Type.STRING,
      description: 'Дословная расшифровка голосового сообщения пользователя (если было аудио), иначе пустая строка.',
    },
    replyText: {
      type: Type.STRING,
      description: 'Короткий естественный ответ пользователю (2–4 короткие фразы, без штампов и пафоса).',
    },
    voiceText: {
      type: Type.STRING,
      description: 'Только английская часть ответа для озвучки (если в этом ходе есть фраза на английском), иначе пустая строка.',
    },
    ruWordHelp: {
      type: Type.STRING,
      description: 'Если пользователь вставил русское слово в английскую фразу — короткий перевод вида «слово → word», иначе пустая строка.',
    },
    calibrationComplete: {
      type: Type.BOOLEAN,
      description: 'true только когда пройдено 5–7 сообщений и собраны уровень, интересы, цели, стиль правок и стартовая тема.',
    },
    profile: {
      type: Type.OBJECT,
      description: 'Заполняется при calibrationComplete=true.',
      properties: {
        level: { type: Type.STRING, description: 'Оценка уровня, например A1, A2, A2+, B1' },
        interests: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '2–5 конкретных тем, интересных пользователю',
        },
        goals: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '1–3 практические цели изучения английского',
        },
        correctionStyle: {
          type: Type.STRING,
          description: 'Стиль правок (например: мягко, максимум одна правка за ход)',
        },
        starterTopic: {
          type: Type.STRING,
          description: 'Конкретная стартовая тема для первой тренировки в Фазе 2',
        },
        summary: {
          type: Type.STRING,
          description: 'Короткое честное резюме профиля на русском (1–2 предложения)',
        },
      },
      required: ['level', 'interests', 'goals', 'correctionStyle', 'starterTopic', 'summary'],
    },
    mistake: {
      type: Type.OBJECT,
      properties: {
        wrong: { type: Type.STRING },
        right: { type: Type.STRING },
        note: { type: Type.STRING },
      },
      required: ['wrong', 'right'],
    },
  },
  required: ['transcript', 'replyText', 'voiceText', 'ruWordHelp', 'calibrationComplete'],
};

const PRACTICE_OPENING_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    replyEn: {
      type: Type.STRING,
      description: '2–3 коротких естественных фразы на английском + 1 открытый вопрос в конце.',
    },
    ruIntroNote: {
      type: Type.STRING,
      description: 'Короткая пометка на русском (1 строка), какие 1–2 прошлых слова/ошибки проверяем или какая тема (или пустая строка).',
    },
  },
  required: ['replyEn', 'ruIntroNote'],
};

const PRACTICE_TURN_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    transcript: {
      type: Type.STRING,
      description: 'Дословная расшифровка голосового сообщения пользователя (с сохранением английских и русских слов), иначе пустая строка.',
    },
    wantsToFinish: {
      type: Type.BOOLEAN,
      description: 'true только если пользователь явно просит закончить тренировку (например, сказал Finish / Закончили / давай закончим).',
    },
    replyEn: {
      type: Type.STRING,
      description: 'Ответ тренера на английском: строго 2–3 короткие живые фразы, заканчивается ОДНИМ открытым вопросом.',
    },
    correction: {
      type: Type.STRING,
      description: 'МАКСИМУМ ОДНА самая полезная правка за ход в формате «неправильно → правильно (коротко почему)», без префикса «💡 Лучше так:». Если грубых ошибок нет — пустая строка.',
    },
    ruWordHelp: {
      type: Type.STRING,
      description: 'Если пользователь вставил русское слово или запнулся — короткий перевод вида «слово → word», иначе пустая строка.',
    },
    mistake: {
      type: Type.OBJECT,
      properties: {
        wrong: { type: Type.STRING },
        right: { type: Type.STRING },
        note: { type: Type.STRING },
      },
      required: ['wrong', 'right'],
    },
    newWord: {
      type: Type.OBJECT,
      properties: {
        word: { type: Type.STRING },
        translation: { type: Type.STRING },
        example: { type: Type.STRING },
      },
      required: ['word', 'translation'],
    },
  },
  required: ['transcript', 'wantsToFinish', 'replyEn', 'correction', 'ruWordHelp'],
};

const FINISH_SUMMARY_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    wentWell: {
      type: Type.STRING,
      description: '1–2 конкретных факта на русском, что реально получилось хорошо в этой сессии (без лести и штампов).',
    },
    newWords: {
      type: Type.ARRAY,
      description: 'Ровно 3 полезных слова или фразы из этой сессии.',
      items: {
        type: Type.OBJECT,
        properties: {
          word: { type: Type.STRING, description: 'Слово или фраза на английском' },
          translation: { type: Type.STRING, description: 'Точный перевод на русский' },
          example: { type: Type.STRING, description: 'Короткий пример на английском' },
        },
        required: ['word', 'translation', 'example'],
      },
    },
    mistakesToSave: {
      type: Type.ARRAY,
      description: 'До 3 ключевых ошибок пользователя из диалога для повторения в следующей сессии.',
      items: {
        type: Type.OBJECT,
        properties: {
          wrong: { type: Type.STRING },
          right: { type: Type.STRING },
          note: { type: Type.STRING },
        },
        required: ['wrong', 'right'],
      },
    },
    nextFocus: {
      type: Type.STRING,
      description: 'Короткая 1-строчная наводка, что потренируем в следующий раз.',
    },
  },
  required: ['wentWell', 'newWords', 'mistakesToSave', 'nextFocus'],
};

const TRAINER_STYLE_GUARD = [
  'Стиль: честный живой собеседник-тренер, без инфобиз-пафоса, без театральных восторгов и без ИИ-штампов («в современном мире», «давайте разберёмся», «отличный вопрос!», «не просто X, а Y»).',
  'Говори конкретно, дружелюбно и коротко.',
].join('\n');

function createSessionId(): string {
  return `en_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function formatTurnsForPrompt(turns: EnglishDialogueTurn[]): string {
  if (turns.length === 0) return '(истории пока нет)';
  return turns
    .slice(-16)
    .map((t) => `${t.role === 'user' ? 'User' : 'Coach'}${t.isVoice ? ' [voice]' : ''}: ${t.text}`)
    .join('\n');
}

function getLocalIsoDate(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function extractCommand(rawText?: string): string {
  const trimmed = (rawText || '').trim();
  if (!trimmed.startsWith('/')) return '';
  return trimmed.split(/\s+/)[0].toLowerCase().split('@')[0];
}

export function isEnglishFinishTrigger(rawText?: string): boolean {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return false;
  return FINISH_COMMAND_RE.test(trimmed);
}

export function isEnglishModeActive(chatId: string | number): boolean {
  const bucket = getEnglishChatBucket(chatId);
  return bucket.english_state.mode !== 'idle';
}

export function getEnglishPublicSnapshot(chatId: string | number): EnglishChatBucket {
  return getEnglishChatBucket(chatId);
}

async function maybeSynthesizeVoice(
  voiceText: string,
  withVoice?: boolean
): Promise<SynthesizedVoiceResult | null> {
  if (!withVoice || !voiceText.trim()) return null;
  try {
    return await synthesizeEnglishVoiceOgg(voiceText);
  } catch (err) {
    console.warn('[english-trainer] TTS failed, sending text-only reply:', err);
    return null;
  }
}

function formatProfileCard(profile: EnglishProfile): string {
  return [
    'Профиль разговорного тренера сохранён:',
    `• Уровень: ${profile.level}`,
    `• Интересы: ${profile.interests.join(', ') || 'жизнь и проекты'}`,
    `• Цели: ${profile.goals.join(', ') || 'свободный разговорный'}`,
    `• Правки: ${profile.correctionStyle}`,
    `• Стартовая тема: ${profile.starterTopic}`,
    '',
    profile.summary,
    '',
    'Отправь /english, чтобы запустить тренировку (10–15 минут), или /english_reset, чтобы пройти знакомство заново.',
  ].join('\n');
}

async function startCalibrationPhase(
  chatId: string | number,
  bucket: EnglishChatBucket
): Promise<EnglishTrainerResult> {
  const openingText = [
    'Запускаем знакомство и калибровку (5–7 коротких сообщений), чтобы подстроить тренера под тебя.',
    '',
    'Первые пару вопросов обсудим по-русски, а потом плавно перейдём к паре простых фраз на английском — если забудешь слово, спокойно вставляй русское прямо внутрь фразы.',
    '',
    '1) Зачем тебе сейчас английский в первую очередь?',
    '2) Какие 2–3 темы тебе реально интересно обсуждать (работа, YouTube, спорт, кино, технологии)?',
  ].join('\n');

  const now = new Date().toISOString();
  const session: EnglishSessionDraft = {
    sessionId: createSessionId(),
    startedAt: now,
    turnCount: 0,
    voiceTurns: 0,
    topic: 'calibration',
    reviewedMistakes: [],
    newMistakes: [],
    newWords: [],
    turns: [{ role: 'assistant', text: openingText, timestamp: now }],
  };

  bucket.english_state = {
    mode: 'calibrating',
    updatedAt: now,
    session,
  };
  saveEnglishChatBucket(chatId, bucket);

  return {
    handled: true,
    mode: 'calibrating',
    phase: 'calibration',
    textReply: openingText,
  };
}

async function startPracticePhase(
  chatId: string | number,
  bucket: EnglishChatBucket,
  options: { withVoice?: boolean; signal?: AbortSignal }
): Promise<EnglishTrainerResult> {
  const profile = bucket.english_profile!;
  const review = pickReviewItems(bucket.english_memory);
  const now = new Date().toISOString();

  // Отмечаем выбранные элементы как взятые на повторение
  const reviewedLabels: string[] = [];
  for (const m of review.mistakes) {
    const found = bucket.english_memory.mistakes.find((x) => x.id === m.id);
    if (found) found.lastReviewedAt = now;
    reviewedLabels.push(`${m.wrong} → ${m.right}`);
  }
  for (const w of review.words) {
    const found = bucket.english_memory.vocabulary.find((x) => x.id === w.id);
    if (found) found.lastReviewedAt = now;
    reviewedLabels.push(`${w.word} (${w.translation})`);
  }

  const reviewBlock = [
    review.mistakes.length > 0
      ? `Прошлые ошибки на проверку (проверь 1–2 естественно в самом начале):\n${review.mistakes
          .map((m) => `- было "${m.wrong}" → правильно "${m.right}"${m.note ? ` (${m.note})` : ''}`)
          .join('\n')}`
      : 'Прошлых ошибок в базе пока нет.',
    review.words.length > 0
      ? `Прошлые слова на повторение:\n${review.words
          .map((w) => `- ${w.word} (${w.translation})`)
          .join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const systemInstruction = [
    'Ты — персональный разговорный тренер английского (Фаза 2: тренировка 10–15 минут).',
    TRAINER_STYLE_GUARD,
    'Задача: открыть тренировку естественно и живо на английском (уровень ученика указан в профиле).',
    'Правила:',
    '- Строго 2–3 короткие фразы на английском.',
    '- Если есть прошлые ошибки или слова — мягко вплети проверку 1–2 из них в первый вопрос (или попроси коротко использовать слово/конструкцию в ответе).',
    '- Если прошлых ошибок/слов ещё нет — открой диалог по стартовой теме/интересам профиля.',
    '- Обязательно закончи ОДНИМ открытым вопросом.',
    '- Верни строго JSON по схеме.',
  ].join('\n');

  const userPrompt = [
    `Профиль ученика:`,
    `- Уровень: ${profile.level}`,
    `- Интересы: ${profile.interests.join(', ')}`,
    `- Цели: ${profile.goals.join(', ')}`,
    `- Стиль правок: ${profile.correctionStyle}`,
    `- Стартовая тема: ${profile.starterTopic}`,
    '',
    reviewBlock,
  ].join('\n');

  const aiRes = await callAiWithCascade({
    kind: 'text',
    label: 'english-practice-open',
    systemInstruction,
    userPrompt,
    jsonMode: true,
    geminiResponseSchema: PRACTICE_OPENING_SCHEMA,
    signal: options.signal,
  });

  const parsed = parseJsonFromAiText<{ replyEn?: string; ruIntroNote?: string }>(aiRes.text);
  const replyEn = (parsed.replyEn || '').trim() || `Hey! Ready to practice for ten minutes? What's been on your mind today?`;
  const ruIntroNote = (parsed.ruIntroNote || '').trim();

  const session: EnglishSessionDraft = {
    sessionId: createSessionId(),
    startedAt: now,
    turnCount: 0,
    voiceTurns: 0,
    topic: profile.starterTopic,
    reviewedMistakes: reviewedLabels,
    newMistakes: [],
    newWords: [],
    turns: [{ role: 'assistant', text: replyEn, timestamp: now }],
  };

  bucket.english_state = {
    mode: 'practicing',
    updatedAt: now,
    session,
  };
  saveEnglishChatBucket(chatId, bucket);

  const lines = [
    `🎙 Тренировка английского (${profile.level} · 10–15 мин). Можно отвечать текстом или голосовым.`,
    ruIntroNote ? `📌 ${ruIntroNote}` : '',
    '',
    replyEn,
    '',
    'Когда захочешь завершить и забрать итог + XP — напиши или скажи «Закончили» / «Finish».',
  ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''));

  const voice = await maybeSynthesizeVoice(replyEn, options.withVoice);

  return {
    handled: true,
    mode: 'practicing',
    phase: 'practice',
    textReply: lines.join('\n'),
    voiceText: replyEn,
    voice,
    modelUsed: aiRes.modelUsed,
  };
}

async function handleCalibrationTurn(
  input: EnglishTrainerInput,
  bucket: EnglishChatBucket
): Promise<EnglishTrainerResult> {
  const session = bucket.english_state.session!;
  const nextTurnNum = session.turnCount + 1;
  const hasAudio = Boolean(input.audio?.data);
  const rawText = (input.text || '').trim();

  const stageInstruction =
    nextTurnNum <= 2
      ? `Ход ${nextTurnNum} из ${CALIBRATION_MIN_TURNS}–${CALIBRATION_MAX_TURNS}: отвечай коротко на русском, уточни цели/интересы или формат правок, и на 2-м ходе плавно предложи попробовать первую простую фразу на английском (напомни, что русские слова внутри фразы — это нормально). Пока НЕ завершай калибровку (calibrationComplete=false).`
      : nextTurnNum < CALIBRATION_MIN_TURNS
        ? `Ход ${nextTurnNum} из ${CALIBRATION_MIN_TURNS}–${CALIBRATION_MAX_TURNS}: веди короткий живой обмен на простом английском по интересам ученика (если он вставил русские слова — переведи в ruWordHelp и продолжи мягко), оценивай реальный уровень. Пока НЕ завершай калибровку (calibrationComplete=false).`
        : nextTurnNum < CALIBRATION_MAX_TURNS
          ? `Ход ${nextTurnNum} из ${CALIBRATION_MIN_TURNS}–${CALIBRATION_MAX_TURNS}: если уже понятны уровень, интересы, цели и стартовая тема — можешь завершать калибровку (calibrationComplete=true и заполнить profile). Если нужно ещё 1 уточнение — задай 1 короткий вопрос (calibrationComplete=false).`
          : `Ход ${nextTurnNum} (финальный шаг калибровки): ОБЯЗАТЕЛЬНО заверши калибровку (calibrationComplete=true) и заполни profile целиком на основе диалога.`;

  const systemInstruction = [
    'Ты — разговорный тренер английского. Сейчас идёт Фаза 1 (знакомство и калибровка на 5–7 сообщений).',
    TRAINER_STYLE_GUARD,
    stageInstruction,
    'Если пришло голосовое сообщение (.ogg), сначала точно расшифруй его в поле transcript (включая смешанную англо-русскую речь).',
    'Отвечай коротко (2–4 фразы). В поле voiceText клади ТОЛЬКО английские фразы для озвучки (если ответ на русском — оставь voiceText пустым).',
    'Верни строго JSON по схеме.',
  ].join('\n');

  const userPrompt = [
    'История знакомства:',
    formatTurnsForPrompt(session.turns),
    '',
    hasAudio
      ? `Новое сообщение пользователя: [голосовое аудио во вложении${rawText ? `, подпись: ${rawText}` : ''}]`
      : `Новое сообщение пользователя: ${rawText}`,
  ].join('\n');

  const aiRes = await callAiWithCascade({
    kind: hasAudio ? 'audio' : 'text',
    label: 'english-calibration',
    systemInstruction,
    userPrompt,
    ...(hasAudio && input.audio ? { audio: input.audio } : {}),
    jsonMode: true,
    geminiResponseSchema: CALIBRATION_SCHEMA,
    signal: input.signal,
  });

  const parsed = parseJsonFromAiText<{
    transcript?: string;
    replyText?: string;
    voiceText?: string;
    ruWordHelp?: string;
    calibrationComplete?: boolean;
    profile?: {
      level?: string;
      interests?: string[];
      goals?: string[];
      correctionStyle?: string;
      starterTopic?: string;
      summary?: string;
    };
    mistake?: EnglishMistakeDraft;
  }>(aiRes.text);

  const now = new Date().toISOString();
  const transcript = (parsed.transcript || '').trim();
  const userVisibleText = hasAudio ? transcript || rawText || '[голосовое]' : rawText;

  session.turnCount = nextTurnNum;
  if (hasAudio) session.voiceTurns += 1;
  session.turns.push({
    role: 'user',
    text: userVisibleText,
    timestamp: now,
    isVoice: hasAudio,
  });

  if (parsed.mistake?.wrong && parsed.mistake?.right) {
    session.newMistakes.push({
      wrong: parsed.mistake.wrong.trim(),
      right: parsed.mistake.right.trim(),
      note: parsed.mistake.note?.trim(),
    });
  }

  const shouldFinishCalibration =
    (Boolean(parsed.calibrationComplete) && nextTurnNum >= CALIBRATION_MIN_TURNS) ||
    nextTurnNum >= CALIBRATION_MAX_TURNS;

  if (shouldFinishCalibration) {
    const rawProfile = parsed.profile || {};
    const profile: EnglishProfile = {
      level: (rawProfile.level || 'A2').trim().slice(0, 32),
      interests: Array.isArray(rawProfile.interests)
        ? rawProfile.interests.map((x) => String(x).trim()).filter(Boolean).slice(0, 6)
        : ['повседневное общение'],
      goals: Array.isArray(rawProfile.goals)
        ? rawProfile.goals.map((x) => String(x).trim()).filter(Boolean).slice(0, 4)
        : ['свободно говорить без ступора'],
      correctionStyle: (
        rawProfile.correctionStyle || 'мягко, максимум одна правка за ход'
      )
        .trim()
        .slice(0, 140),
      starterTopic: (rawProfile.starterTopic || 'Daily routine and projects').trim().slice(0, 140),
      summary: (
        rawProfile.summary ||
        'Базовый профиль собран. Готовы к коротким разговорным сессиям по 10–15 минут.'
      )
        .trim()
        .slice(0, 400),
      createdAt: now,
      updatedAt: now,
    };

    if (session.newMistakes.length > 0) {
      const merged = mergeMistakesIntoMemory(bucket.english_memory.mistakes, session.newMistakes);
      bucket.english_memory.mistakes = merged.mistakes;
    }

    bucket.english_profile = profile;
    bucket.english_state = {
      mode: 'idle',
      updatedAt: now,
      session: null,
    };
    saveEnglishChatBucket(input.chatId, bucket);

    const parts: string[] = [];
    if (hasAudio && transcript) {
      parts.push(`🎙 Распознано: «${transcript}»`, '');
    }
    if (parsed.replyText?.trim()) {
      parts.push(parsed.replyText.trim(), '');
    }
    parts.push(formatProfileCard(profile));

    const voiceText = (parsed.voiceText || '').trim();
    const voice = await maybeSynthesizeVoice(voiceText, input.withVoice);

    return {
      handled: true,
      mode: 'idle',
      phase: 'calibration',
      textReply: parts.join('\n'),
      ...(voiceText ? { voiceText } : {}),
      ...(transcript ? { transcript } : {}),
      voice,
      profileSaved: profile,
      modelUsed: aiRes.modelUsed,
    };
  }

  const replyText = (parsed.replyText || '').trim() || 'Понял тебя! Расскажи чуть подробнее, какие темы тебе ближе?';
  const ruWordHelp = (parsed.ruWordHelp || '').trim();
  const voiceText = (parsed.voiceText || '').trim();

  session.turns.push({
    role: 'assistant',
    text: replyText,
    timestamp: now,
  });

  bucket.english_state = {
    mode: 'calibrating',
    updatedAt: now,
    session,
  };
  saveEnglishChatBucket(input.chatId, bucket);

  const lines: string[] = [];
  if (hasAudio && transcript) {
    lines.push(`🎙 Распознано: «${transcript}»`, '');
  }
  lines.push(replyText);
  if (ruWordHelp) {
    lines.push('', `🔤 ${ruWordHelp}`);
  }
  lines.push('', `_(Калибровка: шаг ${nextTurnNum}/${CALIBRATION_MAX_TURNS})_`);

  const voice = await maybeSynthesizeVoice(voiceText, input.withVoice);

  return {
    handled: true,
    mode: 'calibrating',
    phase: 'calibration',
    textReply: lines.join('\n'),
    ...(voiceText ? { voiceText } : {}),
    ...(transcript ? { transcript } : {}),
    voice,
    modelUsed: aiRes.modelUsed,
  };
}

async function finishPracticeSession(
  input: EnglishTrainerInput,
  bucket: EnglishChatBucket,
  transcriptFromVoice?: string
): Promise<EnglishTrainerResult> {
  const session = bucket.english_state.session;
  const profile = bucket.english_profile;
  const nowDate = new Date();
  const nowIso = nowDate.toISOString();

  if (!session) {
    bucket.english_state = { mode: 'idle', updatedAt: nowIso, session: null };
    saveEnglishChatBucket(input.chatId, bucket);
    return {
      handled: true,
      mode: 'idle',
      phase: 'finish',
      textReply: 'Активной тренировки английского сейчас нет. Запусти новую командой /english.',
    };
  }

  const elapsedMinutes = Math.max(
    1,
    Math.min(60, Math.round((nowDate.getTime() - Date.parse(session.startedAt)) / 60_000) || 1)
  );
  // Если диалог был активным, оцениваем реальную длительность с минимумом 1 мин
  const effectiveMinutes = Math.max(elapsedMinutes, Math.min(15, Math.max(1, session.turnCount)));

  const systemInstruction = [
    'Ты — разговорный тренер английского. Сессия завершена. Собери короткий честный итог на русском.',
    TRAINER_STYLE_GUARD,
    'Требования:',
    '1. wentWell: 1–2 конкретных пункта, что реально получилось хорошо в диалоге.',
    '2. newWords: РОВНО 3 полезных слова или фразы из этой сессии (или по её теме), каждое с переводом и коротким примером.',
    '3. mistakesToSave: до 3 реальных ошибок пользователя из диалога для повторения в следующий раз (если ошибок не было — пустой массив).',
    '4. nextFocus: 1 короткая строка — на чём сфокусируемся в следующей тренировке.',
    'Верни строго JSON по схеме.',
  ].join('\n');

  const userPrompt = [
    `Уровень профиля: ${profile?.level || 'A2'}`,
    `Тема: ${session.topic}`,
    `Ходов пользователя: ${session.turnCount} (голосовых: ${session.voiceTurns})`,
    `Зафиксированные по ходу ошибки: ${JSON.stringify(session.newMistakes)}`,
    `Зафиксированные по ходу слова: ${JSON.stringify(session.newWords)}`,
    '',
    'Диалог сессии:',
    formatTurnsForPrompt(session.turns),
  ].join('\n');

  let wentWell = 'Удержал темп диалога и не боялся формулировать мысли на английском.';
  let finalWords: EnglishWordDraft[] = [];
  let summaryMistakes: EnglishMistakeDraft[] = [];
  let nextFocus = 'Закрепим новые слова в коротком разговоре.';
  let modelUsed: string | undefined;

  try {
    const aiRes = await callAiWithCascade({
      kind: 'text',
      label: 'english-finish',
      systemInstruction,
      userPrompt,
      jsonMode: true,
      geminiResponseSchema: FINISH_SUMMARY_SCHEMA,
      signal: input.signal,
    });
    modelUsed = aiRes.modelUsed;
    const parsed = parseJsonFromAiText<{
      wentWell?: string;
      newWords?: EnglishWordDraft[];
      mistakesToSave?: EnglishMistakeDraft[];
      nextFocus?: string;
    }>(aiRes.text);

    if (parsed.wentWell?.trim()) wentWell = parsed.wentWell.trim();
    if (Array.isArray(parsed.newWords)) {
      finalWords = parsed.newWords
        .filter((w) => w && typeof w.word === 'string' && typeof w.translation === 'string')
        .map((w) => ({
          word: w.word.trim(),
          translation: w.translation.trim(),
          example: w.example?.trim(),
        }))
        .filter((w) => w.word && w.translation)
        .slice(0, 3);
    }
    if (Array.isArray(parsed.mistakesToSave)) {
      summaryMistakes = parsed.mistakesToSave
        .filter((m) => m && typeof m.wrong === 'string' && typeof m.right === 'string')
        .map((m) => ({
          wrong: m.wrong.trim(),
          right: m.right.trim(),
          note: m.note?.trim(),
        }));
    }
    if (parsed.nextFocus?.trim()) nextFocus = parsed.nextFocus.trim();
  } catch (err) {
    console.warn('[english-trainer] Finish summary AI failed, using fallback summary:', err);
  }

  // Если AI не вернул ровно 3 слова — добираем из слов, накопленных по ходу сессии
  for (const w of session.newWords) {
    if (finalWords.length >= 3) break;
    if (!finalWords.some((x) => x.word.toLowerCase() === w.word.toLowerCase())) {
      finalWords.push(w);
    }
  }

  const allMistakes = [...session.newMistakes, ...summaryMistakes];
  const mergedMistakes = mergeMistakesIntoMemory(bucket.english_memory.mistakes, allMistakes);
  const mergedVocab = mergeVocabularyIntoMemory(bucket.english_memory.vocabulary, [
    ...session.newWords,
    ...finalWords,
  ]);

  bucket.english_memory.mistakes = mergedMistakes.mistakes;
  bucket.english_memory.vocabulary = mergedVocab.vocabulary;

  // Формируем запись для начисления XP в «Жадные Игры» через официальный полевой контур
  const xpExternalId = `en_session_${String(input.chatId).replace(/[^a-zA-Z0-9_-]/g, '')}_${session.sessionId}`;
  const hasVoice = session.voiceTurns > 0;
  const baseXp = Math.min(
    55,
    Math.max(15, 15 + session.turnCount * 3 + Math.min(12, effectiveMinutes) + (hasVoice ? 5 : 0))
  );

  const wordsShortList = finalWords.map((w) => w.word).join(', ');
  const xpRecord: EnglishXpBridgeRecord = {
    externalId: xpExternalId,
    recordedAt: nowIso,
    isoDate: getLocalIsoDate(nowDate),
    kind: 'action',
    title: `Разговорный английский (${profile?.level || 'A2'} · ${effectiveMinutes} мин)`,
    proofText: [
      `Сессия тренера английского: ${effectiveMinutes} мин, ${session.turnCount} ходов`,
      hasVoice ? `голосовых сообщений: ${session.voiceTurns}` : 'текстовый диалог',
      wordsShortList ? `новые слова: ${wordsShortList}` : '',
      `итог: ${wentWell}`,
    ]
      .filter(Boolean)
      .join(' · ')
      .slice(0, 1100),
    category: 'english',
    tags: ['#english', '#английский', '#trainer'],
    source: 'english_trainer',
    mediaType: hasVoice ? 'voice' : 'text',
    ...(hasVoice ? { hasVoiceOrVideo: true } : {}),
    proofTierHint: hasVoice ? 'video_voice_verified' : 'log_timer',
    minutes: effectiveMinutes,
    baseXp,
  };

  let xpQueued = false;
  if (session.turnCount > 0) {
    const res = appendEnglishXpToFieldInbox(xpRecord);
    xpQueued = res.queued;
  }

  bucket.english_memory.sessions.push({
    sessionId: session.sessionId,
    finishedAt: nowIso,
    durationMinutes: effectiveMinutes,
    turns: session.turnCount,
    voiceTurns: session.voiceTurns,
    xpExternalId,
    estimatedBaseXp: session.turnCount > 0 ? baseXp : 0,
    wordsLearned: finalWords.map((w) => w.word),
  });

  bucket.english_state = {
    mode: 'idle',
    updatedAt: nowIso,
    session: null,
  };
  saveEnglishChatBucket(input.chatId, bucket);

  const wordsBlock =
    finalWords.length > 0
      ? finalWords
          .map(
            (w, idx) =>
              `${idx + 1}. ${w.word} — ${w.translation}${w.example ? `\n   _${w.example}_` : ''}`
          )
          .join('\n')
      : '— (мало реплик в этой сессии для выделения новых слов)';

  const xpLine =
    session.turnCount > 0
      ? `🎮 XP в «Жадные Игры»: запись отправлена в буфер (/api/field/inbox, база ~${baseXp} XP, категория english, тир ${hasVoice ? 'T5 голос' : 'T2 таймер'}). Открой «Данные → Забрать из /api/field/inbox» для зачисления.`
      : '🎮 XP не начислен: в сессии не было ни одного ответного хода.';

  const lines: string[] = [];
  if (transcriptFromVoice) {
    lines.push(`🎙 Распознано: «${transcriptFromVoice}»`, '');
  }
  lines.push(
    `🏁 Сессия завершена (${effectiveMinutes} мин · ходов: ${session.turnCount}${hasVoice ? ` · голос: ${session.voiceTurns}` : ''})`,
    '',
    `✅ Что получилось хорошо:\n${wentWell}`,
    '',
    `📚 3 новых слова:\n${wordsBlock}`,
    '',
    `🧠 В память сохранено: ошибок всего ${bucket.english_memory.mistakes.length} (+${mergedMistakes.addedCount}), слов всего ${bucket.english_memory.vocabulary.length} (+${mergedVocab.addedCount}).`,
    `👉 В следующий раз: ${nextFocus}`,
    '',
    xpLine
  );

  return {
    handled: true,
    mode: 'idle',
    phase: 'finish',
    textReply: lines.join('\n'),
    ...(transcriptFromVoice ? { transcript: transcriptFromVoice } : {}),
    ...(session.turnCount > 0 ? { xpRecord, xpQueued } : {}),
    modelUsed,
  };
}

async function handlePracticeTurn(
  input: EnglishTrainerInput,
  bucket: EnglishChatBucket
): Promise<EnglishTrainerResult> {
  const session = bucket.english_state.session!;
  const profile = bucket.english_profile!;
  const hasAudio = Boolean(input.audio?.data);
  const rawText = (input.text || '').trim();

  if (!hasAudio && isEnglishFinishTrigger(rawText)) {
    return finishPracticeSession(input, bucket);
  }

  const elapsedMinutes = Math.max(
    0,
    Math.round((Date.now() - Date.parse(session.startedAt)) / 60_000)
  );

  const systemInstruction = [
    'Ты — разговорный тренер английского в активной сессии (Фаза 2, тренировка 10–15 минут).',
    TRAINER_STYLE_GUARD,
    'Жёсткие правила хода:',
    '1. Отвечай на английском КОРОТКО: строго 2–3 живые разговорные фразы под уровень ученика.',
    '2. ВСЕГДА заканчивай ответ ОДНИМ открытым вопросом на английском (не закрытым да/нет).',
    '3. Давай МАКСИМУМ ОДНУ правку за ход в поле correction (формат «было → лучше так (коротко почему по-русски)»). НЕ добавляй префикс «💡 Лучше так:» — его добавит код. Если ошибок нет или они совсем мелкие — оставь correction пустым.',
    '4. Если пользователь вставил русское слово или запнулся — переведи его в поле ruWordHelp («слово → english word») и естественно продолжай диалог на английском.',
    '5. Если пришло голосовое (.ogg), точно расшифруй его в transcript (сохраняя и английские, и русские слова).',
    '6. Если пользователь явно сказал/написал, что хочет закончить (например «Finish», «Закончили», «давай закончим») — поставь wantsToFinish=true.',
    '7. Верни строго JSON по схеме.',
  ].join('\n');

  const userPrompt = [
    `Профиль ученика: уровень ${profile.level}, интересы: ${profile.interests.join(', ')}, цели: ${profile.goals.join(', ')}, правки: ${profile.correctionStyle}.`,
    `Прошло минут в сессии: ${elapsedMinutes}, ход #${session.turnCount + 1}.`,
    '',
    'Диалог сессии:',
    formatTurnsForPrompt(session.turns),
    '',
    hasAudio
      ? `Новое сообщение ученика: [голосовое аудио .ogg во вложении${rawText ? `, подпись: ${rawText}` : ''}]`
      : `Новое сообщение ученика: ${rawText}`,
  ].join('\n');

  const aiRes = await callAiWithCascade({
    kind: hasAudio ? 'audio' : 'text',
    label: 'english-practice-turn',
    systemInstruction,
    userPrompt,
    ...(hasAudio && input.audio ? { audio: input.audio } : {}),
    jsonMode: true,
    geminiResponseSchema: PRACTICE_TURN_SCHEMA,
    signal: input.signal,
  });

  const parsed = parseJsonFromAiText<{
    transcript?: string;
    wantsToFinish?: boolean;
    replyEn?: string;
    correction?: string;
    ruWordHelp?: string;
    mistake?: EnglishMistakeDraft;
    newWord?: EnglishWordDraft;
  }>(aiRes.text);

  const transcript = (parsed.transcript || '').trim();
  const userVisibleText = hasAudio ? transcript || rawText || '[голосовое]' : rawText;

  if (parsed.wantsToFinish || (hasAudio && isEnglishFinishTrigger(transcript))) {
    return finishPracticeSession(input, bucket, transcript || undefined);
  }

  const now = new Date().toISOString();
  session.turnCount += 1;
  if (hasAudio) session.voiceTurns += 1;
  session.turns.push({
    role: 'user',
    text: userVisibleText,
    timestamp: now,
    isVoice: hasAudio,
  });

  const replyEn =
    (parsed.replyEn || '').trim() ||
    "Got it! That's interesting. Could you tell me a bit more about what happened next?";

  // Гарантируем максимум ОДНУ правку за ход и чистый формат «💡 Лучше так: ...»
  const rawCorrection = (parsed.correction || '')
    .trim()
    .replace(/^💡\s*Лучше так:\s*/i, '')
    .split(/\r?\n/)[0]
    .trim();
  const ruWordHelp = (parsed.ruWordHelp || '').trim();

  if (parsed.mistake?.wrong && parsed.mistake?.right) {
    session.newMistakes.push({
      wrong: parsed.mistake.wrong.trim(),
      right: parsed.mistake.right.trim(),
      note: parsed.mistake.note?.trim(),
    });
  }
  if (parsed.newWord?.word && parsed.newWord?.translation) {
    session.newWords.push({
      word: parsed.newWord.word.trim(),
      translation: parsed.newWord.translation.trim(),
      example: parsed.newWord.example?.trim(),
    });
  }

  session.turns.push({
    role: 'assistant',
    text: replyEn,
    timestamp: now,
  });

  bucket.english_state = {
    mode: 'practicing',
    updatedAt: now,
    session,
  };
  saveEnglishChatBucket(input.chatId, bucket);

  const lines: string[] = [];
  if (hasAudio && transcript) {
    lines.push(`🎙 Распознано: «${transcript}»`, '');
  }
  lines.push(replyEn);
  if (ruWordHelp) {
    lines.push('', `🔤 ${ruWordHelp}`);
  }
  if (rawCorrection) {
    lines.push('', `💡 Лучше так: ${rawCorrection}`);
  }
  if (elapsedMinutes >= 12) {
    lines.push('', '⏱ Идёт уже больше 12 минут — когда захочешь подвести итог и получить XP, напиши «Закончили» или «Finish».');
  }

  const voice = await maybeSynthesizeVoice(replyEn, input.withVoice);

  return {
    handled: true,
    mode: 'practicing',
    phase: 'practice',
    textReply: lines.join('\n'),
    voiceText: replyEn,
    ...(transcript ? { transcript } : {}),
    voice,
    modelUsed: aiRes.modelUsed,
  };
}

/**
 * Главная точка входа модуля «Разговорный тренер английского».
 * Возвращает handled=false, если сообщение не относится к тренеру и активной сессии нет
 * (чтобы обычный полевой контур «Жадных Игр» продолжил принимать полевые заметки без помех).
 */
export async function handleEnglishTrainerInput(
  input: EnglishTrainerInput
): Promise<EnglishTrainerResult> {
  const bucket = getEnglishChatBucket(input.chatId);
  const cmd = extractCommand(input.text);

  if (cmd === '/english_reset') {
    const wipeAll = /\ball\b/i.test(input.text || '');
    const now = new Date().toISOString();
    bucket.english_profile = null;
    bucket.english_state = { mode: 'idle', updatedAt: now, session: null };
    if (wipeAll) {
      bucket.english_memory = { mistakes: [], vocabulary: [], sessions: [] };
    }
    saveEnglishChatBucket(input.chatId, bucket);
    return {
      handled: true,
      mode: 'idle',
      phase: 'command',
      textReply: wipeAll
        ? 'Профиль, состояние и память тренера английского полностью сброшены. Отправь /english, чтобы начать знакомство заново.'
        : 'Сохранённый профиль тренера английского сброшен (база ошибок и слов сохранена). Отправь /english, чтобы пройти знакомство заново.',
    };
  }

  if (cmd === '/english_status') {
    const p = bucket.english_profile;
    const m = bucket.english_memory;
    const modeLabel =
      bucket.english_state.mode === 'calibrating'
        ? `калибровка (ход ${bucket.english_state.session?.turnCount ?? 0}/${CALIBRATION_MAX_TURNS})`
        : bucket.english_state.mode === 'practicing'
          ? `тренировка (ходов: ${bucket.english_state.session?.turnCount ?? 0})`
          : 'ожидание (idle)';

    return {
      handled: true,
      mode: bucket.english_state.mode,
      phase: 'command',
      textReply: [
        `Тренер английского — статус: ${modeLabel}`,
        p
          ? `Профиль: ${p.level} · темы: ${p.interests.join(', ')} · старт: ${p.starterTopic}`
          : 'Профиль: не собран (нажми /english для знакомства).',
        `Память: ошибок ${m.mistakes.length} · слов ${m.vocabulary.length} · завершено сессий ${m.sessions.length}.`,
      ].join('\n'),
    };
  }

  if (cmd === '/english') {
    if (!bucket.english_profile) {
      return startCalibrationPhase(input.chatId, bucket);
    }
    return startPracticePhase(input.chatId, bucket, {
      withVoice: input.withVoice,
      signal: input.signal,
    });
  }

  // Если тренер не активен — не перехватываем обычные полевые заметки/команды
  if (bucket.english_state.mode === 'idle') {
    return {
      handled: false,
      mode: 'idle',
      phase: 'command',
      textReply: '',
    };
  }

  // Если пользователь прислал другую системную команду (например /status, /export)
  if (cmd && cmd !== '/english_finish' && cmd !== '/finish') {
    return {
      handled: false,
      mode: bucket.english_state.mode,
      phase: 'command',
      textReply: '',
    };
  }

  if (bucket.english_state.mode === 'calibrating') {
    if (!input.audio?.data && isEnglishFinishTrigger(input.text)) {
      bucket.english_state = {
        mode: 'idle',
        updatedAt: new Date().toISOString(),
        session: null,
      };
      saveEnglishChatBucket(input.chatId, bucket);
      return {
        handled: true,
        mode: 'idle',
        phase: 'finish',
        textReply: 'Калибровка прервана. Профиль пока не сохранён — вернись командой /english, когда будешь готов.',
      };
    }
    return handleCalibrationTurn(input, bucket);
  }

  return handlePracticeTurn(input, bucket);
}
