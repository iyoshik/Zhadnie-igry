import type {
  BookItem,
  EventLogEntry,
  PlayerState,
  Quest,
  SleepLogEntry,
} from '../types/rpg';
import { resolveBookStatus } from './engine';
import type { DailyPillarItem } from './pillarsCalendar';

// ---------- Artifact URL Helpers ----------

export function normalizeArtifactUrl(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  let trimmed = raw.trim();
  if (!trimmed) return undefined;

  // Strip surrounding angle brackets or trailing punctuation often copied with URLs
  trimmed = trimmed.replace(/^[<("']+/, '').replace(/[>)"'.,;]+$/, '').trim();
  if (!trimmed) return undefined;

  // Allow common bare domains without protocol (github.com/..., docs.google.com/..., notion.so/..., youtu.be/...)
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    if (
      /^(www\.|github\.com|gitlab\.com|docs\.google\.com|drive\.google\.com|notion\.so|figma\.com|youtube\.com|youtu\.be|t\.me)\//i.test(
        trimmed
      )
    ) {
      trimmed = `https://${trimmed}`;
    } else {
      return undefined;
    }
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined;
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function extractArtifactUrlFromText(text?: string | null): string | undefined {
  if (!text || typeof text !== 'string') return undefined;
  const match = text.match(/https?:\/\/[^\s<>()]+/i);
  if (match) {
    return normalizeArtifactUrl(match[0]);
  }
  const bareMatch = text.match(
    /\b(?:github\.com|gitlab\.com|docs\.google\.com|drive\.google\.com|notion\.so|youtu\.be|youtube\.com)\/[^\s<>()]+/i
  );
  if (bareMatch) {
    return normalizeArtifactUrl(bareMatch[0]);
  }
  return undefined;
}

export function formatArtifactLabel(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, '');
    const path = parsed.pathname.replace(/\/+$/, '');
    if (!path || path === '/') {
      return host;
    }
    const shortPath = path.length > 26 ? `${path.slice(0, 24)}…` : path;
    return `${host}${shortPath}`;
  } catch {
    return url.length > 34 ? `${url.slice(0, 32)}…` : url;
  }
}

// ---------- Sleep Time Calculation Helpers ----------

export const DEFAULT_BEDTIME = '23:30';
export const DEFAULT_WAKETIME = '07:30';

export function isValidTimeHHMM(value?: string | null): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):([0-5]\d)$/.test(value.trim());
}

export function parseTimeToMinutes(hhmm: string): number | null {
  if (!isValidTimeHHMM(hhmm)) return null;
  const [hh, mm] = hhmm.trim().split(':').map(Number);
  return hh * 60 + mm;
}

export function minutesToTimeHHMM(totalMinutes: number): string {
  const normalized = ((Math.round(totalMinutes) % (24 * 60)) + 24 * 60) % (24 * 60);
  const hh = String(Math.floor(normalized / 60)).padStart(2, '0');
  const mm = String(normalized % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export interface SleepCalculationResult {
  bedtime: string;
  wakeTime: string;
  minutes: number;
  hours: number;
  crossedMidnight: boolean;
  formattedDuration: string;
  windowLabel: string;
  valid: boolean;
  error?: string;
}

export function formatSleepDurationMinutes(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h} ч ${String(m).padStart(2, '0')} мин`;
}

export function calculateSleepDuration(
  bedtime: string,
  wakeTime: string
): SleepCalculationResult {
  const bedMin = parseTimeToMinutes(bedtime);
  const wakeMin = parseTimeToMinutes(wakeTime);

  if (bedMin === null || wakeMin === null) {
    return {
      bedtime,
      wakeTime,
      minutes: 0,
      hours: 0,
      crossedMidnight: false,
      formattedDuration: '0 ч 00 мин',
      windowLabel: `${bedtime} → ${wakeTime}`,
      valid: false,
      error: 'Укажите корректное время отбоя и пробуждения (ЧЧ:ММ).',
    };
  }

  if (bedMin === wakeMin) {
    return {
      bedtime,
      wakeTime,
      minutes: 0,
      hours: 0,
      crossedMidnight: false,
      formattedDuration: '0 ч 00 мин',
      windowLabel: `${bedtime} → ${wakeTime}`,
      valid: false,
      error: 'Время отхода ко сну и пробуждения совпадает — уточните интервал.',
    };
  }

  const crossedMidnight = bedMin > wakeMin;
  const diffMinutes = crossedMidnight ? 24 * 60 - bedMin + wakeMin : wakeMin - bedMin;
  const exactHours = Number((diffMinutes / 60).toFixed(1));

  if (diffMinutes < 30 || exactHours > 16) {
    return {
      bedtime,
      wakeTime,
      minutes: diffMinutes,
      hours: exactHours,
      crossedMidnight,
      formattedDuration: formatSleepDurationMinutes(diffMinutes),
      windowLabel: `${bedtime} → ${wakeTime}`,
      valid: false,
      error:
        diffMinutes < 30
          ? 'Длительность сна меньше 30 мин — проверьте время отбоя и подъёма.'
          : 'Длительность сна больше 16 ч — проверьте, не перепутаны ли поля «Лёг спать» и «Проснулся».',
    };
  }

  return {
    bedtime,
    wakeTime,
    minutes: diffMinutes,
    hours: exactHours,
    crossedMidnight,
    formattedDuration: formatSleepDurationMinutes(diffMinutes),
    windowLabel: `${bedtime} → ${wakeTime}`,
    valid: true,
  };
}

export function inferSleepTimesFromFallback(
  sleepHours: number,
  sleepWindow?: string,
  savedEntry?: SleepLogEntry | null
): { bedtime: string; wakeTime: string } {
  if (savedEntry && isValidTimeHHMM(savedEntry.bedtime) && isValidTimeHHMM(savedEntry.wakeTime)) {
    return { bedtime: savedEntry.bedtime, wakeTime: savedEntry.wakeTime };
  }
  if (typeof sleepWindow === 'string') {
    const exactMatch = sleepWindow.match(/([01]\d|2[0-3]):([0-5]\d)\s*(?:→|->|—|-)\s*([01]\d|2[0-3]):([0-5]\d)/);
    if (exactMatch) {
      return {
        bedtime: `${exactMatch[1]}:${exactMatch[2]}`,
        wakeTime: `${exactMatch[3]}:${exactMatch[4]}`,
      };
    }
  }
  const safeHours =
    Number.isFinite(sleepHours) && sleepHours >= 1 && sleepHours <= 14 ? sleepHours : 8.0;
  const bedMin = parseTimeToMinutes(DEFAULT_BEDTIME) ?? 23 * 60 + 30;
  const wakeMin = bedMin + Math.round(safeHours * 60);
  return {
    bedtime: DEFAULT_BEDTIME,
    wakeTime: minutesToTimeHHMM(wakeMin),
  };
}

// ---------- Adaptive 4 Pillars & Morning Steps Engine ----------

export interface PillarStepCandidate {
  id: string;
  text: string;
  reason: string;
  goalRef: string;
  microVersion?: string;
  stalling?: boolean;
}

export interface ResolvedPillarStep {
  pillarId: DailyPillarItem['id'];
  text: string;
  baseText: string;
  reason: string;
  goalRef: string;
  microVersion?: string;
  isMicroMode: boolean;
  isCustomOverride: boolean;
  stalling: boolean;
  variantIndex: number;
  totalVariants: number;
}

export interface ResolvedMainStepRecommendation {
  text: string;
  reason: string;
  goalRef: string;
  variantIndex: number;
  totalVariants: number;
}

function hashDateString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function getPreviousDateKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(y, m - 1, d - 1);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function normalizeStepTextForCompare(text: string): string {
  return text.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

function getYesterdayPillarDoneText(
  eventLog: EventLogEntry[],
  yesterdayKey: string,
  pillarId: DailyPillarItem['id']
): string | null {
  const markers: Record<DailyPillarItem['id'], string[]> = {
    body_discipline: ['07:30', 'тело'],
    english_it: ['10:00', 'английский'],
    vibe_coding: ['12:00', 'вайб-кодинг'],
    finance_income: ['15:00', 'финансы'],
  };
  const keys = markers[pillarId];
  for (const ev of eventLog) {
    if (ev.isoDate !== yesterdayKey) continue;
    if (ev.type !== 'pillar_completion' && !(ev.title ?? '').includes('Столп')) continue;
    const titleLower = (ev.title ?? '').toLowerCase();
    if (titleLower.includes('снята отметка')) continue;
    if (keys.some((k) => titleLower.includes(k))) {
      return `${ev.detail ?? ''} ${ev.proofText ?? ''}`;
    }
  }
  return null;
}

function isCandidateRepeatedYesterday(
  candidateText: string,
  yesterdayDoneText: string | null
): boolean {
  if (!yesterdayDoneText) return false;
  const hay = normalizeStepTextForCompare(yesterdayDoneText);
  const needle = normalizeStepTextForCompare(candidateText);
  if (hay.includes(needle)) return true;
  // Compare core prefix (first 24 chars) to prevent near-identical phrasing back-to-back
  const prefix = needle.slice(0, 24);
  return prefix.length >= 16 && hay.includes(prefix);
}

function pickOpenQuestByCategories(
  quests: Quest[],
  categories: Quest['category'][]
): { open: Quest[]; completedToday: Quest[] } {
  const matching = quests.filter((q) => categories.includes(q.category));
  return {
    open: matching.filter((q) => !q.completedToday),
    completedToday: matching.filter((q) => q.completedToday),
  };
}

function buildBodyCandidates(
  state: PlayerState,
  dateKey: string,
  yesterdayKey: string
): PillarStepCandidate[] {
  const candidates: PillarStepCandidate[] = [];
  const { pullups, pullupsGoal, pushups, squats60s } = state.benchmarks;
  const lowSleep = state.owner.sleepHours < 6.5;
  const yesterdayCompleted = Boolean(state.dailyPillarsByDate?.[yesterdayKey]?.body_discipline);
  const activeRelapse = state.relapseControl.debuffActive
    ? state.relapseControl.history.find(
        (r) => r.id === state.relapseControl.activeRelapseId && !r.resolved
      )
    : undefined;

  const bodyQuests = pickOpenQuestByCategories(state.quests, [
    'strength_workout',
    'road_3km',
    'yoga_stretch',
  ]);
  const stallingQuest = bodyQuests.open.find((q) => q.completedCount === 0);
  const lastWorkoutId = state.workoutHistory[0]?.programId;
  const nextProgramDay =
    state.workoutProgram.find((d) => d.id !== lastWorkoutId) ?? state.workoutProgram[0];

  if (activeRelapse) {
    candidates.push({
      id: 'body_relapse_anchor',
      text: `Возврат в ритм: ${activeRelapse.recoveryQuest.slice(0, 72)}`,
      reason: `Активен дебафф срыва (${state.relapseControl.penaltyMultiplier.toFixed(2)}×) — закрываем квест возврата`,
      goalRef: 'Анти-срыв',
      microVersion: '10 мин без телефона: стакан воды + прогулка или дыхание 4-2-6, чтобы вернуть контроль',
      stalling: true,
    });
  }

  if (lowSleep) {
    candidates.push({
      id: 'body_low_sleep_mobility',
      text: 'Суставная разминка 7 мин + активный вис 2×20с + 10 мин лёгкой растяжки спины',
      reason: `Сон ${state.owner.sleepHours.toFixed(1)} ч (< 6.5 ч) — бережный запуск без перегруза ЦНС`,
      goalRef: 'Восстановление и режим',
      microVersion: '5 мин разминки шеи/плеч + стакан воды, без форсирования силовых',
    });
  }

  if (pullups < pullupsGoal) {
    candidates.push({
      id: 'body_pullups_progress',
      text: 'Активный вис 3×25с + 3 подхода негативных подтягиваний (спуск 5с)',
      reason: `Цель «0 → ${pullupsGoal} подтягиваний» (сейчас ${pullups}/${pullupsGoal})`,
      goalRef: `Подтягивания ${pullups}/${pullupsGoal}`,
      microVersion: '1 подход активного виса 25с + 2 негативных подтягивания дома',
      stalling: !yesterdayCompleted && pullups === 0,
    });
  }

  if (stallingQuest) {
    candidates.push({
      id: `body_open_quest_${stallingQuest.id}`,
      text: `${stallingQuest.title} (рабочий минимум 15–20 мин)`,
      reason: `Незакрытый квест без стартового прогресса — сдвигаем с нуля`,
      goalRef: stallingQuest.tag || 'Квест дня',
      microVersion: `Упрощённый старт (7 мин) по задаче «${stallingQuest.title.slice(0, 46)}»`,
      stalling: true,
    });
  }

  if (state.todayWalkingMinutes < 20) {
    candidates.push({
      id: 'body_morning_walk',
      text: 'Бодрая утренняя ходьба 20–25 мин + разминка плеч (старт DEC-8)',
      reason:
        state.todayWalkingMinutes === 0
          ? 'Ходьба DEC-8 сегодня 0 мин — набираем базовый объём с утра'
          : `Ходьба сегодня ${state.todayWalkingMinutes} мин — добираем порог 20+ мин`,
      goalRef: 'Дорога 3 км / DEC-8',
      microVersion: '12 мин спокойной прогулки на свежем воздухе без ленты в телефоне',
    });
  }

  if (nextProgramDay) {
    const firstEx = nextProgramDay.exercises[0];
    const secondEx = nextProgramDay.exercises[1];
    const summary = [firstEx?.name, secondEx?.name].filter(Boolean).join(' + ');
    candidates.push({
      id: `body_prog_${nextProgramDay.id}`,
      text: summary
        ? `${nextProgramDay.title.split('·')[0].trim()}: ${summary.slice(0, 74)}`
        : `${nextProgramDay.title} (базовый круг 20 мин)`,
      reason: lastWorkoutId
        ? 'Ротация по программе тренера после прошлой тренировки'
        : 'Стартовый блок из программы «Личный тренер»',
      goalRef: 'Программа тренера',
      microVersion: firstEx
        ? `Микро-блок 8 мин: только «${firstEx.name}» (${firstEx.targetSets}×${firstEx.targetReps})`
        : '10 мин базовой разминки с резинкой №4/5',
    });
  }

  const targetPushups = Math.max(8, Math.min(25, pushups + 2));
  candidates.push({
    id: 'body_pushups_squats_base',
    text: `Разминка 5 мин + 2 подхода отжиманий (цель ${targetPushups}) + ${Math.max(20, Math.min(35, squats60s))} приседаний`,
    reason: `Подтягиваем личную базу (отж. ${pushups}, присед. ${squats60s}) с фиксацией факта`,
    goalRef: 'База тела',
    microVersion: `1 спокойный подход: ${Math.max(6, Math.round(pushups * 0.7))} отжиманий + 15 приседаний`,
  });

  candidates.push({
    id: 'body_band_posture',
    text: 'Тяга резинки №4 к поясу 3×12 + растяжка грудного отдела и плеч 8 мин',
    reason: state.owner.blackoutMode
      ? 'Автономный домашний блок (работает без света и зала)'
      : 'Включаем спину под подтягивания и снимаем зажим от ноутбука',
    goalRef: 'Спина и мобильность',
    microVersion: '2 подхода тяги резинки по 10 повторов + 4 мин растяжки плеч',
  });

  // Deterministic day rotation for non-priority tail while keeping top urgency relevant
  const yesterdayText = getYesterdayPillarDoneText(state.eventLog, yesterdayKey, 'body_discipline');
  return orderCandidatesWithoutBackToBackRepeat(candidates, dateKey, 'body_discipline', yesterdayText);
}

function buildEnglishCandidates(
  state: PlayerState,
  dateKey: string,
  yesterdayKey: string
): PillarStepCandidate[] {
  const candidates: PillarStepCandidate[] = [];
  const englishQuests = pickOpenQuestByCategories(state.quests, ['english']);
  const yesterdayCompleted = Boolean(state.dailyPillarsByDate?.[yesterdayKey]?.english_it);

  const inProgressBooks = state.books
    .filter((b: BookItem) => resolveBookStatus(b) === 'in_progress')
    .sort((a, b) => b.progress - a.progress);
  const summaryBooks = state.books.filter((b: BookItem) => resolveBookStatus(b) === 'summary');
  const notStartedBooks = state.books.filter((b: BookItem) => resolveBookStatus(b) === 'not_started');

  if (inProgressBooks[0]) {
    const bk = inProgressBooks[0];
    candidates.push({
      id: `eng_book_inprog_${bk.id}`,
      text: `20 мин чтения «${bk.title}» (${bk.progress}%) + записать 1 прикладной вывод`,
      reason: `Незакрытый источник (${bk.progress}%) — приближаем постоянный бафф статов`,
      goalRef: 'Книги и база',
      microVersion: `10 мин чтения «${bk.title}» (3–5 страниц) + 1 короткий тезис`,
      stalling: !yesterdayCompleted,
    });
  }

  if (englishQuests.open[0]) {
    const q = englishQuests.open[0];
    candidates.push({
      id: `eng_quest_${q.id}`,
      text: `${q.title} (20 мин с фиксацией вывода)`,
      reason:
        q.completedCount === 0
          ? 'Открытый квест по английскому ещё не начат — запускаем первый проход'
          : `Активный квест дня по ветке English (${q.completedCount} вып.)`,
      goalRef: 'English A2→B1',
      microVersion: '10 мин Shadowing короткого отрывка + 3 фразы вслух без пауз',
      stalling: q.completedCount === 0,
    });
  }

  candidates.push({
    id: 'eng_shadowing_tech',
    text: 'Shadowing 15 мин по короткому tech/AI видео + 3 фразы вслух на диктофон',
    reason: 'Цель: English A2→B1 для уверенной речи с tech-клиентами',
    goalRef: 'English A2→B1',
    microVersion: '7 мин повторения вслух за 2-минутным отрывком AI-видео',
  });

  candidates.push({
    id: 'eng_docs_readme',
    text: 'Разобрать 1 README / страницу API-документации на английском + 5 рабочих выражений',
    reason: 'Прикладной IT-английский напрямую ускоряет работу с AI-инструментами',
    goalRef: 'IT-английский',
    microVersion: 'Прочитать 1 раздел README (5–7 мин) и выписать 3 термина',
  });

  candidates.push({
    id: 'eng_pitch_update',
    text: 'Написать апдейт по фиче или короткий оффер на английском (5–6 предложений) и прочесть вслух',
    reason: 'Качаем письменный и устный IT-английский под реальных заказчиков',
    goalRef: 'Оффер на English',
    microVersion: '3 коротких предложения на английском о том, что делаю сегодня в проекте',
  });

  if (summaryBooks[0] || notStartedBooks[0]) {
    const bk = summaryBooks[0] ?? notStartedBooks[0];
    candidates.push({
      id: `eng_book_start_${bk.id}`,
      text: `Открыть «${bk.title}» (${bk.progress}%) — 15 мин чтения или разбор главы`,
      reason:
        summaryBooks[0]
          ? `По книге есть только конспект (${bk.progress}%) — продвигаем к полному чтению`
          : 'Источник ждёт старта в списке «Профессия и Книги»',
      goalRef: 'База знаний',
      microVersion: `Пролистать оглавление и прочитать 3 страницы «${bk.title}»`,
    });
  }

  const yesterdayText = getYesterdayPillarDoneText(state.eventLog, yesterdayKey, 'english_it');
  return orderCandidatesWithoutBackToBackRepeat(candidates, dateKey, 'english_it', yesterdayText);
}

function buildVibeCodingCandidates(
  state: PlayerState,
  dateKey: string,
  yesterdayKey: string
): PillarStepCandidate[] {
  const candidates: PillarStepCandidate[] = [];
  const sortedSkills = [...state.profession.skills].sort(
    (a, b) => a.level - b.level || a.xp / a.maxXp - b.xp / b.maxXp
  );
  const weakestSkill = sortedSkills[0];
  const ytQuests = pickOpenQuestByCategories(state.quests, ['youtube']);
  const yesterdayCompleted = Boolean(state.dailyPillarsByDate?.[yesterdayKey]?.vibe_coding);
  const todayHasArtifact = (state.goalArtifacts ?? []).some(
    (a) => a.dateKey === dateKey && (a.pillarId === 'vibe_coding' || a.url.includes('github'))
  );

  if (weakestSkill) {
    candidates.push({
      id: `vibe_skill_${weakestSkill.id}`,
      text: `30–45 мин по ветке «${weakestSkill.name}» (Ур. ${weakestSkill.level}) + сохранить результат/ссылку`,
      reason: `Самая отстающая ветка AI-профессии (${weakestSkill.xp}/${weakestSkill.maxXp} XP)`,
      goalRef: `Навык: ${weakestSkill.name}`,
      microVersion: `15 мин точечной практики по «${weakestSkill.name}»: 1 тест-сценарий или заметка`,
      stalling: !yesterdayCompleted,
    });
  }

  if (!todayHasArtifact) {
    candidates.push({
      id: 'vibe_commit_artifact',
      text: 'Закрыть 1 микро-фичу или баг в «Жадных Играх» → коммит и ссылка на GitHub',
      reason: 'Двигаем продукт конкретным артефактом (URL в Хронику/Цели)',
      goalRef: 'Продукт «Жадные Игры»',
      microVersion: '15 мин: выбрать 1 мелкую правку UI/логики, сделать коммит и прикрепить ссылку',
    });
  } else {
    candidates.push({
      id: 'vibe_after_artifact_next',
      text: 'Проверить свежий артефакт на реальном сценарии и набросать следующий шаг в backlog',
      reason: 'Сегодня уже зафиксирован артефакт — переходим к проверке и следующему шагу',
      goalRef: 'Итерация продукта',
      microVersion: '5 мин тест-прогон своей фичи и запись 2 пунктов, что улучшить завтра',
    });
  }

  candidates.push({
    id: 'vibe_ai_minidemo',
    text: 'Собрать или доработать 1 мини-демо AI-ассистента для малого бизнеса (3 тест-диалога)',
    reason: `Готовое мини-демо напрямую питает воронку продаж к $${state.finance.monthlyIncomeGoalUsd}/мес`,
    goalRef: 'AI-демо для клиентов',
    microVersion: '15 мин: набросать системный промпт под 1 нишу (СТО / салон / кафе) и прогнать 2 вопроса',
  });

  if (state.youtube.subscribers < state.youtube.subscribersGoal) {
    const ytOpen = ytQuests.open[0];
    candidates.push({
      id: 'vibe_youtube_frame',
      text: ytOpen
        ? `${ytOpen.title} (снять/смонтировать черновик на iPhone SE)`
        : `Записать 45–60 сек честный хук для «${state.youtube.channelName}» по реальному факту дня`,
      reason: `Цель YouTube: ${state.youtube.subscribers}/${state.youtube.subscribersGoal} подп. до ${state.youtube.deadline}`,
      goalRef: `YouTube «${state.youtube.channelName}»`,
      microVersion: 'Записать 30-сек голосовой/видео-черновик кадра «Факт → Честно → Следующий шаг»',
    });
  }

  if (state.owner.blackoutMode) {
    candidates.push({
      id: 'vibe_offline_spec',
      text: 'Офлайн-проектирование (25 мин): расписать схему AI-бота или сценарий выпуска в заметках',
      reason: 'Активен режим блэкаута — двигаем продукт автономно без сети',
      goalRef: 'Блэкаут-контур',
      microVersion: '10 мин: 3 тезиса архитектуры фичи или план короткого Shorts в блокноте',
    });
  }

  const yesterdayText = getYesterdayPillarDoneText(state.eventLog, yesterdayKey, 'vibe_coding');
  return orderCandidatesWithoutBackToBackRepeat(candidates, dateKey, 'vibe_coding', yesterdayText);
}

function buildFinanceCandidates(
  state: PlayerState,
  dateKey: string,
  yesterdayKey: string
): PillarStepCandidate[] {
  const candidates: PillarStepCandidate[] = [];
  const openDebts = state.finance.debts
    .filter((d) => d.remaining > 0)
    .sort((a, b) => a.remaining - b.remaining);
  const totalDebt = openDebts.reduce((s, d) => s + d.remaining, 0);
  const openFinQuests = state.finance.quests.filter((q) => !q.completed);
  const funnel = state.financeWeeklyFunnel;
  const touches = funnel?.touches ?? 0;
  const demos = funnel?.demos ?? 0;
  const yesterdayCompleted = Boolean(state.dailyPillarsByDate?.[yesterdayKey]?.finance_income);

  if (openFinQuests[0]) {
    const fq = openFinQuests[0];
    candidates.push({
      id: `fin_quest_${fq.id}`,
      text: `Сдвинуть финансовый квест: «${fq.title}» (1 измеримый шаг)`,
      reason: `Незакрытый квест во вкладке «Финансы» — ${fq.description.slice(0, 68)}`,
      goalRef: 'Финансовый квест',
      microVersion: `10 мин: сделать первый микро-шаг по «${fq.title}» и записать факт`,
      stalling: !yesterdayCompleted,
    });
  }

  if (touches < 10) {
    candidates.push({
      id: 'fin_funnel_touches',
      text: `Отправить 2–3 точечных текстовых оффера бизнесу без звонков (воронка: ${touches}/10)`,
      reason: `Доход $${state.finance.monthlyIncomeUsd}/$${state.finance.monthlyIncomeGoalUsd} — закрываем недельную норму касаний`,
      goalRef: `Воронка ${touches}/10`,
      microVersion: 'Найти 2 контакта локального бизнеса и отправить 1 короткое адресное сообщение',
      stalling: touches === 0,
    });
  }

  if (totalDebt > 0 && openDebts[0]) {
    const smallest = openDebts[0];
    candidates.push({
      id: `fin_debt_${smallest.id}`,
      text: `Целевой шаг на закрытие долга «${smallest.creditor}» (${smallest.remaining} грн) — отклик/заказ`,
      reason: `Босс «Чистый ноль»: осталось ${totalDebt} грн, добиваем самый маленький долг первым`,
      goalRef: `Долг ${totalDebt} грн`,
      microVersion: 'Проверить 3 площадки/заявки на быструю AI-подработку и отправить 1 отклик',
    });
  } else {
    candidates.push({
      id: 'fin_funds_growth',
      text: 'Сделать расчёт взноса в фонд ПК/iPhone и отправить 3 коммерческих предложения',
      reason: `Долги закрыты — разгоняем фонды железа и доход $${state.finance.monthlyIncomeUsd}/$${state.finance.monthlyIncomeGoalUsd}`,
      goalRef: 'Фонды ПК / iPhone',
      microVersion: 'Обновить план накопления на неделю и набросать 1 короткое КП для клиента',
    });
  }

  if (demos < 2) {
    candidates.push({
      id: 'fin_demo_offer',
      text: `Упаковать 1 короткий кейс/демо-оффер (проблема → AI-решение → выгода) и сохранить ссылку (демо: ${demos}/2)`,
      reason: 'Готовый документ/ссылка повышает отклик в текстовых касаниях без звонков',
      goalRef: `Демо недели ${demos}/2`,
      microVersion: 'Написать 5 строк оффера (кому, какая боль, какой результат за 3 дня) в заметку/док',
    });
  }

  candidates.push({
    id: 'fin_audit_clients',
    text: 'Сделать ревизию отправленных откликов: 2 мягких follow-up сообщения без навязчивости',
    reason: 'Повторное касание часто даёт ответ быстрее, чем холодный поиск с нуля',
    goalRef: 'Дожим воронки',
    microVersion: 'Открыть список прошлых контактов и написать 1 вежливый уточняющий вопрос',
  });

  const yesterdayText = getYesterdayPillarDoneText(state.eventLog, yesterdayKey, 'finance_income');
  return orderCandidatesWithoutBackToBackRepeat(candidates, dateKey, 'finance_income', yesterdayText);
}

function orderCandidatesWithoutBackToBackRepeat(
  rawCandidates: PillarStepCandidate[],
  dateKey: string,
  pillarId: DailyPillarItem['id'],
  yesterdayDoneText: string | null
): PillarStepCandidate[] {
  // Deduplicate by id
  const seen = new Set<string>();
  const unique = rawCandidates.filter((c) => {
    if (seen.has(c.id)) return false;
    seen.add(c.id);
    return true;
  });
  if (unique.length <= 1) return unique;

  // Separate candidates that repeat yesterday's completed text -> move them to the end
  const fresh = unique.filter((c) => !isCandidateRepeatedYesterday(c.text, yesterdayDoneText));
  const repeated = unique.filter((c) => isCandidateRepeatedYesterday(c.text, yesterdayDoneText));
  const pool = fresh.length > 0 ? [...fresh, ...repeated] : unique;

  // Keep urgent top item (relapse anchor or stalling explicit quest) at #0 if present; rotate the rest by date
  const pinnedCount = pool[0]?.id.includes('relapse') ? 1 : 0;
  const pinned = pool.slice(0, pinnedCount);
  const rotatable = pool.slice(pinnedCount);
  if (rotatable.length <= 1) return pool;

  const shift = hashDateString(`${dateKey}::${pillarId}`) % rotatable.length;
  const rotated = [...rotatable.slice(shift), ...rotatable.slice(0, shift)];

  // Ensure the #0 pick wasn't done yesterday if any non-repeated candidate exists
  if (
    pinned.length === 0 &&
    yesterdayDoneText &&
    isCandidateRepeatedYesterday(rotated[0].text, yesterdayDoneText)
  ) {
    const firstFreshIdx = rotated.findIndex(
      (c) => !isCandidateRepeatedYesterday(c.text, yesterdayDoneText)
    );
    if (firstFreshIdx > 0) {
      const [picked] = rotated.splice(firstFreshIdx, 1);
      rotated.unshift(picked);
    }
  }

  return [...pinned, ...rotated];
}

export function getPillarCandidates(
  state: PlayerState,
  pillarId: DailyPillarItem['id'],
  dateKey: string
): PillarStepCandidate[] {
  const yesterdayKey = getPreviousDateKey(dateKey);
  switch (pillarId) {
    case 'body_discipline':
      return buildBodyCandidates(state, dateKey, yesterdayKey);
    case 'english_it':
      return buildEnglishCandidates(state, dateKey, yesterdayKey);
    case 'vibe_coding':
      return buildVibeCodingCandidates(state, dateKey, yesterdayKey);
    case 'finance_income':
      return buildFinanceCandidates(state, dateKey, yesterdayKey);
    default:
      return buildBodyCandidates(state, dateKey, yesterdayKey);
  }
}

export function resolveAdaptivePillarStep(
  state: PlayerState,
  pillar: DailyPillarItem,
  dateKey: string,
  options?: {
    customTasks?: Record<string, string>;
    variantOffsets?: Record<string, number>;
    microModes?: Record<string, boolean>;
  }
): ResolvedPillarStep {
  const candidates = getPillarCandidates(state, pillar.id, dateKey);
  const totalVariants = Math.max(1, candidates.length);
  const rawOffset =
    options?.variantOffsets?.[pillar.id] ?? state.pillarVariantsByDate?.[dateKey]?.[pillar.id] ?? 0;
  const variantIndex = ((rawOffset % totalVariants) + totalVariants) % totalVariants;
  const chosen = candidates[variantIndex] ?? {
    id: `${pillar.id}_fallback`,
    text: pillar.task,
    reason: 'Базовый шаг дня по столпу',
    goalRef: pillar.title,
  };

  const customOverride = (
    options?.customTasks?.[pillar.id] ?? state.customPillarTasks?.[pillar.id] ?? ''
  ).trim();
  const isMicroMode = Boolean(
    options?.microModes?.[pillar.id] ?? state.pillarMicroModeByDate?.[dateKey]?.[pillar.id]
  );

  if (customOverride.length > 0) {
    return {
      pillarId: pillar.id,
      text: customOverride,
      baseText: chosen.text,
      reason: `Своя формулировка · Контекст: ${chosen.goalRef}`,
      goalRef: chosen.goalRef,
      microVersion: chosen.microVersion,
      isMicroMode: false,
      isCustomOverride: true,
      stalling: Boolean(chosen.stalling),
      variantIndex,
      totalVariants,
    };
  }

  const effectiveText =
    isMicroMode && chosen.microVersion ? chosen.microVersion : chosen.text;
  const effectiveReason =
    isMicroMode && chosen.microVersion
      ? `Микро-шаг (облегчённый старт) · ${chosen.reason}`
      : chosen.reason;

  return {
    pillarId: pillar.id,
    text: effectiveText,
    baseText: chosen.text,
    reason: effectiveReason,
    goalRef: chosen.goalRef,
    microVersion: chosen.microVersion,
    isMicroMode: Boolean(isMicroMode && chosen.microVersion),
    isCustomOverride: false,
    stalling: Boolean(chosen.stalling),
    variantIndex,
    totalVariants,
  };
}

export function resolveAllAdaptivePillars(
  state: PlayerState,
  pillars: DailyPillarItem[],
  dateKey: string,
  options?: {
    customTasks?: Record<string, string>;
    variantOffsets?: Record<string, number>;
    microModes?: Record<string, boolean>;
  }
): Record<DailyPillarItem['id'], ResolvedPillarStep> {
  const result = {} as Record<DailyPillarItem['id'], ResolvedPillarStep>;
  for (const pillar of pillars) {
    result[pillar.id] = resolveAdaptivePillarStep(state, pillar, dateKey, options);
  }
  return result;
}

export function resolveAdaptiveMainStep(
  state: PlayerState,
  dateKey: string,
  variantOffset = 0
): ResolvedMainStepRecommendation {
  const yesterdayKey = getPreviousDateKey(dateKey);
  const candidates: { text: string; reason: string; goalRef: string }[] = [];

  // 1. Check yesterday's evening review tomorrowStep targeting today
  const yesterdayReview = state.eveningReviewByDate?.[yesterdayKey];
  if (yesterdayReview?.tomorrowStep?.trim() && yesterdayReview.tomorrowDateKey === dateKey) {
    candidates.push({
      text: yesterdayReview.tomorrowStep.trim(),
      reason: `Запланировано вчера в вечернем разборе (${yesterdayKey})`,
      goalRef: 'Из вечернего разбора',
    });
  }

  // 2. Relapse recovery takes priority if active
  if (state.relapseControl.debuffActive) {
    const activeRelapse = state.relapseControl.history.find(
      (r) => r.id === state.relapseControl.activeRelapseId && !r.resolved
    );
    if (activeRelapse) {
      candidates.push({
        text: `Закрыть квест возврата: ${activeRelapse.recoveryQuest}`,
        reason: 'Снимает дебафф 0.75× и возвращает полную отдачу дня',
        goalRef: 'Анти-срыв',
      });
    }
  }

  // 3. Open finance quest or debt
  const openFinQuest = state.finance.quests.find((q) => !q.completed);
  const openDebts = state.finance.debts
    .filter((d) => d.remaining > 0)
    .sort((a, b) => a.remaining - b.remaining);
  const totalDebt = openDebts.reduce((s, d) => s + d.remaining, 0);
  const funnelTouches = state.financeWeeklyFunnel?.touches ?? 0;

  if (openFinQuest) {
    candidates.push({
      text: `Сдвинуть финансовый квест «${openFinQuest.title}» (1 конкретный результат)`,
      reason: 'Закрывает открытую финансовую задачу в ветке дохода',
      goalRef: 'Финансовый квест',
    });
  }

  if (funnelTouches < 10) {
    candidates.push({
      text: `Отправить 3 адресных текстовых оффера по AI-автоматизации (воронка ${funnelTouches}/10)`,
      reason: `Прямой шаг к доходу $${state.finance.monthlyIncomeGoalUsd}/мес без холодных звонков`,
      goalRef: `Доход $${state.finance.monthlyIncomeUsd}/$${state.finance.monthlyIncomeGoalUsd}`,
    });
  }

  if (totalDebt > 0 && openDebts[0]) {
    candidates.push({
      text: `Доходное действие под закрытие долга «${openDebts[0].creditor}» (${openDebts[0].remaining} грн)`,
      reason: `Остаток Босса «Чистый ноль»: ${totalDebt} грн`,
      goalRef: 'Босс «Чистый ноль»',
    });
  }

  // 4. Weakest profession skill / product artifact
  const sortedSkills = [...state.profession.skills].sort(
    (a, b) => a.level - b.level || a.xp / a.maxXp - b.xp / b.maxXp
  );
  if (sortedSkills[0]) {
    candidates.push({
      text: `45 мин глубокой работы в «${sortedSkills[0].name}» + артефакт-ссылка (GitHub/док)`,
      reason: `Подтягиваем отстающую ветку профессии (Ур. ${sortedSkills[0].level})`,
      goalRef: sortedSkills[0].name,
    });
  }

  candidates.push({
    text: `Закрыть 1 фичу «Жадных Игр» или мини-демо и записать 45-сек кадр для «${state.youtube.channelName}»`,
    reason: `Двигает продукт и YouTube (${state.youtube.subscribers}/${state.youtube.subscribersGoal} подп.)`,
    goalRef: 'Продукт + YouTube',
  });

  // Avoid repeating yesterday's completed Main Step if possible
  const yesterdayMain = state.mainStepByDate?.[yesterdayKey];
  const yesterdayDoneText = yesterdayMain?.completed ? yesterdayMain.text : null;
  const filtered = yesterdayDoneText
    ? candidates.filter((c) => !isCandidateRepeatedYesterday(c.text, yesterdayDoneText))
    : candidates;
  const pool = filtered.length > 0 ? filtered : candidates;

  const baseShift =
    yesterdayReview?.tomorrowStep && yesterdayReview.tomorrowDateKey === dateKey
      ? 0
      : hashDateString(`${dateKey}::main_step`) % pool.length;
  const idx = (((baseShift + variantOffset) % pool.length) + pool.length) % pool.length;
  const picked = pool[idx];

  return {
    text: picked.text,
    reason: picked.reason,
    goalRef: picked.goalRef,
    variantIndex: idx,
    totalVariants: pool.length,
  };
}
