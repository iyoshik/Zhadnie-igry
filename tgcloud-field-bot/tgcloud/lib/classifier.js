/**
 * Чистый JS-классификатор полевых сообщений с iPhone SE 2020 (без сторонних npm, без fs и WebAssembly).
 * Формирует записи строго в контракте zhadnie-igry.field-bridge.v1 (src/utils/fieldBridge.ts).
 */

export const FIELD_BRIDGE_SCHEMA = 'zhadnie-igry.field-bridge.v1';
export const VIDEO_NOTE_PAIRING_WINDOW_MS = 5 * 60 * 1000;

export const BOT_TAGS_CHEATSHEET = [
  'Шпаргалка тегов «Жадные Игры»:',
  '',
  'Тренировка (кружочек или видео, пауза между подходами ≥ 45 сек):',
  '• #подход1 #подход2 #подход3 — номер подхода',
  '• #треня — следующий незакрытый подход активной тренировки',
  '  Кружочек можно слать в любом порядке:',
  '  1) сначала #подход1 → потом кружочек',
  '  2) сначала кружочек → потом #подход1 (в течение 5 мин)',
  '',
  '4 Столпа и Главный шаг (кружочек / фото / ссылка):',
  '• #главныйшаг — главный шаг дня',
  '• #тело — столп «Тело · Дисциплина»',
  '• #англ — столп «Английский · IT»',
  '• #код — столп «Вайб-кодинг · Продукт»',
  '• #доход — столп «Финансы · Доход»',
  '',
  'YouTube и контент:',
  '• #сценарий — фото черновика сценария или ссылка на документ',
  '• #видео — ссылка на ролик/Studio или видео/скрин монтажа',
  '',
  'Дневной учёт:',
  '• #сон 7.5 ч 23:10-06:40 — запись сна',
  '• #еда Курица 220г 320 ккал Б:52 Ж:6 У:2 — приём пищи',
  '• #замер 75.3 кг — замер веса',
  '• #мысль — заметка / разбор фокуса',
].join('\n');

export function buildBotHelpText(mode = 'local') {
  const syncLine =
    mode === 'tgcloud'
      ? 'Команды: /tags, /status, /export, /export_all, /ack, /set_bridge, /push, /english, /english_reset, /english_status'
      : 'Команды: /tags, /status, /english, /english_reset, /english_status · Забор в приложение: Данные → Забрать из /api/field/inbox';
  return [
    'Полевой пульт «Жадные Игры — RPG OS»',
    '',
    BOT_TAGS_CHEATSHEET,
    '',
    syncLine,
  ].join('\n');
}

const PROOF_PAIRABLE_TAG_RE =
  /^#(?:подход\d{1,2}|треня|тренировка|set\d{1,2}|сет\d{1,2}|главныйшаг|главный_шаг|main_step|тело|столп_тело|англ|столп_англ|код|столп_код|доход|столп_доход|сценарий|script_draft|scenario|видео|yt_video|yt_draft)$/i;

export function extractMessageTags(rawText) {
  return Array.from(new Set(String(rawText || '').match(TAG_RE) || [])).slice(0, 10);
}

/**
 * Checks if a Telegram message is a standalone text tag intended to pair with a video_note
 * (either before it: "tag -> video_note", or right after it: "video_note -> tag").
 */
export function isStandaloneProofTagMessage(message) {
  if (!message) return null;
  const media = detectMedia(message);
  if (media.mediaType !== 'text') return null;
  const rawText = String(message.text || '').trim();
  if (!rawText || rawText.startsWith('/')) return null;
  if (URL_RE.test(rawText)) return null;
  const tags = extractMessageTags(rawText);
  const hasPairableTag = tags.some((t) => PROOF_PAIRABLE_TAG_RE.test(t));
  if (!hasPairableTag) return null;
  const cleanText = rawText.replace(TAG_RE, '').replace(/\s+/g, ' ').trim();
  // Short tag message (e.g. "#подход1" or "#подход2 6 повт") pairs cleanly with a video_note
  if (cleanText.length > 80) return null;
  return { rawText, tags };
}

/**
 * Merges a text tag message into a classified video_note row (supports both orders:
 * "tag -> video_note" and "video_note -> tag").
 */
export function mergeTagIntoVideoNoteRow(videoNoteRow, tagText, extraTags = []) {
  let existingTags = [];
  try {
    const parsed = JSON.parse(videoNoteRow.tagsJson || '[]');
    if (Array.isArray(parsed)) existingTags = parsed;
  } catch {
    existingTags = [];
  }
  const mergedTags = Array.from(
    new Set([...existingTags, ...extraTags, ...extractMessageTags(tagText)])
  ).slice(0, 10);
  const mergedTagsLower = mergedTags.map((t) => t.toLowerCase());
  const cleanTagText = String(tagText || '').trim();
  const baseProof =
    videoNoteRow.proofText && videoNoteRow.proofText !== 'Видеокружок с поля (iPhone SE)'
      ? videoNoteRow.proofText
      : '';
  const combinedText = [cleanTagText, baseProof].filter(Boolean).join(' ').trim();
  const metrics = extractMetrics(combinedText);
  const cleanLabel = combinedText.replace(TAG_RE, '').replace(/\s+/g, ' ').trim();
  const kind = inferKind(mergedTagsLower, combinedText.toLowerCase(), metrics, videoNoteRow.artifactUrl);
  const category = inferCategory(`${combinedText} ${mergedTags.join(' ')}`);
  const tagPreview = mergedTags.slice(0, 3).join(' ');
  const title = (cleanLabel || `${tagPreview} · Видеокружок`.trim() || 'Видеокружок с поля (iPhone SE)').slice(0, 120);

  return {
    ...videoNoteRow,
    kind,
    category,
    title,
    proofText: (combinedText || tagPreview || 'Видеокружок с поля (iPhone SE)').slice(0, 1200),
    tagsJson: JSON.stringify(mergedTags),
    mediaType: 'video_note',
    hasVoiceOrVideo: 1,
    proofTierHint: 'video_voice_verified',
    minutes: metrics.minutes ?? videoNoteRow.minutes,
    reps: metrics.reps ?? videoNoteRow.reps,
    exercise: metrics.exercise ?? videoNoteRow.exercise,
  };
}

const URL_RE = /https?:\/\/[^\s<>"')]+/i;
const VIDEO_URL_RE =
  /(youtube\.com|youtu\.be|vimeo\.com|loom\.com|tiktok\.com|instagram\.com\/reel|drive\.google\.com\/file)/i;
const TAG_RE = /#[\p{L}\p{N}_-]+/gu;
const QUANTITATIVE_RE =
  /(\d+(?:[.,]\d+)?\s*(мин|ч|час|сек|раз|повт|подх|км|м|кг|г|грн|\$|%|ккал|стр|глав|шт|откл|касан|дн)|([01]?\d|2[0-3]):[0-5]\d|\d+\s*[x×х]\s*\d+)/i;

function parseNum(raw) {
  if (raw === undefined || raw === null) return null;
  const n = Number(String(raw).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function toIsoDateLocal(dateObj) {
  const yyyy = dateObj.getUTCFullYear();
  const mm = String(dateObj.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dateObj.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function detectMedia(message) {
  if (message.video_note) {
    return { mediaType: 'video_note', hasPhoto: 0, hasVoiceOrVideo: 1 };
  }
  if (message.voice) {
    return { mediaType: 'voice', hasPhoto: 0, hasVoiceOrVideo: 1 };
  }
  if (message.video) {
    return { mediaType: 'video', hasPhoto: 0, hasVoiceOrVideo: 1 };
  }
  if (Array.isArray(message.photo) && message.photo.length > 0) {
    return { mediaType: 'photo', hasPhoto: 1, hasVoiceOrVideo: 0 };
  }
  if (message.document) {
    const mime = String(message.document.mime_type || '').toLowerCase();
    if (mime.startsWith('image/')) {
      return { mediaType: 'photo', hasPhoto: 1, hasVoiceOrVideo: 0 };
    }
    if (mime.startsWith('video/') || mime.startsWith('audio/')) {
      return { mediaType: 'video', hasPhoto: 0, hasVoiceOrVideo: 1 };
    }
    return { mediaType: 'document', hasPhoto: 0, hasVoiceOrVideo: 0 };
  }
  return { mediaType: 'text', hasPhoto: 0, hasVoiceOrVideo: 0 };
}

function inferKind(tagsLower, textLower, parsedMetrics, artifactUrl) {
  if (tagsLower.some((t) => t === '#сон' || t === '#sleep') || parsedMetrics.sleepHours !== null) {
    return 'sleep';
  }
  if (tagsLower.some((t) => t === '#еда' || t === '#food' || t === '#кбжу') || parsedMetrics.calories !== null) {
    return 'food';
  }
  if (tagsLower.some((t) => t === '#вес' || t === '#замер' || t === '#weight') || parsedMetrics.weightKg !== null) {
    return 'metric';
  }
  if (tagsLower.some((t) => t === '#артефакт' || t === '#artifact' || t === '#ссылка') || (artifactUrl && textLower.length < 160)) {
    return 'artifact';
  }
  if (tagsLower.some((t) => t === '#мысль' || t === '#фокус' || t === '#thought')) {
    return 'thought';
  }
  if (tagsLower.some((t) => t === '#факт' || t === '#быстрый' || t === '#fact')) {
    return 'quick_fact';
  }
  return 'action';
}

function inferCategory(haystack) {
  if (/(youtube|ютуб|усатый|жиф|shorts|шортс|ролик|монтаж|превью|сценари|#видео|#сценарий|#yt_video|#yt_draft|#script_draft|#scenario)/i.test(haystack)) {
    return 'youtube';
  }
  if (/(англи|english|#англ|#en\b|#столп_англ|слова|аудир|b1|a2)/i.test(haystack)) {
    return 'english';
  }
  if (/(турник|подтяг|отжим|присед|брусь|гантел|тренир|силов|планк|#подход\d*|#треня|#тело|#set\d+|#столп_тело)/i.test(haystack)) {
    return 'strength_workout';
  }
  if (/(3\s*км|дорог|ходьб|прогулк|шаг|бег|кардио|маршрут)/i.test(haystack)) {
    return 'road_3km';
  }
  if (/(йог|растяж|мобильн|разминк|сон|восстанов)/i.test(haystack)) {
    return 'yoga_stretch';
  }
  if (/(мысл|медитац|тишин|фокус|дневник|дыхан|антисрыв|#мысль)/i.test(haystack)) {
    return 'meditation_thoughts';
  }
  return 'sales_finance';
}

function extractMetrics(text) {
  const sleepMatch = text.match(/(?:сон|спал[а]?|sleep)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(?:ч|час|h)?/i);
  const weightMatch = text.match(/(?:вес|weight)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(?:кг|kg)?/i);
  const windowMatch = text.match(/([01]?\d|2[0-3]):([0-5]\d)\s*[-–—]\s*([01]?\d|2[0-3]):([0-5]\d)/);
  const minsMatch = text.match(/(\d+)\s*(?:мин|min)/i);
  const repsMatch = text.match(/(\d+)\s*(?:повт|раз|подтяг|отжим|присед)/i);
  const kcalMatch = text.match(/(\d+)\s*(?:ккал|kcal)/i);
  const protMatch = text.match(/(?:б|бел(?:ок|ка|ков)?|prot)\s*[:=]?\s*(\d+)\s*г?/i);
  const fatMatch = text.match(/(?:ж|жир(?:ы|ов)?|fat)\s*[:=]?\s*(\d+)\s*г?/i);
  const carbMatch = text.match(/(?:у|угл(?:евод(?:ы|ов)?)?|carb)\s*[:=]?\s*(\d+)\s*г?/i);
  const gramsMatch = text.match(/(\d+)\s*(?:г|гр|мл)\b/i);

  let exercise = null;
  if (/подтяг|турник/i.test(text)) exercise = 'pullups';
  else if (/отжим/i.test(text)) exercise = 'pushups';
  else if (/присед/i.test(text)) exercise = 'squats';

  return {
    sleepHours: sleepMatch ? parseNum(sleepMatch[1]) : null,
    bedtime: windowMatch ? `${windowMatch[1].padStart(2, '0')}:${windowMatch[2]}` : null,
    wakeTime: windowMatch ? `${windowMatch[3].padStart(2, '0')}:${windowMatch[4]}` : null,
    weightKg: weightMatch ? parseNum(weightMatch[1]) : null,
    minutes: minsMatch ? Math.round(parseNum(minsMatch[1]) || 0) : null,
    reps: repsMatch ? Math.round(parseNum(repsMatch[1]) || 0) : null,
    exercise,
    calories: kcalMatch ? Math.round(parseNum(kcalMatch[1]) || 0) : null,
    protein: protMatch ? Math.round(parseNum(protMatch[1]) || 0) : null,
    fat: fatMatch ? Math.round(parseNum(fatMatch[1]) || 0) : null,
    carbs: carbMatch ? Math.round(parseNum(carbMatch[1]) || 0) : null,
    grams: gramsMatch ? Math.round(parseNum(gramsMatch[1]) || 0) : null,
  };
}

function inferProofTierHint(media, artifactUrl, text) {
  if (media.hasVoiceOrVideo || (artifactUrl && VIDEO_URL_RE.test(artifactUrl))) {
    return 'video_voice_verified';
  }
  if (artifactUrl) {
    return 'link_artifact';
  }
  if (media.hasPhoto) {
    return 'photo_screen';
  }
  if (QUANTITATIVE_RE.test(text)) {
    return 'log_timer';
  }
  return 'text_note';
}

export function classifyTelegramMessage(message) {
  const chatId = message.chat.id;
  const msgId = message.message_id;
  const externalId = `tg_${chatId}_${msgId}`;
  const dateObj =
    typeof message.date === 'number' && message.date > 0
      ? new Date(message.date * 1000)
      : new Date();
  const recordedAt = dateObj.toISOString();
  const isoDate = toIsoDateLocal(dateObj);

  const rawText = String(message.text || message.caption || '').trim();
  const tags = Array.from(new Set(rawText.match(TAG_RE) || [])).slice(0, 10);
  const tagsLower = tags.map((t) => t.toLowerCase());
  const urlMatch = rawText.match(URL_RE);
  const artifactUrl = urlMatch ? urlMatch[0] : null;
  const media = detectMedia(message);
  const metrics = extractMetrics(rawText);

  const cleanText = rawText.replace(TAG_RE, '').replace(/\s+/g, ' ').trim();
  const kind = inferKind(tagsLower, rawText.toLowerCase(), metrics, artifactUrl);
  const category = inferCategory(`${rawText} ${tags.join(' ')}`);
  const proofTierHint = inferProofTierHint(media, artifactUrl, rawText);

  const defaultMediaTitle =
    media.mediaType === 'video_note'
      ? 'Видеокружок с поля (iPhone SE)'
      : media.mediaType === 'voice'
        ? 'Голосовая улика (iPhone SE)'
        : media.mediaType === 'video'
          ? 'Видео-улика (iPhone SE)'
          : media.mediaType === 'photo'
            ? 'Фото-улика (iPhone SE)'
            : 'Полевая запись (Telegram)';

  const firstLine = (cleanText.split('\n')[0] || '').trim();
  const title = (firstLine || defaultMediaTitle).slice(0, 120);
  const proofText = (rawText || defaultMediaTitle).slice(0, 1200);

  return {
    externalId,
    chatId,
    recordedAt,
    isoDate,
    kind,
    title,
    proofText,
    category,
    tagsJson: JSON.stringify(tags),
    artifactUrl,
    mediaType: media.mediaType,
    hasPhoto: media.hasPhoto,
    hasVoiceOrVideo: media.hasVoiceOrVideo,
    proofTierHint,
    minutes: metrics.minutes,
    reps: metrics.reps,
    exercise: metrics.exercise,
    sleepHours: metrics.sleepHours,
    bedtime: metrics.bedtime,
    wakeTime: metrics.wakeTime,
    weightKg: metrics.weightKg,
    grams: metrics.grams,
    calories: metrics.calories,
    protein: metrics.protein,
    fat: metrics.fat,
    carbs: metrics.carbs,
    mood: null,
    synced: 0,
    source: 'telegram_tgcloud',
  };
}

export function rowToBridgeRecord(row) {
  let tags = [];
  try {
    const parsed = JSON.parse(row.tagsJson || '[]');
    if (Array.isArray(parsed)) tags = parsed;
  } catch {
    tags = [];
  }

  const record = {
    externalId: row.externalId,
    recordedAt: row.recordedAt,
    isoDate: row.isoDate,
    kind: row.kind,
    title: row.title,
    proofText: row.proofText,
    source: row.source || 'telegram_tgcloud',
    mediaType: row.mediaType || 'text',
    proofTierHint: row.proofTierHint || 'text_note',
  };

  if (row.category) record.category = row.category;
  if (tags.length > 0) record.tags = tags;
  if (row.artifactUrl) record.artifactUrl = row.artifactUrl;
  if (row.hasPhoto) record.hasPhoto = true;
  if (row.hasVoiceOrVideo) record.hasVoiceOrVideo = true;
  if (row.minutes !== null && row.minutes !== undefined) record.minutes = row.minutes;
  if (row.reps !== null && row.reps !== undefined) record.reps = row.reps;
  if (row.exercise) record.exercise = row.exercise;
  if (row.sleepHours !== null && row.sleepHours !== undefined) record.sleepHours = row.sleepHours;
  if (row.bedtime) record.bedtime = row.bedtime;
  if (row.wakeTime) record.wakeTime = row.wakeTime;
  if (row.weightKg !== null && row.weightKg !== undefined) record.weightKg = row.weightKg;
  if (row.grams !== null && row.grams !== undefined) record.grams = row.grams;
  if (row.calories !== null && row.calories !== undefined) record.calories = row.calories;
  if (row.protein !== null && row.protein !== undefined) record.protein = row.protein;
  if (row.fat !== null && row.fat !== undefined) record.fat = row.fat;
  if (row.carbs !== null && row.carbs !== undefined) record.carbs = row.carbs;
  if (row.mood) record.mood = row.mood;

  return record;
}

export function buildBridgeEnvelope(rows) {
  return {
    schema: FIELD_BRIDGE_SCHEMA,
    source: 'telegram_tgcloud',
    exportedAt: new Date().toISOString(),
    records: rows.map(rowToBridgeRecord),
  };
}
