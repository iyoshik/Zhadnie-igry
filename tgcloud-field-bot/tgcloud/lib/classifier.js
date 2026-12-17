/**
 * Чистый JS-классификатор полевых сообщений с iPhone SE 2020 (без сторонних npm, без fs и WebAssembly).
 * Формирует записи строго в контракте zhadnie-igry.field-bridge.v1 (src/utils/fieldBridge.ts).
 */

export const FIELD_BRIDGE_SCHEMA = 'zhadnie-igry.field-bridge.v1';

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
  if (/(youtube|ютуб|усатый|жиф|shorts|шортс|ролик|монтаж|превью|сценари|#yt_video|#yt_draft|#script_draft|#scenario)/i.test(haystack)) {
    return 'youtube';
  }
  if (/(англи|english|#en\b|#столп_англ|слова|аудир|b1|a2)/i.test(haystack)) {
    return 'english';
  }
  if (/(турник|подтяг|отжим|присед|брусь|гантел|тренир|силов|планк|#set\d+|#столп_тело)/i.test(haystack)) {
    return 'strength_workout';
  }
  if (/(3\s*км|дорог|ходьб|прогулк|шаг|бег|кардио|маршрут)/i.test(haystack)) {
    return 'road_3km';
  }
  if (/(йог|растяж|мобильн|разминк|сон|восстанов)/i.test(haystack)) {
    return 'yoga_stretch';
  }
  if (/(мысл|медитац|тишин|фокус|дневник|дыхан|антисрыв)/i.test(haystack)) {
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
