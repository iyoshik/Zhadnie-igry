import type {
  ActionCategory,
  ActionProofMediaType,
  EventLogEntry,
  FoodEntry,
  GoalArtifact,
  MoodState,
  PlayerState,
  ProofTierId,
  SleepLogEntry,
  StrengthExerciseType,
  ThoughtEntry,
  WeightMeasurement,
} from '../types/rpg';
import { formatArtifactLabel, normalizeArtifactUrl } from './adaptiveSteps';
import {
  calculateActionScore,
  calculateFocusAutoC,
  calculateStrengthAutoC,
  calculateWalkingAutoC,
  clampTotalXpByLevelGates,
  computeEffectiveStats,
  evaluateSystemCascade,
  getLevelInfo,
  getRecoveryQuestProgressSummary,
  getSleepMultiplier,
  STAT_META,
} from './engine';
import {
  resolveTelegramProofTarget,
  resolveWorkoutSetTargetFromTags,
  validateWorkoutSetConfirmation,
} from './proofContract';
import {
  appendEventToLog,
  createEventId,
  findActiveLedgerEntry,
} from './eventLedger';
import { evaluateRolling7dQuotas } from './habitsAndBlindSpots';
import { getLocalDateKey } from './pillarsCalendar';
import { evaluateProofEvidence, PROOF_TIER_META } from './proofTiers';
import {
  appendQuarantineRecords,
  createQuarantineRecord,
} from './storageGuard';

export const FIELD_BRIDGE_SCHEMA_VERSION = 'zhadnie-igry.field-bridge.v1';
export const FIELD_BRIDGE_EXPORT_SCHEMA_VERSION = 'zhadnie-igry.field-bridge-export.v1';

export type FieldRecordKind =
  | 'action'
  | 'quick_fact'
  | 'artifact'
  | 'food'
  | 'sleep'
  | 'thought'
  | 'metric';

export interface FieldInboxRecord {
  externalId: string;
  recordedAt?: string;
  isoDate?: string;
  kind: FieldRecordKind;
  title: string;
  proofText: string;
  category?: ActionCategory;
  tags?: string[];
  source?: string;
  mediaType?: 'text' | 'photo' | 'voice' | 'video_note' | 'video' | 'document';
  artifactUrl?: string;
  hasPhoto?: boolean;
  hasVoiceOrVideo?: boolean;
  proofTierHint?: ProofTierId;
  // Optional structured telemetry from Telegram bot (SQLite on tgcloud)
  minutes?: number;
  reps?: number;
  exercise?: StrengthExerciseType;
  baseXp?: number;
  sleepHours?: number;
  bedtime?: string;
  wakeTime?: string;
  weightKg?: number;
  grams?: number;
  calories?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
  mood?: MoodState;
}

export interface FieldBridgeParseResult {
  records: FieldInboxRecord[];
  errors: string[];
  sourceLabel?: string;
}

export interface FieldImportItemResult {
  externalId: string;
  title: string;
  kind: FieldRecordKind;
  status: 'imported' | 'duplicate' | 'rejected';
  reason?: string;
  xpDelta: number;
  proofTier?: ProofTierId;
}

export interface FieldImportReport {
  totalReceived: number;
  importedCount: number;
  skippedDuplicates: number;
  rejectedCount: number;
  quarantinedCount: number;
  totalXpDelta: number;
  importedExternalIds: string[];
  items: FieldImportItemResult[];
}

export interface FieldBridgeContextSnapshot {
  schema: typeof FIELD_BRIDGE_EXPORT_SCHEMA_VERSION;
  exportedAt: string;
  owner: {
    name: string;
    weightKg: number;
    sleepHours: number;
    blackoutMode: boolean;
  };
  progress: {
    level: number;
    totalXp: number;
    currentLevelXp: number;
    xpForNextLevel: number;
    progressPct: number;
    gateBlocked: boolean;
    overflowXp: number;
    confirmedAverageRating: number;
    missingGateRequirements: Array<{
      id: string;
      label: string;
      current: string;
      target: string;
    }>;
  };
  contour: {
    mode: string;
    label: string;
    summary: string;
    effectiveHp: number;
    effectiveMana: number;
    effectiveSpirit: number;
    relapseMult: number;
    isStabilizing: boolean;
    synergyRampFactor: 0 | 0.5 | 1;
    cleanDaysStreak: number;
    streakDays: number;
    activePenalties: string[];
    activeBonuses: string[];
    recoveryQuest: {
      active: boolean;
      completedSteps: number;
      currentStep: number;
      anchorDaysDone: number;
      anchorDaysTarget: number;
    } | null;
  };
  bossAndGoals: {
    remainingDebtUah: number;
    monthlyIncomeUsd: number;
    monthlyIncomeGoalUsd: number;
    youtubeSubscribers: number;
    youtubeWatchHours: number;
    goalArtifactsCount: number;
  };
  rolling7dQuotas: Array<{
    id: string;
    label: string;
    current: number;
    target: number;
    met: boolean;
  }>;
  activeHabits: Array<{
    id: string;
    title: string;
    branch: string;
    completedToday: boolean;
  }>;
  syncedExternalIds: string[];
  recentEvents: Array<{
    id: string;
    isoDate?: string;
    recordedAt?: string;
    actionKey?: string;
    type: EventLogEntry['type'];
    title: string;
    xpDelta?: number;
    proofTier?: ProofTierId;
    classificationLabel?: string;
  }>;
}

const VALID_KINDS = new Set<FieldRecordKind>([
  'action',
  'quick_fact',
  'artifact',
  'food',
  'sleep',
  'thought',
  'metric',
]);

const VALID_CATEGORIES = new Set<ActionCategory>([
  'strength_workout',
  'road_3km',
  'yoga_stretch',
  'meditation_thoughts',
  'english',
  'sales_finance',
  'youtube',
]);

const VALID_PROOF_TIERS = new Set<ProofTierId>([
  'text_note',
  'log_timer',
  'photo_screen',
  'link_artifact',
  'video_voice_verified',
]);

const VALID_MOODS = new Set<MoodState>(['elevated', 'focused', 'tired', 'overloaded']);

function stableShortHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function formatEventTimestampFromIso(recordedAt?: string, isoDate?: string): string {
  if (recordedAt) {
    const dt = new Date(recordedAt);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleString('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
  }
  if (isoDate && /^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    const [, mm, dd] = isoDate.split('-');
    return `${dd}.${mm} (поле)`;
  }
  return new Date().toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function resolveIsoDateFromRecord(rec: Pick<FieldInboxRecord, 'isoDate' | 'recordedAt'>): string {
  if (rec.isoDate && /^\d{4}-\d{2}-\d{2}$/.test(rec.isoDate)) {
    return rec.isoDate;
  }
  if (rec.recordedAt) {
    const dt = new Date(rec.recordedAt);
    if (!Number.isNaN(dt.getTime())) {
      return getLocalDateKey(dt);
    }
  }
  return getLocalDateKey();
}

function inferFieldCategory(title: string, proofText: string, tags: string[]): ActionCategory {
  const haystack = `${title} ${proofText} ${tags.join(' ')}`.toLowerCase();
  if (/(youtube|ютуб|усатый|жиф|shorts|шортс|ролик|монтаж|превью|сценари)/i.test(haystack)) {
    return 'youtube';
  }
  if (/(англи|english|слова|аудир|b1|a2|урок en)/i.test(haystack)) {
    return 'english';
  }
  if (/(турник|подтяг|отжим|присед|брусь|гантел|тренир|жим|силов|планк)/i.test(haystack)) {
    return 'strength_workout';
  }
  if (/(3\s*км|дорог|ходьб|прогулк|шаг|бег|кардио|маршрут)/i.test(haystack)) {
    return 'road_3km';
  }
  if (/(йог|растяж|мобильн|спин|разминк|сон|восстанов)/i.test(haystack)) {
    return 'yoga_stretch';
  }
  if (/(мысл|медитац|тишин|фокус|дневник|разбор|дыхан|антисрыв)/i.test(haystack)) {
    return 'meditation_thoughts';
  }
  return 'sales_finance';
}

function inferFieldKind(raw: Record<string, unknown>, tags: string[], text: string): FieldRecordKind {
  if (typeof raw.kind === 'string' && VALID_KINDS.has(raw.kind as FieldRecordKind)) {
    return raw.kind as FieldRecordKind;
  }
  if (typeof raw.sleepHours === 'number' || typeof raw.sleep_hours === 'number') {
    return 'sleep';
  }
  if (typeof raw.calories === 'number' || typeof raw.protein === 'number') {
    return 'food';
  }
  if (typeof raw.weightKg === 'number' || typeof raw.weight_kg === 'number') {
    return 'metric';
  }
  const tagText = tags.join(' ').toLowerCase();
  if (/#(артефакт|artifact|ссылка|github|demo)/i.test(tagText)) {
    return 'artifact';
  }
  if (/#(мысль|thought|фокус|дневник)/i.test(tagText)) {
    return 'thought';
  }
  if (/#(быстрый|fact|факт|полевой)/i.test(tagText) || text.length < 40) {
    return 'quick_fact';
  }
  return 'action';
}

function coerceOptionalNumber(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val.replace(',', '.'));
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function normalizeRawFieldRecord(
  rawObj: unknown,
  index: number,
  defaultSource?: string
): { record?: FieldInboxRecord; error?: string } {
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) {
    return { error: `Запись #${index + 1}: ожидается JSON-объект.` };
  }
  const raw = rawObj as Record<string, unknown>;

  const rawTags = raw.tags ?? raw.tags_json;
  let parsedTagsSource: unknown = rawTags;
  if (typeof rawTags === 'string' && rawTags.trim().startsWith('[')) {
    try {
      parsedTagsSource = JSON.parse(rawTags);
    } catch {
      parsedTagsSource = rawTags;
    }
  }
  const tags: string[] = Array.isArray(parsedTagsSource)
    ? parsedTagsSource
        .map((t) => (typeof t === 'string' ? t.trim() : ''))
        .filter((t) => t.length > 0)
        .slice(0, 10)
    : typeof parsedTagsSource === 'string'
      ? parsedTagsSource
          .split(/[\s,;]+/)
          .map((t) => t.trim())
          .filter((t) => t.length > 0)
          .slice(0, 10)
      : [];

  const rawMediaType = String(raw.mediaType ?? raw.media_type ?? '').trim().toLowerCase();
  const mediaType: FieldInboxRecord['mediaType'] =
    rawMediaType === 'photo' ||
    rawMediaType === 'voice' ||
    rawMediaType === 'video_note' ||
    rawMediaType === 'video' ||
    rawMediaType === 'document' ||
    rawMediaType === 'text'
      ? rawMediaType
      : undefined;

  const hasPhoto = Boolean(
    raw.hasPhoto ?? raw.has_photo ?? raw.photo_file_id ?? (mediaType === 'photo')
  );
  const hasVoiceOrVideo = Boolean(
    raw.hasVoiceOrVideo ??
      raw.has_voice_or_video ??
      raw.has_voice ??
      raw.has_video ??
      raw.voice_file_id ??
      raw.video_note_file_id ??
      raw.video_file_id ??
      (mediaType === 'voice' || mediaType === 'video_note' || mediaType === 'video')
  );

  const proofText = String(
    raw.proofText ?? raw.proof_text ?? raw.text ?? raw.body ?? raw.caption ?? raw.note ?? ''
  ).trim();
  const titleCandidate = String(raw.title ?? raw.headline ?? raw.name ?? '').trim();
  const artifactUrlRaw = String(raw.artifactUrl ?? raw.artifact_url ?? raw.url ?? '').trim();

  if (
    !titleCandidate &&
    !proofText &&
    !artifactUrlRaw &&
    !hasPhoto &&
    !hasVoiceOrVideo &&
    coerceOptionalNumber(raw.sleepHours ?? raw.sleep_hours) === undefined &&
    coerceOptionalNumber(raw.weightKg ?? raw.weight_kg) === undefined
  ) {
    return { error: `Запись #${index + 1}: нет текста, заголовка, ссылки, медиа-улики или числового замера.` };
  }

  const kind = inferFieldKind(raw, tags, proofText || titleCandidate);
  const title =
    titleCandidate ||
    (kind === 'sleep'
      ? 'Сон (полевой лог)'
      : kind === 'food'
        ? 'Приём пищи (полевой лог)'
        : kind === 'metric'
          ? 'Замер веса (полевой лог)'
          : kind === 'artifact'
            ? 'Полевой артефакт'
            : mediaType === 'video_note'
              ? 'Видеокружок (Telegram)'
              : mediaType === 'voice'
                ? 'Голосовая улика (Telegram)'
                : hasPhoto
                  ? 'Фото-улика (Telegram)'
                  : proofText.slice(0, 68));

  const rawUnixTs = coerceOptionalNumber(raw.unix_ts ?? raw.message_date ?? raw.date);
  const recordedAt =
    typeof raw.recordedAt === 'string' && raw.recordedAt.trim()
      ? raw.recordedAt.trim()
      : typeof raw.recorded_at === 'string' && raw.recorded_at.trim()
        ? raw.recorded_at.trim()
        : typeof raw.created_at === 'string' && raw.created_at.trim()
          ? raw.created_at.trim()
          : rawUnixTs !== undefined && rawUnixTs > 1_000_000_000
            ? new Date(rawUnixTs < 10_000_000_000 ? rawUnixTs * 1000 : rawUnixTs).toISOString()
            : undefined;

  const isoDateRaw =
    typeof raw.isoDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.isoDate.trim())
      ? raw.isoDate.trim()
      : typeof raw.iso_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.iso_date.trim())
        ? raw.iso_date.trim()
        : undefined;

  const rawExtId =
    raw.externalId ?? raw.external_id ?? raw.tg_msg_id ?? raw.message_id ?? raw.id;
  const externalId =
    rawExtId !== undefined && rawExtId !== null && String(rawExtId).trim().length > 0
      ? String(rawExtId).trim().replace(/\s+/g, '_').slice(0, 80)
      : `auto_${stableShortHash(`${kind}|${isoDateRaw ?? recordedAt ?? ''}|${title}|${proofText}|${artifactUrlRaw}`)}`;

  const rawCategory = String(raw.category ?? '').trim();
  const category = VALID_CATEGORIES.has(rawCategory as ActionCategory)
    ? (rawCategory as ActionCategory)
    : undefined;

  const rawProofTier = String(raw.proofTierHint ?? raw.proof_tier ?? '').trim();
  const proofTierHint = VALID_PROOF_TIERS.has(rawProofTier as ProofTierId)
    ? (rawProofTier as ProofTierId)
    : undefined;

  const rawExercise = String(raw.exercise ?? '').trim();
  const exercise: StrengthExerciseType | undefined =
    rawExercise === 'pullups' || rawExercise === 'pushups' || rawExercise === 'squats'
      ? rawExercise
      : undefined;

  const rawMood = String(raw.mood ?? '').trim();
  const mood: MoodState | undefined = VALID_MOODS.has(rawMood as MoodState)
    ? (rawMood as MoodState)
    : undefined;

  const record: FieldInboxRecord = {
    externalId,
    ...(recordedAt ? { recordedAt } : {}),
    ...(isoDateRaw ? { isoDate: isoDateRaw } : {}),
    kind,
    title: title.slice(0, 140),
    proofText: (proofText || title).slice(0, 1200),
    ...(category ? { category } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    source:
      typeof raw.source === 'string' && raw.source.trim()
        ? raw.source.trim().slice(0, 48)
        : defaultSource ?? 'telegram_tgcloud',
    ...(mediaType ? { mediaType } : {}),
    ...(artifactUrlRaw ? { artifactUrl: artifactUrlRaw } : {}),
    ...(hasPhoto ? { hasPhoto: true } : {}),
    ...(hasVoiceOrVideo ? { hasVoiceOrVideo: true } : {}),
    ...(proofTierHint ? { proofTierHint } : {}),
    ...(coerceOptionalNumber(raw.minutes) !== undefined ? { minutes: coerceOptionalNumber(raw.minutes) } : {}),
    ...(coerceOptionalNumber(raw.reps) !== undefined ? { reps: coerceOptionalNumber(raw.reps) } : {}),
    ...(exercise ? { exercise } : {}),
    ...(coerceOptionalNumber(raw.baseXp ?? raw.base_xp) !== undefined
      ? { baseXp: coerceOptionalNumber(raw.baseXp ?? raw.base_xp) }
      : {}),
    ...(coerceOptionalNumber(raw.sleepHours ?? raw.sleep_hours) !== undefined
      ? { sleepHours: coerceOptionalNumber(raw.sleepHours ?? raw.sleep_hours) }
      : {}),
    ...(typeof (raw.bedtime ?? raw.bed_time) === 'string' ? { bedtime: String(raw.bedtime ?? raw.bed_time).trim() } : {}),
    ...(typeof (raw.wakeTime ?? raw.wake_time) === 'string' ? { wakeTime: String(raw.wakeTime ?? raw.wake_time).trim() } : {}),
    ...(coerceOptionalNumber(raw.weightKg ?? raw.weight_kg) !== undefined
      ? { weightKg: coerceOptionalNumber(raw.weightKg ?? raw.weight_kg) }
      : {}),
    ...(coerceOptionalNumber(raw.grams) !== undefined ? { grams: coerceOptionalNumber(raw.grams) } : {}),
    ...(coerceOptionalNumber(raw.calories ?? raw.kcal) !== undefined
      ? { calories: coerceOptionalNumber(raw.calories ?? raw.kcal) }
      : {}),
    ...(coerceOptionalNumber(raw.protein) !== undefined ? { protein: coerceOptionalNumber(raw.protein) } : {}),
    ...(coerceOptionalNumber(raw.fat) !== undefined ? { fat: coerceOptionalNumber(raw.fat) } : {}),
    ...(coerceOptionalNumber(raw.carbs) !== undefined ? { carbs: coerceOptionalNumber(raw.carbs) } : {}),
    ...(mood ? { mood } : {}),
  };

  return { record };
}

/**
 * Parses incoming field bridge payloads from tgcloud / Telegram bot:
 * supports JSON envelope ({ schema, records: [...] }), JSON array, single JSON object, or JSONL.
 */
export function parseFieldBridgeInput(rawText: string): FieldBridgeParseResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { records: [], errors: ['Пустой ввод — вставьте JSON/JSONL или выберите файл выгрузки.'] };
  }

  const records: FieldInboxRecord[] = [];
  const errors: string[] = [];
  let sourceLabel: string | undefined;

  const tryPushRawList = (list: unknown[], defaultSource?: string) => {
    list.forEach((item, idx) => {
      const normalized = normalizeRawFieldRecord(item, idx, defaultSource);
      if (normalized.record) {
        records.push(normalized.record);
      } else if (normalized.error) {
        errors.push(normalized.error);
      }
    });
  };

  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) {
      tryPushRawList(parsed);
      return { records, errors };
    }
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      sourceLabel = typeof obj.source === 'string' ? obj.source : undefined;
      if (Array.isArray(obj.records)) {
        tryPushRawList(obj.records, sourceLabel);
        return { records, errors, sourceLabel };
      }
      if (Array.isArray(obj.events)) {
        tryPushRawList(obj.events, sourceLabel);
        return { records, errors, sourceLabel };
      }
      // Single record object
      tryPushRawList([obj], sourceLabel);
      return { records, errors, sourceLabel };
    }
  } catch {
    // Fallback to JSONL (one JSON object per line — standard SQLite -> JSONL export from tgcloud)
    const lines = trimmed
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('//'));

    lines.forEach((line, idx) => {
      try {
        const obj = JSON.parse(line) as unknown;
        const normalized = normalizeRawFieldRecord(obj, idx);
        if (normalized.record) {
          records.push(normalized.record);
        } else if (normalized.error) {
          errors.push(`Строка ${idx + 1}: ${normalized.error}`);
        }
      } catch {
        errors.push(`Строка ${idx + 1}: некорректный JSON.`);
      }
    });
  }

  return { records, errors, sourceLabel };
}

export function buildFieldActionKey(externalId: string): string {
  return `tg_field:${externalId.trim()}`;
}

function hasFieldEventInLog(eventLog: EventLogEntry[], actionKey: string): boolean {
  if (findActiveLedgerEntry(eventLog, actionKey)) return true;
  return eventLog.some((ev) => ev?.actionKey === actionKey && !ev.isReversal);
}

/**
 * Applies validated field records from Telegram/tgcloud directly through the real RPG OS engine:
 * enforces Proof-of-Action tiers (T1..T5), cross-screen anti-farm, system cascades, and idempotent deduplication.
 */
export function applyFieldInboxRecords(
  prevState: PlayerState,
  records: FieldInboxRecord[]
): { nextState: PlayerState; report: FieldImportReport } {
  let working: PlayerState = {
    ...prevState,
    baseStats: { ...prevState.baseStats },
    resources: { ...prevState.resources },
    owner: { ...prevState.owner },
    todayCategoryCounts: { ...prevState.todayCategoryCounts },
    sleepByDate: { ...(prevState.sleepByDate ?? {}) },
    sleepLogByDate: { ...(prevState.sleepLogByDate ?? {}) },
    foodLog: [...prevState.foodLog],
    thoughts: [...prevState.thoughts],
    weightHistory: [...prevState.weightHistory],
    goalArtifacts: [...(prevState.goalArtifacts ?? [])],
    workoutSetConfirmations: [...(prevState.workoutSetConfirmations ?? [])],
    actionProofConfirmations: [...(prevState.actionProofConfirmations ?? [])],
    eventLog: [...prevState.eventLog],
    quarantine: [...(prevState.quarantine ?? [])],
  };

  const todayKey = getLocalDateKey();
  const items: FieldImportItemResult[] = [];
  const importedExternalIds: string[] = [];
  let importedCount = 0;
  let skippedDuplicates = 0;
  let rejectedCount = 0;
  let quarantinedCount = 0;
  let totalXpDelta = 0;

  const pushToQuarantine = (
    rec: FieldInboxRecord,
    category: 'duplicate_record' | 'invalid_record',
    reason: string
  ) => {
    quarantinedCount += 1;
    working.quarantine = appendQuarantineRecords(
      working.quarantine,
      createQuarantineRecord({
        source: rec.source || 'field_bridge',
        category,
        reason,
        rawPayload: rec,
        externalId: rec.externalId,
      })
    );
  };

  for (const rec of records) {
    const actionKey = buildFieldActionKey(rec.externalId);
    if (hasFieldEventInLog(working.eventLog, actionKey)) {
      skippedDuplicates += 1;
      const dupReason = `Дубль: запись уже зафиксирована в EventLog (${actionKey})`;
      pushToQuarantine(rec, 'duplicate_record', dupReason);
      items.push({
        externalId: rec.externalId,
        title: rec.title,
        kind: rec.kind,
        status: 'duplicate',
        reason: dupReason,
        xpDelta: 0,
      });
      continue;
    }

    const isoDate = resolveIsoDateFromRecord(rec);
    const recordedAt = rec.recordedAt ?? new Date().toISOString();
    const timestamp = formatEventTimestampFromIso(recordedAt, isoDate);
    const sourceBadge = rec.source || 'telegram_tgcloud';
    const tagsSuffix = rec.tags && rec.tags.length > 0 ? ` · ${rec.tags.join(' ')}` : '';
    const classificationLabel = `Полевой контур (${sourceBadge})${tagsSuffix}`;

    // 1. Sleep record
    if (rec.kind === 'sleep') {
      const hours =
        typeof rec.sleepHours === 'number'
          ? Math.max(0.5, Math.min(16, Number(rec.sleepHours.toFixed(1))))
          : null;
      if (hours === null) {
        rejectedCount += 1;
        const reason = 'Для записи сна нужно поле sleepHours (например, 7.5).';
        pushToQuarantine(rec, 'invalid_record', reason);
        items.push({
          externalId: rec.externalId,
          title: rec.title,
          kind: rec.kind,
          status: 'rejected',
          reason,
          xpDelta: 0,
        });
        continue;
      }

      const sleepMeta = getSleepMultiplier(hours);
      const windowLabel =
        rec.bedtime && rec.wakeTime ? `${rec.bedtime}–${rec.wakeTime}` : undefined;
      if (isoDate === todayKey) {
        working.owner = {
          ...working.owner,
          sleepHours: hours,
          ...(windowLabel ? { sleepWindow: windowLabel } : {}),
        };
      }
      working.sleepByDate = { ...(working.sleepByDate ?? {}), [isoDate]: hours };
      if (rec.bedtime && rec.wakeTime) {
        const entry: SleepLogEntry = {
          bedtime: rec.bedtime,
          wakeTime: rec.wakeTime,
          hours,
          recordedAt,
        };
        working.sleepLogByDate = { ...(working.sleepLogByDate ?? {}), [isoDate]: entry };
      }

      const proofEval = evaluateProofEvidence({
        proofText: rec.proofText,
        hasTimerOrStructuredLog: true,
        hasPhoto: rec.hasPhoto,
        hasVoiceInput: rec.hasVoiceOrVideo,
        minLength: 4,
      });

      working.eventLog = appendEventToLog(working.eventLog, {
        id: createEventId('ev_tg_sleep'),
        timestamp,
        isoDate,
        recordedAt,
        actionKey,
        title: `Сон (Telegram): ${hours.toFixed(1)} ч${windowLabel ? ` (${windowLabel})` : ''}`,
        detail: `${sleepMeta.label} · Множитель сна ${sleepMeta.multiplier}×`,
        proofText: rec.proofText,
        proofTier: proofEval.tier,
        proofTierMultiplier: proofEval.meta.multiplier,
        classificationLabel,
        type: 'stat',
      });

      importedCount += 1;
      importedExternalIds.push(rec.externalId);
      items.push({
        externalId: rec.externalId,
        title: rec.title,
        kind: rec.kind,
        status: 'imported',
        xpDelta: 0,
        proofTier: proofEval.tier,
      });
      continue;
    }

    // 2. Food record
    if (rec.kind === 'food') {
      const calories = Math.max(0, Math.round(rec.calories ?? 0));
      const protein = Math.max(0, Math.round(rec.protein ?? 0));
      const fat = Math.max(0, Math.round(rec.fat ?? 0));
      const carbs = Math.max(0, Math.round(rec.carbs ?? 0));
      const grams = Math.max(10, Math.round(rec.grams ?? 200));
      if (calories <= 0 && protein <= 0 && fat <= 0 && carbs <= 0) {
        rejectedCount += 1;
        const reason = 'Для питания укажите КБЖУ (calories/protein/fat/carbs > 0).';
        pushToQuarantine(rec, 'invalid_record', reason);
        items.push({
          externalId: rec.externalId,
          title: rec.title,
          kind: rec.kind,
          status: 'rejected',
          reason,
          xpDelta: 0,
        });
        continue;
      }

      const foodEntry: FoodEntry = {
        id: createEventId('fd_tg'),
        timestamp,
        isoDate,
        recordedAt,
        name: rec.title,
        grams,
        calories,
        protein,
        fat,
        carbs,
        isEstimated: true,
        coachNote: rec.proofText !== rec.title ? rec.proofText : undefined,
      };
      working.foodLog = [foodEntry, ...working.foodLog];

      const proofEval = evaluateProofEvidence({
        proofText: `${rec.proofText} ${calories} ккал Б:${protein}г`,
        hasPhoto: rec.hasPhoto,
        hasTimerOrStructuredLog: true,
        hasVoiceInput: rec.hasVoiceOrVideo,
        minLength: 4,
      });

      working.eventLog = appendEventToLog(working.eventLog, {
        id: createEventId('ev_tg_food'),
        timestamp,
        isoDate,
        recordedAt,
        actionKey,
        title: `Питание (Telegram): ${rec.title}`,
        detail: `${grams} г · ${calories} ккал · Б ${protein}г / Ж ${fat}г / У ${carbs}г`,
        proofText: rec.proofText,
        proofTier: proofEval.tier,
        proofTierMultiplier: proofEval.meta.multiplier,
        classificationLabel,
        type: 'food',
      });

      importedCount += 1;
      importedExternalIds.push(rec.externalId);
      items.push({
        externalId: rec.externalId,
        title: rec.title,
        kind: rec.kind,
        status: 'imported',
        xpDelta: 0,
        proofTier: proofEval.tier,
      });
      continue;
    }

    // 3. Body metric (weight) record
    if (rec.kind === 'metric') {
      const weightKg =
        typeof rec.weightKg === 'number'
          ? Number(Math.max(45, Math.min(140, rec.weightKg)).toFixed(1))
          : null;
      if (weightKg === null) {
        rejectedCount += 1;
        const reason = 'Для замера нужно поле weightKg (45–140 кг).';
        pushToQuarantine(rec, 'invalid_record', reason);
        items.push({
          externalId: rec.externalId,
          title: rec.title,
          kind: rec.kind,
          status: 'rejected',
          reason,
          xpDelta: 0,
        });
        continue;
      }

      if (isoDate >= todayKey) {
        working.owner = { ...working.owner, weightKg };
      }
      const wm: WeightMeasurement = {
        id: createEventId('wm_tg'),
        date: isoDate,
        weightKg,
        note: rec.proofText,
      };
      working.weightHistory = [wm, ...working.weightHistory];

      const proofEval = evaluateProofEvidence({
        proofText: `${rec.proofText} ${weightKg} кг`,
        hasPhoto: rec.hasPhoto,
        hasTimerOrStructuredLog: true,
        minLength: 4,
      });

      working.eventLog = appendEventToLog(working.eventLog, {
        id: createEventId('ev_tg_metric'),
        timestamp,
        isoDate,
        recordedAt,
        actionKey,
        title: `Замер веса (Telegram): ${weightKg.toFixed(1)} кг`,
        detail: `Добавлено в историю замеров за ${isoDate}`,
        proofText: rec.proofText,
        proofTier: proofEval.tier,
        proofTierMultiplier: proofEval.meta.multiplier,
        classificationLabel,
        type: 'stat',
      });

      importedCount += 1;
      importedExternalIds.push(rec.externalId);
      items.push({
        externalId: rec.externalId,
        title: rec.title,
        kind: rec.kind,
        status: 'imported',
        xpDelta: 0,
        proofTier: proofEval.tier,
      });
      continue;
    }

    // 4. Artifact URL record
    if (rec.kind === 'artifact') {
      const normalizedUrl =
        normalizeArtifactUrl(rec.artifactUrl) ??
        evaluateProofEvidence({ proofText: rec.proofText, minLength: 4 }).resolvedArtifactUrl;
      if (!normalizedUrl) {
        rejectedCount += 1;
        const reason = 'Для артефакта требуется валидный http(s) URL (artifactUrl или ссылка в proofText).';
        pushToQuarantine(rec, 'invalid_record', reason);
        items.push({
          externalId: rec.externalId,
          title: rec.title,
          kind: rec.kind,
          status: 'rejected',
          reason,
          xpDelta: 0,
        });
        continue;
      }

      const proofEval = evaluateProofEvidence({
        proofText: rec.proofText,
        artifactUrl: normalizedUrl,
        hasPhoto: rec.hasPhoto,
        hasVoiceInput: rec.hasVoiceOrVideo,
        minRequiredTier: 'link_artifact',
        minLength: 4,
      });

      const alreadyHasUrl = (working.goalArtifacts ?? []).some((a) => a.url === normalizedUrl);
      if (!alreadyHasUrl) {
        const artifact: GoalArtifact = {
          id: createEventId('art_tg'),
          url: normalizedUrl,
          title: rec.title || formatArtifactLabel(normalizedUrl),
          goalRef: rec.tags?.[0] ?? 'Полевой контур (Telegram)',
          dateKey: isoDate,
          timestamp,
        };
        working.goalArtifacts = [artifact, ...(working.goalArtifacts ?? [])];
      }

      const category = rec.category ?? inferFieldCategory(rec.title, rec.proofText, rec.tags ?? []);
      const score = calculateActionScore(working, 25, category, 1.0, {
        title: rec.title,
        proofText: rec.proofText,
        artifactUrl: normalizedUrl,
        hasPhoto: rec.hasPhoto,
        hasVoiceInput: rec.hasVoiceOrVideo,
      });

      const capRes = clampTotalXpByLevelGates(working.totalXp + score.finalXp, working);
      const awardedXp = Math.max(0, capRes.clampedTotalXp - working.totalXp);
      working.totalXp = capRes.clampedTotalXp;
      totalXpDelta += awardedXp;
      for (const [k, delta] of Object.entries(score.statDeltas) as [keyof PlayerState['baseStats'], number][]) {
        if (delta > 0) {
          working.baseStats[k] = Math.min(100, Number((working.baseStats[k] + delta).toFixed(2)));
        }
      }
      working.resources = {
        hp: Math.min(100, Math.max(5, Math.round(working.resources.hp + score.resourceDelta.hp))),
        mana: Math.min(100, Math.max(5, Math.round(working.resources.mana + score.resourceDelta.mana))),
        spirit: Math.min(100, Math.max(5, Math.round(working.resources.spirit + score.resourceDelta.spirit))),
      };
      if (isoDate === todayKey) {
        working.todayCategoryCounts[category] = (working.todayCategoryCounts[category] ?? 0) + 1;
      }

      working.eventLog = appendEventToLog(working.eventLog, {
        id: createEventId('ev_tg_art'),
        timestamp,
        isoDate,
        recordedAt,
        actionKey,
        semanticActionTag: score.semanticActionTag,
        title: `Артефакт (Telegram): ${rec.title}`,
        detail: `${formatArtifactLabel(normalizedUrl)} · +${score.finalXp} XP · ${score.proofTierLabel}`,
        proofText: rec.proofText,
        proofTier: score.proofTier,
        proofTierMultiplier: score.proofTierMult,
        artifactUrl: normalizedUrl,
        artifactLabel: formatArtifactLabel(normalizedUrl),
        formula: score.formulaText,
        classificationLabel,
        xpDelta: score.finalXp,
        statDeltas: score.statDeltas,
        resourceDeltas: score.resourceDelta,
        type: 'quest',
      });

      importedCount += 1;
      importedExternalIds.push(rec.externalId);
      items.push({
        externalId: rec.externalId,
        title: rec.title,
        kind: rec.kind,
        status: 'imported',
        xpDelta: score.finalXp,
        proofTier: proofEval.tier,
      });
      continue;
    }

    // 4b. Unified Telegram Proof-of-Action contract: workout set (#set1/#set2/#set3) with >= 45s interval
    const workoutTarget = resolveWorkoutSetTargetFromTags(
      working,
      isoDate,
      rec.tags ?? [],
      `${rec.title} ${rec.proofText}`
    );
    if (workoutTarget) {
      const resolvedUrl =
        normalizeArtifactUrl(rec.artifactUrl) ??
        evaluateProofEvidence({ proofText: rec.proofText, minLength: 2 }).resolvedArtifactUrl;
      const proofType: ActionProofMediaType | null =
        rec.mediaType === 'video_note'
          ? 'video_note'
          : rec.mediaType === 'video' || rec.hasVoiceOrVideo
            ? 'video'
            : rec.mediaType === 'photo' || rec.hasPhoto
              ? 'photo'
              : resolvedUrl
                ? 'link'
                : null;
      const proofRef =
        resolvedUrl ||
        (proofType ? `tg:${rec.externalId}` : '');

      if (!proofType || !proofRef) {
        rejectedCount += 1;
        const reason = `Подход ${workoutTarget.hashtag} требует видеокружок/видео (или ссылку/фото) в Telegram-боте.`;
        pushToQuarantine(rec, 'invalid_record', reason);
        items.push({
          externalId: rec.externalId,
          title: rec.title,
          kind: rec.kind,
          status: 'rejected',
          reason,
          xpDelta: 0,
        });
        continue;
      }

      const setValidation = validateWorkoutSetConfirmation({
        existingConfirmations: working.workoutSetConfirmations ?? [],
        dateKey: isoDate,
        programId: workoutTarget.programId,
        exerciseId: workoutTarget.exercise.id,
        setIndex: workoutTarget.setIndex,
        timestampIso: recordedAt,
        proofType,
        proofRef,
        hashtag: workoutTarget.hashtag,
        source: 'telegram',
      });

      if (!setValidation.ok || !setValidation.confirmation) {
        rejectedCount += 1;
        const reason = setValidation.reason ?? 'Подход отклонён проверкой тайминга/улики.';
        pushToQuarantine(rec, 'invalid_record', reason);
        items.push({
          externalId: rec.externalId,
          title: rec.title,
          kind: rec.kind,
          status: 'rejected',
          reason,
          xpDelta: 0,
        });
        continue;
      }

      working.workoutSetConfirmations = [
        setValidation.confirmation,
        ...(working.workoutSetConfirmations ?? []),
      ].slice(0, 200);

      working.eventLog = appendEventToLog(working.eventLog, {
        id: createEventId('ev_tg_set'),
        timestamp,
        isoDate,
        recordedAt,
        actionKey,
        title: `Подход подтверждён (${workoutTarget.hashtag}): ${workoutTarget.exercise.name}`,
        detail: `Улика: ${proofType} (${proofRef}) · интервал ≥ 45 сек соблюдён`,
        proofText: rec.proofText,
        proofTier: proofType === 'video_note' || proofType === 'video' ? 'video_voice_verified' : proofType === 'link' ? 'link_artifact' : 'photo_screen',
        classificationLabel,
        type: 'stat',
      });

      importedCount += 1;
      importedExternalIds.push(rec.externalId);
      items.push({
        externalId: rec.externalId,
        title: `${workoutTarget.exercise.name} ${workoutTarget.hashtag}`,
        kind: rec.kind,
        status: 'imported',
        xpDelta: 0,
        proofTier: proofType === 'video_note' || proofType === 'video' ? 'video_voice_verified' : 'photo_screen',
      });
      continue;
    }

    // 4c. Unified Telegram Proof-of-Action target tags (#главныйшаг, #столп_*, #script_draft, #yt_video, #yt_draft)
    const proofTarget = resolveTelegramProofTarget(rec.tags ?? [], `${rec.title} ${rec.proofText}`);
    if (proofTarget) {
      const resolvedUrl =
        normalizeArtifactUrl(rec.artifactUrl) ??
        evaluateProofEvidence({ proofText: rec.proofText, minLength: 2 }).resolvedArtifactUrl;
      const proofType: ActionProofMediaType | null =
        rec.mediaType === 'video_note'
          ? 'video_note'
          : rec.mediaType === 'video' || rec.hasVoiceOrVideo
            ? 'video'
            : rec.mediaType === 'photo' || rec.hasPhoto
              ? 'photo'
              : resolvedUrl
                ? 'link'
                : null;
      if (!proofType || (proofTarget.requiresPhoto && proofType !== 'photo' && proofType !== 'link')) {
        rejectedCount += 1;
        const reason = proofTarget.requiresPhoto
          ? `Тег ${proofTarget.hashtag} требует фото черновика или ссылку на документ.`
          : `Тег ${proofTarget.hashtag} требует медиа-улику (фото/видео/кружочек) или ссылку-артефакт.`;
        pushToQuarantine(rec, 'invalid_record', reason);
        items.push({
          externalId: rec.externalId,
          title: rec.title,
          kind: rec.kind,
          status: 'rejected',
          reason,
          xpDelta: 0,
        });
        continue;
      }

      const proofRef = resolvedUrl || `tg:${rec.externalId}`;
      working.actionProofConfirmations = [
        {
          id: createEventId('ap_tg'),
          dateKey: isoDate,
          targetType: proofTarget.targetType,
          targetId: proofTarget.targetId,
          timestamp: recordedAt,
          proofType,
          proofRef,
          hashtag: proofTarget.hashtag,
          source: 'telegram' as const,
        },
        ...(working.actionProofConfirmations ?? []),
      ].slice(0, 200);

      if (resolvedUrl && proofTarget.targetType === 'pillar') {
        working.pillarArtifactsByDate = {
          ...(working.pillarArtifactsByDate ?? {}),
          [isoDate]: {
            ...(working.pillarArtifactsByDate?.[isoDate] ?? {}),
            [proofTarget.targetId]: resolvedUrl,
          },
        };
      }
    }

    // 5. Action / Quick fact / Thought — full Proof-of-Action + Anti-Farm + Cascade math
    const proofEval = evaluateProofEvidence({
      proofText: rec.proofText,
      artifactUrl: rec.artifactUrl,
      hasPhoto: rec.hasPhoto,
      hasTimerOrStructuredLog:
        typeof rec.minutes === 'number' || typeof rec.reps === 'number',
      hasVoiceInput: rec.hasVoiceOrVideo,
      minLength: rec.kind === 'thought' ? 10 : 12,
    });

    if (!proofEval.meetsRequirement) {
      rejectedCount += 1;
      const reason = proofEval.rejectionReason ?? 'Не пройдена проверка доказательства.';
      pushToQuarantine(rec, 'invalid_record', reason);
      items.push({
        externalId: rec.externalId,
        title: rec.title,
        kind: rec.kind,
        status: 'rejected',
        reason,
        xpDelta: 0,
        proofTier: proofEval.tier,
      });
      continue;
    }

    const effectiveTier: ProofTierId =
      rec.proofTierHint &&
      PROOF_TIER_META[rec.proofTierHint].rank > PROOF_TIER_META[proofEval.tier].rank
        ? rec.proofTierHint
        : proofEval.tier;

    const category: ActionCategory =
      rec.kind === 'thought'
        ? 'meditation_thoughts'
        : rec.category ?? inferFieldCategory(rec.title, rec.proofText, rec.tags ?? []);

    // Derive Auto-Difficulty C honestly from structured reps/minutes if present
    let difficultyC = rec.kind === 'quick_fact' ? 0.85 : 1.0;
    if (typeof rec.reps === 'number' && rec.reps > 0) {
      const auto = calculateStrengthAutoC(rec.reps, working.benchmarks, rec.exercise ?? 'pushups');
      difficultyC = Math.max(0.8, auto.c);
    } else if (typeof rec.minutes === 'number' && rec.minutes > 0) {
      const auto =
        category === 'road_3km'
          ? calculateWalkingAutoC(rec.minutes)
          : calculateFocusAutoC(rec.minutes);
      difficultyC = Math.max(0.8, auto.c);
    }

    const rawBaseXp =
      typeof rec.baseXp === 'number' && rec.baseXp > 0
        ? Math.min(60, Math.max(8, Math.round(rec.baseXp)))
        : rec.kind === 'thought'
          ? 18
          : rec.kind === 'quick_fact'
            ? 20
            : 30;

    const score = calculateActionScore(working, rawBaseXp, category, difficultyC, {
      title: rec.title,
      proofText: rec.proofText,
      artifactUrl: proofEval.resolvedArtifactUrl,
      hasPhoto: rec.hasPhoto,
      hasTimerOrStructuredLog: typeof rec.minutes === 'number' || typeof rec.reps === 'number',
      hasVoiceInput: rec.hasVoiceOrVideo,
      proofTierOverride: effectiveTier,
    });

    const capRes = clampTotalXpByLevelGates(working.totalXp + score.finalXp, working);
    const awardedXp = Math.max(0, capRes.clampedTotalXp - working.totalXp);
    working.totalXp = capRes.clampedTotalXp;
    totalXpDelta += awardedXp;

    for (const [k, delta] of Object.entries(score.statDeltas) as [keyof PlayerState['baseStats'], number][]) {
      if (delta > 0) {
        working.baseStats[k] = Math.min(100, Number((working.baseStats[k] + delta).toFixed(2)));
      }
    }

    working.resources = {
      hp: Math.min(100, Math.max(5, Math.round(working.resources.hp + score.resourceDelta.hp))),
      mana: Math.min(100, Math.max(5, Math.round(working.resources.mana + score.resourceDelta.mana))),
      spirit: Math.min(100, Math.max(5, Math.round(working.resources.spirit + score.resourceDelta.spirit))),
    };

    if (isoDate === todayKey) {
      working.todayCategoryCounts[category] = (working.todayCategoryCounts[category] ?? 0) + 1;
      if (category === 'road_3km' && typeof rec.minutes === 'number' && rec.minutes > 0) {
        working.todayWalkingMinutes = Math.round(working.todayWalkingMinutes + rec.minutes);
      }
    }

    if (rec.kind === 'thought') {
      const thoughtEntry: ThoughtEntry = {
        id: createEventId('th_tg'),
        timestamp,
        mood: rec.mood ?? 'focused',
        text: rec.proofText,
        xpEarned: score.finalXp,
      };
      working.thoughts = [thoughtEntry, ...working.thoughts];
    }

    if (proofEval.resolvedArtifactUrl) {
      const alreadyHasUrl = (working.goalArtifacts ?? []).some(
        (a) => a.url === proofEval.resolvedArtifactUrl
      );
      if (!alreadyHasUrl) {
        working.goalArtifacts = [
          {
            id: createEventId('art_tg'),
            url: proofEval.resolvedArtifactUrl,
            title: rec.title,
            goalRef: rec.tags?.[0] ?? 'Полевой контур (Telegram)',
            dateKey: isoDate,
            timestamp,
          },
          ...(working.goalArtifacts ?? []),
        ];
      }
    }

    const statSummary = (Object.entries(score.statDeltas) as [keyof PlayerState['baseStats'], number][])
      .filter(([, v]) => v > 0)
      .map(([k, v]) => `${STAT_META[k].short} +${v}`)
      .join(', ');

    working.eventLog = appendEventToLog(working.eventLog, {
      id: createEventId('ev_tg'),
      timestamp,
      isoDate,
      recordedAt,
      actionKey,
      semanticActionTag: score.semanticActionTag,
      title: rec.title,
      detail: `+${score.finalXp} XP${statSummary ? ` · ${statSummary}` : ''} · ${score.proofTierLabel} · ${score.antiFarmSummary}`,
      proofText: rec.proofText,
      proofTier: score.proofTier,
      proofTierMultiplier: score.proofTierMult,
      ...(proofEval.resolvedArtifactUrl
        ? {
            artifactUrl: proofEval.resolvedArtifactUrl,
            artifactLabel: formatArtifactLabel(proofEval.resolvedArtifactUrl),
          }
        : {}),
      formula: score.formulaText,
      classificationLabel,
      xpDelta: score.finalXp,
      statDeltas: score.statDeltas,
      resourceDeltas: score.resourceDelta,
      type:
        rec.kind === 'thought'
          ? 'thought'
          : rec.kind === 'quick_fact'
            ? 'quick_action'
            : 'quest',
    });

    importedCount += 1;
    importedExternalIds.push(rec.externalId);
    items.push({
      externalId: rec.externalId,
      title: rec.title,
      kind: rec.kind,
      status: 'imported',
      xpDelta: score.finalXp,
      proofTier: score.proofTier,
    });
  }

  if (importedCount > 0 || quarantinedCount > 0) {
    working.lastSavedAt = new Date().toISOString();
  }

  return {
    nextState: working,
    report: {
      totalReceived: records.length,
      importedCount,
      skippedDuplicates,
      rejectedCount,
      quarantinedCount,
      totalXpDelta,
      importedExternalIds,
      items,
    },
  };
}

/**
 * Exports a compact live RPG OS context snapshot for the Telegram bot on tgcloud
 * so the field remote sees real Level Gates, cascade contour, active habits, and synced IDs.
 */
export function buildFieldBridgeExportSnapshot(state: PlayerState): FieldBridgeContextSnapshot {
  const levelInfo = getLevelInfo(state.totalXp, state);
  const cascade = evaluateSystemCascade(state);
  const effective = computeEffectiveStats(state);
  const quotas = evaluateRolling7dQuotas(state);
  const todayKey = getLocalDateKey();

  const activeRelapse = state.relapseControl?.history?.find(
    (r) => r.id === state.relapseControl.activeRelapseId && !r.resolved
  );
  const recoverySummary = activeRelapse ? getRecoveryQuestProgressSummary(activeRelapse) : null;

  const syncedExternalIds: string[] = [];
  for (const ev of state.eventLog) {
    if (typeof ev.actionKey === 'string' && ev.actionKey.startsWith('tg_field:') && !ev.isReversal) {
      syncedExternalIds.push(ev.actionKey.slice('tg_field:'.length));
      if (syncedExternalIds.length >= 200) break;
    }
  }

  const remainingDebtUah = state.finance.debts.reduce(
    (sum, d) => sum + Math.max(0, d.remaining),
    0
  );

  return {
    schema: FIELD_BRIDGE_EXPORT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    owner: {
      name: state.owner.name,
      weightKg: state.owner.weightKg,
      sleepHours: state.owner.sleepHours,
      blackoutMode: Boolean(state.owner.blackoutMode),
    },
    progress: {
      level: levelInfo.level,
      totalXp: state.totalXp,
      currentLevelXp: levelInfo.currentLevelXp,
      xpForNextLevel: levelInfo.xpForNextLevel,
      progressPct: levelInfo.progressPct,
      gateBlocked: levelInfo.gateBlocked,
      overflowXp: levelInfo.overflowXp,
      confirmedAverageRating: effective.confirmedAverageRating,
      missingGateRequirements: (levelInfo.nextLevelGate?.missingRequirements ?? []).map((r) => ({
        id: r.id,
        label: r.label,
        current: r.currentText,
        target: r.targetText,
      })),
    },
    contour: {
      mode: cascade.contourMode,
      label: cascade.contourLabel,
      summary: cascade.contourSummary,
      effectiveHp: cascade.effectiveHp,
      effectiveMana: cascade.effectiveMana,
      effectiveSpirit: cascade.effectiveSpirit,
      relapseMult: cascade.relapseMult,
      isStabilizing: cascade.isStabilizing,
      synergyRampFactor: cascade.synergyRampFactor,
      cleanDaysStreak: state.relapseControl.cleanDaysStreak,
      streakDays: state.streakDays,
      activePenalties: cascade.activePenalties,
      activeBonuses: cascade.activeBonuses,
      recoveryQuest: recoverySummary
        ? {
            active: true,
            completedSteps: recoverySummary.completedSteps,
            currentStep: recoverySummary.currentStep,
            anchorDaysDone: recoverySummary.anchorDaysDone,
            anchorDaysTarget: recoverySummary.anchorDaysTarget,
          }
        : null,
    },
    bossAndGoals: {
      remainingDebtUah,
      monthlyIncomeUsd: state.finance.monthlyIncomeUsd,
      monthlyIncomeGoalUsd: state.finance.monthlyIncomeGoalUsd,
      youtubeSubscribers: state.youtube.subscribers,
      youtubeWatchHours: state.youtube.watchHours,
      goalArtifactsCount: (state.goalArtifacts ?? []).length,
    },
    rolling7dQuotas: quotas.map((q) => ({
      id: q.id,
      label: q.label,
      current: q.activeDays7d,
      target: q.targetDays7d,
      met: q.passed,
    })),
    activeHabits: (state.habits ?? [])
      .filter((h) => h.status === 'active')
      .map((h) => ({
        id: h.id,
        title: h.title,
        branch: h.branch,
        completedToday: (h.completedDates ?? []).includes(todayKey),
      })),
    syncedExternalIds,
    recentEvents: state.eventLog.slice(0, 50).map((ev) => ({
      id: ev.id,
      isoDate: ev.isoDate,
      recordedAt: ev.recordedAt,
      actionKey: ev.actionKey,
      type: ev.type,
      title: ev.title,
      xpDelta: ev.xpDelta,
      proofTier: ev.proofTier,
      classificationLabel: ev.classificationLabel,
    })),
  };
}

export const FIELD_SQLITE_EXPORT_SNIPPET = `# Вариант 1 — Telegram Serverless (tgcloud, шаблон в ./tgcloud-field-bot/):
# В боте с iPhone SE отправь команду /export -> скопируй JSON-блок сюда
# или вызови endpoint exportFieldEvents (формат ${FIELD_BRIDGE_SCHEMA_VERSION}).

# Вариант 2 — Прямой экспорт из локальной SQLite в JSON:
sqlite3 -json tgcloud.db "SELECT
  external_id AS externalId,
  recorded_at AS recordedAt,
  kind,
  title,
  proof_text AS proofText,
  category,
  tags_json AS tags,
  artifact_url AS artifactUrl,
  media_type AS mediaType,
  has_photo AS hasPhoto,
  has_voice_or_video AS hasVoiceOrVideo,
  proof_tier_hint AS proofTierHint,
  minutes,
  reps,
  sleep_hours AS sleepHours,
  weight_kg AS weightKg,
  'telegram_tgcloud' AS source
FROM field_events WHERE synced = 0 ORDER BY id ASC;" > tgcloud_export.json

# Отправка JSON или JSONL напрямую в локальный буфер Zhadnie-igry:
# curl -X POST http://localhost:3000/api/field/inbox \\
#   -H "Content-Type: application/json" --data @tgcloud_export.json`;
