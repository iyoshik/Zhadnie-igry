import type {
  ActionCategory,
  ActionProofConfirmation,
  ActionProofMediaType,
  PlayerState,
  WorkoutExercisePlan,
  WorkoutProgramDay,
  WorkoutSetConfirmation,
} from '../types/rpg';
import { extractArtifactUrlFromText, normalizeArtifactUrl } from './adaptiveSteps';

export const MIN_WORKOUT_SET_INTERVAL_SECONDS = 45;

export interface TaskProofHint {
  targetType: ActionProofConfirmation['targetType'];
  primaryHashtag: string;
  altHashtags: string[];
  requiredFormat: string;
  hintText: string;
  allowedTypes: ActionProofMediaType[];
}

export const PILLAR_PROOF_CONTRACTS: Record<string, TaskProofHint> = {
  body_discipline: {
    targetType: 'pillar',
    primaryHashtag: '#столп_тело',
    altHashtags: ['#set1', '#тело'],
    requiredFormat: 'кружочек / видео подхода, фото или ссылка-артефакт',
    hintText:
      'Без подтверждения пункт не засчитывается. Отправьте кружочек/видео или фото в Telegram-бот с тегом #столп_тело (или #set1) либо прикрепите ссылку-артефакт.',
    allowedTypes: ['video_note', 'video', 'photo', 'link'],
  },
  english_it: {
    targetType: 'pillar',
    primaryHashtag: '#столп_англ',
    altHashtags: ['#english', '#en'],
    requiredFormat: 'ссылка на конспект/разговор, фото тетради или кружочек/аудио',
    hintText:
      'Без подтверждения пункт не засчитывается. Отправьте кружочек/фото конспекта в Telegram-бот с тегом #столп_англ либо прикрепите ссылку-артефакт.',
    allowedTypes: ['video_note', 'video', 'photo', 'link'],
  },
  vibe_coding: {
    targetType: 'pillar',
    primaryHashtag: '#столп_код',
    altHashtags: ['#код', '#commit'],
    requiredFormat: 'ссылка на коммит/PR/демо или скрин/видео результата',
    hintText:
      'Без подтверждения пункт не засчитывается. Прикрепите ссылку на коммит/демо либо отправьте скрин/видео в Telegram-бот с тегом #столп_код.',
    allowedTypes: ['link', 'photo', 'video', 'video_note'],
  },
  finance_income: {
    targetType: 'pillar',
    primaryHashtag: '#столп_доход',
    altHashtags: ['#продажи', '#доход'],
    requiredFormat: 'скрин/фото переписки или ссылка на оффер/сделку',
    hintText:
      'Без подтверждения пункт не засчитывается. Прикрепите ссылку на артефакт/оффер либо отправьте скрин/фото в Telegram-бот с тегом #столп_доход.',
    allowedTypes: ['photo', 'link', 'video', 'video_note'],
  },
};

export const MAIN_STEP_PROOF_CONTRACT: TaskProofHint = {
  targetType: 'main_step',
  primaryHashtag: '#главныйшаг',
  altHashtags: ['#main_step', '#главный_шаг'],
  requiredFormat: 'ссылка на артефакт (коммит/видео/документ) или фото/видео в Telegram',
  hintText:
    'Главный шаг не закрывается пустым кликом. Прикрепите ссылку-артефакт или отправьте фото/видео/ссылку в Telegram-бот с тегом #главныйшаг.',
  allowedTypes: ['link', 'photo', 'video', 'video_note'],
};

export const SCRIPT_DRAFT_PROOF_CONTRACT: TaskProofHint = {
  targetType: 'script_draft',
  primaryHashtag: '#script_draft',
  altHashtags: ['#scenario', '#сценарий'],
  requiredFormat: 'фото черновика сценария или ссылка на документ',
  hintText:
    'Черновик сценария требует доказательство: отправьте фото черновика в Telegram-бот с тегом #script_draft (или #scenario) либо прикрепите ссылку на документ.',
  allowedTypes: ['photo', 'link'],
};

export const YOUTUBE_PROOF_CONTRACT: TaskProofHint = {
  targetType: 'youtube',
  primaryHashtag: '#yt_video',
  altHashtags: ['#yt_draft', '#youtube'],
  requiredFormat: 'ссылка на YouTube/Shorts/Studio или видео/скрин под #yt_video / #yt_draft',
  hintText:
    'Задачи по YouTube не засчитываются без улики: прикрепите ссылку на видео/черновик/Studio или отправьте подтверждение в Telegram-бот с тегом #yt_video / #yt_draft.',
  allowedTypes: ['link', 'video', 'video_note', 'photo'],
};

const SCRIPT_RE = /(сценари|черновик|хук|набросок|раскадров|script)/i;
const YOUTUBE_RE = /(youtube|ютуб|shorts|шортс|ролик|монтаж|выпуск|превью|усатый|жиф)/i;

export function getProofHintForTask(params: {
  targetType?: ActionProofConfirmation['targetType'];
  targetId?: string;
  category?: ActionCategory;
  title?: string;
}): TaskProofHint {
  if (params.targetType === 'main_step') {
    return MAIN_STEP_PROOF_CONTRACT;
  }
  if (params.targetType === 'pillar' && params.targetId && PILLAR_PROOF_CONTRACTS[params.targetId]) {
    return PILLAR_PROOF_CONTRACTS[params.targetId];
  }
  const title = params.title ?? '';
  if (params.targetType === 'script_draft' || SCRIPT_RE.test(title)) {
    return SCRIPT_DRAFT_PROOF_CONTRACT;
  }
  if (params.targetType === 'youtube' || params.category === 'youtube' || YOUTUBE_RE.test(title)) {
    return YOUTUBE_PROOF_CONTRACT;
  }
  if (params.category === 'english') {
    return {
      ...PILLAR_PROOF_CONTRACTS.english_it,
      targetType: params.targetType ?? 'quest',
    };
  }
  if (params.category === 'sales_finance') {
    return {
      ...PILLAR_PROOF_CONTRACTS.finance_income,
      targetType: params.targetType ?? 'quest',
    };
  }
  if (params.category === 'strength_workout') {
    return {
      targetType: params.targetType ?? 'quest',
      primaryHashtag: '#set1',
      altHashtags: ['#set2', '#set3', '#столп_тело'],
      requiredFormat: 'кружочек/видео подхода (интервал ≥ 45 сек) или ссылка на видео',
      hintText:
        'Силовые не закрываются пустой галочкой: отправьте кружочек/видео в Telegram-бот с тегом #set1 / #set2 / #set3 (интервал ≥ 45 сек) или прикрепите ссылку-артефакт.',
      allowedTypes: ['video_note', 'video', 'link', 'photo'],
    };
  }
  return {
    targetType: params.targetType ?? 'quest',
    primaryHashtag: '#столп_тело',
    altHashtags: ['#факт', '#артефакт'],
    requiredFormat: 'ссылка-артефакт или фото/видео в Telegram с хештегом',
    hintText:
      'Для зачёта нужно подтверждение: прикрепите ссылку-артефакт или отправьте фото/кружочек в Telegram-бот с хештегом #столп_тело / #факт.',
    allowedTypes: ['video_note', 'video', 'photo', 'link'],
  };
}

/**
 * Parses the number of target sets from a WorkoutExercisePlan.targetSets string (e.g. "4", "3–4", "3 подхода").
 */
export function parseTargetSetCount(targetSets: string): number {
  const match = String(targetSets ?? '').match(/(\d+)/);
  if (!match) return 3;
  const parsed = Number(match[1]);
  if (!Number.isFinite(parsed) || parsed < 1) return 3;
  return Math.min(10, Math.max(1, Math.round(parsed)));
}

export function formatSetHashtag(setIndex: number): string {
  return `#set${Math.max(1, Math.round(setIndex))}`;
}

export interface WorkoutSetValidationResult {
  ok: boolean;
  reason?: string;
  waitSecondsRemaining?: number;
  confirmation?: WorkoutSetConfirmation;
}

/**
 * Validates and constructs a WorkoutSetConfirmation enforcing:
 * - valid proofType ('video_note' | 'video' | 'photo' | 'link') and non-empty proofRef (valid URL for 'link')
 * - no duplicate confirmation for the same (dateKey, programId, exerciseId, setIndex)
 * - strict minimum 45-second interval since the previous set confirmation on the same day
 */
export function validateWorkoutSetConfirmation(params: {
  existingConfirmations: WorkoutSetConfirmation[];
  dateKey: string;
  programId: string;
  exerciseId: string;
  setIndex: number;
  timestampIso?: string;
  proofType: ActionProofMediaType;
  proofRef: string;
  hashtag?: string;
  source?: 'telegram' | 'manual_artifact';
}): WorkoutSetValidationResult {
  const {
    existingConfirmations,
    dateKey,
    programId,
    exerciseId,
    setIndex,
    proofType,
    source = 'manual_artifact',
  } = params;

  const safeSetIndex = Math.max(1, Math.round(setIndex));
  const rawRef = (params.proofRef ?? '').trim();
  const normalizedRef =
    proofType === 'link' ? normalizeArtifactUrl(rawRef) ?? '' : rawRef;

  if (!normalizedRef) {
    return {
      ok: false,
      reason:
        proofType === 'link'
          ? `Укажите корректную ссылку на видео/артефакт для подхода ${formatSetHashtag(safeSetIndex)}.`
          : `Нужно подтверждение (кружочек/видео/фото) из Telegram-бота с тегом ${formatSetHashtag(safeSetIndex)}.`,
    };
  }

  const alreadyConfirmed = existingConfirmations.some(
    (c) =>
      c.dateKey === dateKey &&
      c.programId === programId &&
      c.exerciseId === exerciseId &&
      c.setIndex === safeSetIndex
  );
  if (alreadyConfirmed) {
    return {
      ok: false,
      reason: `Подход ${formatSetHashtag(safeSetIndex)} для этого упражнения уже подтверждён.`,
    };
  }

  const nowIso =
    params.timestampIso && Number.isFinite(Date.parse(params.timestampIso))
      ? new Date(params.timestampIso).toISOString()
      : new Date().toISOString();
  const currentMs = Date.parse(nowIso);

  // Enforce minimum 45-second interval against the latest confirmed set on this day
  const sameDaySets = existingConfirmations.filter((c) => c.dateKey === dateKey);
  let latestPrevMs = 0;
  for (const c of sameDaySets) {
    const ms = Date.parse(c.timestamp);
    if (Number.isFinite(ms) && ms <= currentMs && ms > latestPrevMs) {
      latestPrevMs = ms;
    }
  }

  if (latestPrevMs > 0) {
    const elapsedSec = Math.floor((currentMs - latestPrevMs) / 1000);
    if (elapsedSec < MIN_WORKOUT_SET_INTERVAL_SECONDS) {
      const waitSecondsRemaining = MIN_WORKOUT_SET_INTERVAL_SECONDS - elapsedSec;
      return {
        ok: false,
        waitSecondsRemaining,
        reason: `Слишком быстро между подходами: прошло ${elapsedSec} сек (минимум ${MIN_WORKOUT_SET_INTERVAL_SECONDS} сек). Подождите ещё ${waitSecondsRemaining} сек.`,
      };
    }
  }

  const cleanTag = (params.hashtag ?? '').trim() || formatSetHashtag(safeSetIndex);
  const confirmation: WorkoutSetConfirmation = {
    id: `wset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    dateKey,
    programId,
    exerciseId,
    setIndex: safeSetIndex,
    timestamp: nowIso,
    proofType,
    proofRef: normalizedRef,
    hashtag: cleanTag.startsWith('#') ? cleanTag : `#${cleanTag}`,
    source,
  };

  return { ok: true, confirmation };
}

export interface WorkoutDayConfirmationProgress {
  confirmedSets: number;
  totalSets: number;
  allConfirmed: boolean;
  byExercise: Record<
    string,
    {
      targetCount: number;
      confirmedMap: Record<number, WorkoutSetConfirmation>;
      confirmedCount: number;
    }
  >;
}

export function evaluateWorkoutDayConfirmations(
  day: WorkoutProgramDay,
  dateKey: string,
  confirmations?: WorkoutSetConfirmation[]
): WorkoutDayConfirmationProgress {
  const list = (confirmations ?? []).filter(
    (c) => c.dateKey === dateKey && c.programId === day.id
  );
  const byExercise: WorkoutDayConfirmationProgress['byExercise'] = {};
  let totalSets = 0;
  let confirmedSets = 0;

  for (const ex of day.exercises) {
    const targetCount = parseTargetSetCount(ex.targetSets);
    totalSets += targetCount;
    const confirmedMap: Record<number, WorkoutSetConfirmation> = {};
    for (const c of list) {
      if (c.exerciseId === ex.id && c.setIndex >= 1 && c.setIndex <= targetCount) {
        confirmedMap[c.setIndex] = c;
      }
    }
    const confirmedCount = Object.keys(confirmedMap).length;
    confirmedSets += confirmedCount;
    byExercise[ex.id] = { targetCount, confirmedMap, confirmedCount };
  }

  return {
    confirmedSets,
    totalSets,
    allConfirmed: totalSets > 0 && confirmedSets >= totalSets,
    byExercise,
  };
}

/**
 * Finds the next unconfirmed (programDay, exercise, setIndex) for a given dateKey.
 * Used when Telegram sends a video_note/video with #setN (or active set) without explicit exerciseId.
 */
export function resolveWorkoutSetTargetFromTags(
  state: PlayerState,
  dateKey: string,
  tags: string[],
  text: string
): { programId: string; exercise: WorkoutExercisePlan; setIndex: number; hashtag: string } | null {
  const combined = `${tags.join(' ')} ${text}`.toLowerCase();
  const explicitSetMatch = combined.match(/#set(\d{1,2})\b/i);
  const requestedSetIndex = explicitSetMatch ? Math.max(1, Number(explicitSetMatch[1])) : null;
  const isWorkoutTag =
    requestedSetIndex !== null ||
    /(#подход|#тренировка|#сет\d*|#set\b)/i.test(combined);

  if (!isWorkoutTag) return null;

  const confirmations = state.workoutSetConfirmations ?? [];
  for (const day of state.workoutProgram) {
    const prog = evaluateWorkoutDayConfirmations(day, dateKey, confirmations);
    for (const ex of day.exercises) {
      const exState = prog.byExercise[ex.id];
      if (!exState) continue;
      if (requestedSetIndex !== null && requestedSetIndex <= exState.targetCount) {
        if (!exState.confirmedMap[requestedSetIndex]) {
          return {
            programId: day.id,
            exercise: ex,
            setIndex: requestedSetIndex,
            hashtag: formatSetHashtag(requestedSetIndex),
          };
        }
      } else {
        for (let idx = 1; idx <= exState.targetCount; idx += 1) {
          if (!exState.confirmedMap[idx]) {
            return {
              programId: day.id,
              exercise: ex,
              setIndex: idx,
              hashtag: formatSetHashtag(idx),
            };
          }
        }
      }
    }
  }
  return null;
}

/**
 * Checks whether a checkable task (pillar, main_step, quest, youtube, script_draft, blackout)
 * has a valid proof artifact URL or a confirmed ActionProofConfirmation for the date.
 */
export function findVerifiedProofForTarget(
  state: PlayerState,
  params: {
    dateKey: string;
    targetType: ActionProofConfirmation['targetType'];
    targetId?: string;
    artifactUrl?: string;
    proofText?: string;
  }
): {
  verified: boolean;
  proofRef?: string;
  proofType?: ActionProofMediaType;
  hashtag?: string;
} {
  const directUrl =
    normalizeArtifactUrl(params.artifactUrl) ?? extractArtifactUrlFromText(params.proofText ?? '');
  if (directUrl) {
    return {
      verified: true,
      proofRef: directUrl,
      proofType: 'link',
    };
  }

  const confirmations = state.actionProofConfirmations ?? [];
  const matching = confirmations.find((c) => {
    if (c.dateKey !== params.dateKey) return false;
    if (params.targetId && c.targetId === params.targetId) return true;
    if (c.targetType === params.targetType && (!params.targetId || c.targetId === params.targetType)) {
      return true;
    }
    if (
      params.targetType === 'quest' &&
      (c.targetType === 'youtube' || c.targetType === 'script_draft' || c.targetType === 'pillar') &&
      params.targetId &&
      c.targetId === params.targetId
    ) {
      return true;
    }
    return false;
  });

  if (matching) {
    return {
      verified: true,
      proofRef: matching.proofRef,
      proofType: matching.proofType,
      hashtag: matching.hashtag,
    };
  }

  return { verified: false };
}

const UNICODE_TAG_RE = /#[\p{L}\p{N}_-]+/gu;

function extractNormalizedTagSet(tags: string[], text: string): Set<string> {
  const out = new Set<string>();
  for (const t of tags) {
    const clean = t.trim().toLowerCase();
    if (clean) out.add(clean.startsWith('#') ? clean : `#${clean}`);
  }
  const matches = text.toLowerCase().match(UNICODE_TAG_RE) ?? [];
  for (const m of matches) {
    out.add(m);
  }
  return out;
}

/**
 * Maps Telegram hashtags to a structured Proof-of-Action target so incoming field records
 * unlock the exact matching pillar, main step, script draft, or YouTube task.
 */
export function resolveTelegramProofTarget(
  tags: string[],
  text: string
): {
  targetType: ActionProofConfirmation['targetType'];
  targetId: string;
  hashtag: string;
  requiresPhoto?: boolean;
} | null {
  const tagSet = extractNormalizedTagSet(tags, text);
  if (tagSet.has('#главныйшаг') || tagSet.has('#главный_шаг') || tagSet.has('#main_step')) {
    return { targetType: 'main_step', targetId: 'main_step', hashtag: '#главныйшаг' };
  }
  if (tagSet.has('#столп_тело')) {
    return { targetType: 'pillar', targetId: 'body_discipline', hashtag: '#столп_тело' };
  }
  if (tagSet.has('#столп_англ')) {
    return { targetType: 'pillar', targetId: 'english_it', hashtag: '#столп_англ' };
  }
  if (tagSet.has('#столп_код')) {
    return { targetType: 'pillar', targetId: 'vibe_coding', hashtag: '#столп_код' };
  }
  if (tagSet.has('#столп_доход')) {
    return { targetType: 'pillar', targetId: 'finance_income', hashtag: '#столп_доход' };
  }
  if (tagSet.has('#script_draft') || tagSet.has('#scenario')) {
    return {
      targetType: 'script_draft',
      targetId: 'script_draft',
      hashtag: tagSet.has('#scenario') ? '#scenario' : '#script_draft',
      requiresPhoto: true,
    };
  }
  if (tagSet.has('#yt_video') || tagSet.has('#yt_draft')) {
    return {
      targetType: 'youtube',
      targetId: 'youtube',
      hashtag: tagSet.has('#yt_draft') ? '#yt_draft' : '#yt_video',
    };
  }
  return null;
}
