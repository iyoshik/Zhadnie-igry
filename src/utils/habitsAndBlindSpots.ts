import type {
  ActionCategory,
  DeferredTaskItem,
  HabitBranch,
  HabitItem,
  MediaPermissionsState,
  PlayerState,
  Quest,
  ResourceDeltas,
  StatKey,
  TabId,
  TaskImportance,
} from '../types/rpg';
import { evaluateSystemCascade, resolveBookStatus } from './engine';
import { DAILY_PILLARS, extractEventDateKey, getLocalDateKey } from './pillarsCalendar';

// ---------- Branch Metadata ----------

export const HABIT_BRANCH_META: Record<
  HabitBranch,
  {
    label: string;
    shortLabel: string;
    accentClass: string;
    badgeClass: string;
    tab: TabId;
  }
> = {
  finance_ai: {
    label: 'Финансы и SaaS / AI-продукт',
    shortLabel: 'Финансы · AI',
    accentClass: 'text-[#f5d77f]',
    badgeClass: 'bg-[#d4af37]/15 border-[#d4af37]/50 text-[#f5d77f]',
    tab: 'finance',
  },
  body_regime: {
    label: 'Тело и режим',
    shortLabel: 'Тело · Режим',
    accentClass: 'text-emerald-300',
    badgeClass: 'bg-emerald-950/60 border-emerald-500/45 text-emerald-200',
    tab: 'trainer_food',
  },
  youtube: {
    label: 'YouTube «Усатый ЖИФ»',
    shortLabel: 'Усатый ЖИФ',
    accentClass: 'text-rose-300',
    badgeClass: 'bg-rose-950/55 border-rose-500/45 text-rose-200',
    tab: 'goals_lore',
  },
  focus_english_antirelapse: {
    label: 'Фокус, английский и анти-срыв',
    shortLabel: 'Фокус · EN · Анти-срыв',
    accentClass: 'text-sky-300',
    badgeClass: 'bg-sky-950/55 border-sky-500/45 text-sky-200',
    tab: 'profession_books',
  },
};

export const HABIT_BRANCH_LIST: HabitBranch[] = [
  'finance_ai',
  'body_regime',
  'youtube',
  'focus_english_antirelapse',
];

// ---------- Habit Catalog ----------

export interface HabitCatalogTemplate {
  id: string;
  title: string;
  description: string;
  branch: HabitBranch;
  category: ActionCategory;
  targetStats: StatKey[];
  resourceBonus?: ResourceDeltas;
  starterActive?: boolean;
}

export const HABIT_CATALOG: HabitCatalogTemplate[] = [
  // 1. Finance & SaaS/AI Product
  {
    id: 'hab_ai_deep_work',
    title: '45 мин глубокой работы в AI / коде',
    description: '1 реальный сдвиг в «Жадных Играх» или AI-инструменте с коммитом/заметкой',
    branch: 'finance_ai',
    category: 'sales_finance',
    targetStats: ['mastery', 'focus', 'intelligence'],
    resourceBonus: { spirit: 2 },
    starterActive: true,
  },
  {
    id: 'hab_outreach_3',
    title: '3 адресных текстовых отклика без звонков',
    description: 'Точечные предложения бизнесу на AI-автоматизацию для воронки недели',
    branch: 'finance_ai',
    category: 'sales_finance',
    targetStats: ['charisma', 'resilience', 'mastery'],
    resourceBonus: { spirit: 3 },
  },
  {
    id: 'hab_demo_artifact',
    title: '1 мини-демо / артефакт-оффер с URL',
    description: 'Упаковка кейса, промпта или ссылки на репозиторий для портфолио и продаж',
    branch: 'finance_ai',
    category: 'sales_finance',
    targetStats: ['mastery', 'intelligence'],
    resourceBonus: { mana: 2 },
  },

  // 2. Body & Regime
  {
    id: 'hab_sleep_regime',
    title: 'Отбой до 23:15 и честная фиксация сна',
    description: 'Защита множителя сна (7.2–8.0 ч) и стабильного утреннего ресурса',
    branch: 'body_regime',
    category: 'yoga_stretch',
    targetStats: ['discipline', 'resilience'],
    resourceBonus: { hp: 4, mana: 4 },
    starterActive: true,
  },
  {
    id: 'hab_morning_body',
    title: 'Утренний блок тела (турник / база / ходьба)',
    description: '15–25 мин движения по текущим целям дня без повтора вчерашнего комплекса',
    branch: 'body_regime',
    category: 'strength_workout',
    targetStats: ['strength', 'endurance', 'discipline'],
    resourceBonus: { hp: 3 },
    starterActive: true,
  },
  {
    id: 'hab_protein_water',
    title: 'Белок по цели (140+ г) и чистая вода',
    description: 'Учёт рациона по дню для набора сухой массы и восстановления силы',
    branch: 'body_regime',
    category: 'strength_workout',
    targetStats: ['strength', 'resilience'],
    resourceBonus: { hp: 4 },
  },

  // 3. YouTube «Усатый ЖИФ»
  {
    id: 'hab_yt_honest_frame',
    title: '1 честный кадр / 30-сек хук «Усатый ЖИФ»',
    description: 'Снять короткий факт дня без глянца на iPhone SE по структуре Факт → Честно → Шаг',
    branch: 'youtube',
    category: 'youtube',
    targetStats: ['charisma', 'mastery', 'discipline'],
    resourceBonus: { spirit: 3 },
  },
  {
    id: 'hab_yt_script_notes',
    title: 'Черновик сценария / разбор кейса для выпуска',
    description: '15 мин сборки фактов и скринов «Было → Стало» в заметку выпуска',
    branch: 'youtube',
    category: 'youtube',
    targetStats: ['charisma', 'intelligence'],
    resourceBonus: { mana: 2 },
  },
  {
    id: 'hab_yt_publish_cut',
    title: 'Монтаж / публикация Shorts или блока видео',
    description: 'Довести черновик до готового ролика для цели 1 000 подп. и 4 000 ч',
    branch: 'youtube',
    category: 'youtube',
    targetStats: ['mastery', 'charisma', 'resilience'],
    resourceBonus: { spirit: 4 },
  },

  // 4. Focus, English & Anti-Relapse
  {
    id: 'hab_english_15',
    title: '15 мин IT-English (Shadowing / документация)',
    description: 'Речь вслух или разбор README/API-доков на английском (A2 → B1)',
    branch: 'focus_english_antirelapse',
    category: 'english',
    targetStats: ['intelligence', 'focus'],
    resourceBonus: { mana: 2 },
  },
  {
    id: 'hab_clean_evening',
    title: 'Чистый вечер без скроллинга и азарта',
    description: 'Закрыть день без дофаминовой ямы и сохранить чистую серию 1.00×',
    branch: 'focus_english_antirelapse',
    category: 'meditation_thoughts',
    targetStats: ['resilience', 'discipline', 'focus'],
    resourceBonus: { mana: 4, spirit: 4 },
    starterActive: true,
  },
  {
    id: 'hab_evening_review',
    title: 'Вечерний разбор и 1 главный шаг на завтра',
    description: 'Зафиксировать сдвиг, триггер усталости и конкретный приоритет следующего дня',
    branch: 'focus_english_antirelapse',
    category: 'meditation_thoughts',
    targetStats: ['focus', 'discipline'],
    resourceBonus: { mana: 3, spirit: 2 },
  },
];

export function createHabitFromTemplate(
  template: HabitCatalogTemplate,
  todayKey: string = getLocalDateKey()
): HabitItem {
  return {
    id: template.id,
    title: template.title,
    description: template.description,
    branch: template.branch,
    category: template.category,
    targetStats: [...template.targetStats],
    resourceBonus: template.resourceBonus ? { ...template.resourceBonus } : undefined,
    status: 'active',
    cycleNumber: 1,
    cycleStartDate: todayKey,
    completedDates: [],
    totalCompletedAllTime: 0,
    bestStreak: 0,
    streakBonusWeeksAwarded: [],
    isCustom: false,
    createdAt: new Date().toISOString(),
  };
}

export function createDefaultStarterHabits(todayKey: string = getLocalDateKey()): HabitItem[] {
  return HABIT_CATALOG.filter((t) => t.starterActive).map((t) =>
    createHabitFromTemplate(t, todayKey)
  );
}

// ---------- Synergy Combos (Set Bonuses) ----------

export interface HabitSynergyCombo {
  id: string;
  name: string;
  subtitle: string;
  habitIds: string[];
  bonusXp: number;
  bonusStats: Partial<Record<StatKey, number>>;
  bonusResources: ResourceDeltas;
  bonusSummary: string;
}

export const HABIT_SYNERGY_COMBOS: HabitSynergyCombo[] = [
  {
    id: 'combo_iron_start',
    name: 'Железный старт дня',
    subtitle: 'Режим сна + утреннее тело + чистый вечер держат ровную энергию без откатов',
    habitIds: ['hab_sleep_regime', 'hab_morning_body', 'hab_clean_evening'],
    bonusXp: 65,
    bonusStats: { discipline: 0.6, resilience: 0.6, strength: 0.4 },
    bonusResources: { hp: 8, spirit: 8 },
    bonusSummary: '+65 XP · Дисц +0.6 · Стойк +0.6 · Сила +0.4 · +8 HP / +8 Дух',
  },
  {
    id: 'combo_body_under_pressure',
    name: 'Тело под давлением',
    subtitle: 'Утренний блок тела + белок/вода + режим сна строят сухую массу и тонус даже в жёстком графике',
    habitIds: ['hab_morning_body', 'hab_protein_water', 'hab_sleep_regime'],
    bonusXp: 70,
    bonusStats: { strength: 0.7, endurance: 0.5, resilience: 0.5 },
    bonusResources: { hp: 10, spirit: 6 },
    bonusSummary: '+70 XP · Сила +0.7 · Вын +0.5 · Стойк +0.5 · +10 HP / +6 Дух',
  },
  {
    id: 'combo_builder_on_camera',
    name: 'Строитель в кадре',
    subtitle: 'AI-разработка + текстовые касания + честный кадр «Усатый ЖИФ» работают как одна воронка',
    habitIds: ['hab_ai_deep_work', 'hab_outreach_3', 'hab_yt_honest_frame'],
    bonusXp: 80,
    bonusStats: { mastery: 0.7, charisma: 0.5, focus: 0.4 },
    bonusResources: { mana: 8, spirit: 8 },
    bonusSummary: '+80 XP · Маст +0.7 · Хар +0.5 · Фок +0.4 · +8 Mana / +8 Дух',
  },
  {
    id: 'combo_clean_contour',
    name: 'Чистый контур',
    subtitle: 'IT-English + чистый вечер + вечерний разбор закрывают утечку фокуса и готовят завтра',
    habitIds: ['hab_english_15', 'hab_clean_evening', 'hab_evening_review'],
    bonusXp: 65,
    bonusStats: { focus: 0.6, intelligence: 0.5, resilience: 0.5 },
    bonusResources: { mana: 10, spirit: 6 },
    bonusSummary: '+65 XP · Фок +0.6 · Инт +0.5 · Стойк +0.5 · +10 Mana / +6 Дух',
  },
  {
    id: 'combo_antifragile_core',
    name: 'Антихрупкое ядро',
    subtitle: 'Сон + чистый вечер + 45 мин AI/кода удерживают базовую продуктивность даже при усталости',
    habitIds: ['hab_sleep_regime', 'hab_clean_evening', 'hab_ai_deep_work'],
    bonusXp: 75,
    bonusStats: { discipline: 0.6, focus: 0.6, mastery: 0.5 },
    bonusResources: { hp: 6, mana: 8, spirit: 6 },
    bonusSummary: '+75 XP · Дисц +0.6 · Фок +0.6 · Маст +0.5 · +6 HP / +8 Mana / +6 Дух',
  },
];

export function getOrderedSynergyCombos(priorityOrder?: string[]): HabitSynergyCombo[] {
  if (!Array.isArray(priorityOrder) || priorityOrder.length === 0) {
    return [...HABIT_SYNERGY_COMBOS];
  }
  const rankMap = new Map<string, number>();
  priorityOrder.forEach((id, idx) => rankMap.set(id, idx));
  return [...HABIT_SYNERGY_COMBOS].sort((a, b) => {
    const ra = rankMap.has(a.id) ? rankMap.get(a.id)! : 999;
    const rb = rankMap.has(b.id) ? rankMap.get(b.id)! : 999;
    return ra - rb;
  });
}

// ---------- Date & Streak Math for 21-Day (3×7) Cycles ----------

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(y, m - 1, d + deltaDays);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function normalizeUniqueSortedDates(dates?: string[]): string[] {
  if (!Array.isArray(dates)) return [];
  const valid = new Set<string>();
  for (const dk of dates) {
    if (typeof dk === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dk)) {
      valid.add(dk);
    }
  }
  return Array.from(valid).sort();
}

export interface HabitCellInfo {
  dayNumber: number; // 1..21
  weekNumber: 1 | 2 | 3;
  dayInWeek: number; // 1..7
  filled: boolean;
  isNextSlot: boolean;
  dateKey?: string;
}

export interface HabitCycleMetrics {
  completedToday: boolean;
  totalCycleDays: number; // 0..21
  currentStreak: number; // consecutive days ending today or yesterday
  bestStreak: number;
  currentWeekNumber: 1 | 2 | 3;
  currentWeekFilled: number; // 0..7
  weeks: [HabitCellInfo[], HabitCellInfo[], HabitCellInfo[]];
  slipped: boolean;
  cycleCompleted: boolean;
  milestone7Ready: number | null; // 1, 2, or 3 when just earned
}

export function computeConsecutiveStreak(sortedDates: string[], todayKey: string): number {
  if (sortedDates.length === 0) return 0;
  const dateSet = new Set(sortedDates);
  const yesterdayKey = shiftDateKey(todayKey, -1);
  let cursor = dateSet.has(todayKey)
    ? todayKey
    : dateSet.has(yesterdayKey)
      ? yesterdayKey
      : null;
  if (!cursor) return 0;
  let streak = 0;
  while (cursor && dateSet.has(cursor)) {
    streak += 1;
    cursor = shiftDateKey(cursor, -1);
  }
  return streak;
}

export function computeMaxStreakInDates(sortedDates: string[]): number {
  if (sortedDates.length === 0) return 0;
  let best = 1;
  let run = 1;
  for (let i = 1; i < sortedDates.length; i += 1) {
    if (shiftDateKey(sortedDates[i - 1], 1) === sortedDates[i]) {
      run += 1;
      if (run > best) best = run;
    } else {
      run = 1;
    }
  }
  return best;
}

export function computeHabitCycleMetrics(
  habit: HabitItem,
  todayKey: string = getLocalDateKey()
): HabitCycleMetrics {
  const sortedDates = normalizeUniqueSortedDates(habit.completedDates);
  const completedToday = sortedDates.includes(todayKey);
  const totalCycleDays = Math.min(21, sortedDates.length);
  const currentStreak = computeConsecutiveStreak(sortedDates, todayKey);
  const bestStreak = Math.max(habit.bestStreak || 0, currentStreak, computeMaxStreakInDates(sortedDates));
  const yesterdayKey = shiftDateKey(todayKey, -1);

  // Slipped: active habit has at least 1 prior completion in cycle, missed yesterday and not yet done today
  const slipped =
    habit.status === 'active' &&
    totalCycleDays > 0 &&
    totalCycleDays < 21 &&
    !completedToday &&
    !sortedDates.includes(yesterdayKey);

  const cycleCompleted = totalCycleDays >= 21;

  // Build 3×7 cells: sequential cycle slots 1..21
  const weeks: [HabitCellInfo[], HabitCellInfo[], HabitCellInfo[]] = [[], [], []];
  for (let idx = 0; idx < 21; idx += 1) {
    const weekIdx = Math.floor(idx / 7) as 0 | 1 | 2;
    const filled = idx < totalCycleDays;
    weeks[weekIdx].push({
      dayNumber: idx + 1,
      weekNumber: (weekIdx + 1) as 1 | 2 | 3,
      dayInWeek: (idx % 7) + 1,
      filled,
      isNextSlot: idx === totalCycleDays && !completedToday && !cycleCompleted,
      dateKey: filled ? sortedDates[idx] : undefined,
    });
  }

  const currentWeekIdx = Math.min(2, Math.floor(Math.min(20, totalCycleDays) / 7)) as 0 | 1 | 2;
  // If user just filled day 7 (total=7) or day 14 (total=14) today, show that completed week as 7/7!
  const displayWeekIdx: 0 | 1 | 2 =
    completedToday && totalCycleDays > 0 && totalCycleDays % 7 === 0
      ? (Math.max(0, totalCycleDays / 7 - 1) as 0 | 1 | 2)
      : currentWeekIdx;

  const currentWeekFilled = weeks[displayWeekIdx].filter((c) => c.filled).length;

  // Determine if a 7-day consecutive streak milestone (week 1/2/3) is reached and not yet awarded
  const awarded = new Set(habit.streakBonusWeeksAwarded ?? []);
  let milestone7Ready: number | null = null;
  if (completedToday && currentStreak >= 7) {
    const weekMilestone = Math.min(3, Math.floor(totalCycleDays / 7));
    if (weekMilestone >= 1 && !awarded.has(weekMilestone)) {
      milestone7Ready = weekMilestone;
    }
  }

  return {
    completedToday,
    totalCycleDays,
    currentStreak,
    bestStreak,
    currentWeekNumber: (displayWeekIdx + 1) as 1 | 2 | 3,
    currentWeekFilled,
    weeks,
    slipped,
    cycleCompleted,
    milestone7Ready,
  };
}

export type EvidenceRankTier = 'tier_1' | 'tier_2' | 'tier_3';

export interface EvidenceTierEvaluation {
  tier: EvidenceRankTier;
  label: string;
  multiplier: number;
  detail: string;
}

export interface Rolling7dQuotaItem {
  id: 'code_ai' | 'workouts_body' | 'outreach_sales';
  label: string;
  activeDays7d: number;
  targetDays7d: number;
  totalActions7d: number;
  passed: boolean;
  windowLabel: string;
  antiBurstNote?: string;
}

export function getRolling7DayDateSet(todayKey: string = getLocalDateKey()): Set<string> {
  const dates = new Set<string>();
  for (let offset = 0; offset < 7; offset += 1) {
    dates.add(shiftDateKey(todayKey, -offset));
  }
  return dates;
}

/**
 * Rolling 7-day window quotas (anti-Sunday-burst):
 * Counts unique active calendar days within [today-6d .. today] so weekly quotas
 * reflect true rhythm rather than a single-day burst.
 */
export function evaluateRolling7dQuotas(
  state: PlayerState,
  todayKey: string = getLocalDateKey()
): Rolling7dQuotaItem[] {
  const windowDates = getRolling7DayDateSet(todayKey);
  const startKey = shiftDateKey(todayKey, -6);
  const windowLabel = `${startKey.slice(5)} → ${todayKey.slice(5)}`;
  const reversedIds = new Set<string>();
  for (const ev of state.eventLog ?? []) {
    if (ev?.reversesEventId) reversedIds.add(ev.reversesEventId);
  }

  const codeDays = new Set<string>();
  let codeActions = 0;
  const bodyDays = new Set<string>();
  let bodyActions = 0;
  const outreachDays = new Set<string>();
  let outreachActions = 0;

  // Habits check-ins within rolling 7d
  for (const h of state.habits ?? []) {
    if (h.status === 'archived') continue;
    for (const dk of normalizeUniqueSortedDates(h.completedDates)) {
      if (!windowDates.has(dk)) continue;
      if (h.id === 'hab_ai_deep_work' || h.id === 'hab_demo_artifact') {
        codeDays.add(dk);
        codeActions += 1;
      } else if (h.id === 'hab_morning_body') {
        bodyDays.add(dk);
        bodyActions += 1;
      } else if (h.id === 'hab_outreach_3') {
        outreachDays.add(dk);
        outreachActions += 1;
      }
    }
  }

  // Workouts within rolling 7d
  for (const ws of state.workoutHistory ?? []) {
    if (ws?.isoDate && windowDates.has(ws.isoDate)) {
      bodyDays.add(ws.isoDate);
      bodyActions += 1;
    }
  }

  // Verified non-reversed EventLog entries within rolling 7d
  for (const ev of state.eventLog ?? []) {
    if (!ev || ev.isReversal || reversedIds.has(ev.id)) continue;
    const dk = ev.isoDate || extractEventDateKey(ev);
    if (!dk || !windowDates.has(dk)) continue;
    const txt = `${ev.title ?? ''} ${ev.detail ?? ''}`.toLowerCase();

    if (
      txt.includes('код') ||
      txt.includes('ai') ||
      txt.includes('мини-демо') ||
      txt.includes('вайбкодинг') ||
      txt.includes('github') ||
      txt.includes('навык профессии')
    ) {
      codeDays.add(dk);
      codeActions += 1;
    }
    if (
      txt.includes('тренировк') ||
      txt.includes('ходьба') ||
      txt.includes('подтяг') ||
      txt.includes('отжим') ||
      txt.includes('присед') ||
      txt.includes('тело')
    ) {
      bodyDays.add(dk);
      bodyActions += 1;
    }
    if (
      ev.type === 'finance' ||
      txt.includes('касани') ||
      txt.includes('отклик') ||
      txt.includes('оффер') ||
      txt.includes('долг')
    ) {
      outreachDays.add(dk);
      outreachActions += 1;
    }
  }

  const makeItem = (
    id: Rolling7dQuotaItem['id'],
    label: string,
    days: Set<string>,
    actions: number,
    targetDays7d: number
  ): Rolling7dQuotaItem => {
    const activeDays7d = days.size;
    const passed = activeDays7d >= targetDays7d;
    const antiBurstNote =
      !passed && actions >= targetDays7d && activeDays7d < targetDays7d
        ? `Засчитано ${actions} действий, но только в ${activeDays7d} дн. — нужен ритм по разным дням окна 7д.`
        : undefined;
    return {
      id,
      label,
      activeDays7d,
      targetDays7d,
      totalActions7d: actions,
      passed,
      windowLabel,
      antiBurstNote,
    };
  };

  return [
    makeItem('code_ai', 'Код / AI-работа', codeDays, codeActions, 5),
    makeItem('workouts_body', 'Тренировки / Тело', bodyDays, bodyActions, 4),
    makeItem('outreach_sales', 'Касания / Финансы', outreachDays, outreachActions, 4),
  ];
}

export function evaluateEvidenceTier7d(
  state: PlayerState,
  todayKey: string = getLocalDateKey()
): EvidenceTierEvaluation {
  const windowDates = getRolling7DayDateSet(todayKey);
  const reversedIds = new Set<string>();
  for (const ev of state.eventLog ?? []) {
    if (ev?.reversesEventId) reversedIds.add(ev.reversesEventId);
  }

  let artifacts7d = 0;
  for (const art of state.goalArtifacts ?? []) {
    if (art?.dateKey && windowDates.has(art.dateKey) && art.url?.trim()) {
      artifacts7d += 1;
    }
  }

  let proofEvents7d = 0;
  for (const ev of state.eventLog ?? []) {
    if (!ev || ev.isReversal || reversedIds.has(ev.id)) continue;
    const dk = ev.isoDate || extractEventDateKey(ev);
    if (!dk || !windowDates.has(dk)) continue;
    if (
      ev.artifactUrl?.trim() ||
      ev.proofTier === 'link_artifact' ||
      ev.proofTier === 'video_voice_verified' ||
      ev.proofTier === 'photo_screen'
    ) {
      artifacts7d += 1;
    }
    if ((ev.xpDelta ?? 0) > 0 && typeof ev.proofText === 'string' && ev.proofText.trim().length >= 12) {
      proofEvents7d += 1;
    }
  }

  if (artifacts7d >= 1) {
    return {
      tier: 'tier_3',
      label: 'Tier 3 · Улика-артефакт (URL)',
      multiplier: 1.35,
      detail: `Подтверждено внешних артефактов за 7д: ${artifacts7d} → масштаб ×1.35`,
    };
  }
  if (proofEvents7d >= 2) {
    return {
      tier: 'tier_2',
      label: 'Tier 2 · Факты в Хронике',
      multiplier: 1.15,
      detail: `Подтверждённых записей с фактом за 7д: ${proofEvents7d} → масштаб ×1.15`,
    };
  }
  return {
    tier: 'tier_1',
    label: 'Tier 1 · Базовые отметки',
    multiplier: 1.0,
    detail: 'Только базовые отметки (добавьте URL-артефакт за 7д для Tier 3 ×1.35)',
  };
}

export interface EvaluatedSynergyCombo {
  combo: HabitSynergyCombo;
  priorityIndex: number; // 0-based priority order
  activeCount: number;
  requiredCount: number;
  allActive: boolean;
  habitsStatus: {
    habitId: string;
    title: string;
    isActive: boolean;
    streak: number;
    weekFilled: number; // rolling 7-day unique days (0..7)
    ready7of7: boolean;
    assignedWeight: 1 | 0.5 | 0; // priority share: 1.0 / 0.5 / 0
    sharedSetRank: number; // 1 = primary set for this habit, 2 = secondary, 3+ = zero share
  }[];
  priorityWeightFactor: number; // average weight of habits in this set (0..1)
  evidenceTier: EvidenceTierEvaluation;
  contourMultiplier: number;
  synergyRampFactor: 0 | 0.5 | 1;
  effectiveScaleMultiplier: number; // 0 if relapseBlocked
  effectiveBonusXp: number;
  effectiveBonusStats: Partial<Record<StatKey, number>>;
  effectiveBonusResources: ResourceDeltas;
  relapseBlocked: boolean;
  blockReason?: string;
  readyToClaimWeekKey: string | null;
  alreadyClaimedCurrentWeek: boolean;
}

const SHARED_HABIT_WEIGHT_BY_RANK = [1, 0.5, 0] as const;

export function evaluateSynergyCombos(
  state: PlayerState,
  todayKey: string = getLocalDateKey()
): EvaluatedSynergyCombo[] {
  const habits = state.habits ?? [];
  const habitById = new Map(habits.map((h) => [h.id, h]));
  const templateById = new Map(HABIT_CATALOG.map((t) => [t.id, t]));
  const claims = state.habitComboClaims ?? {};
  const orderedCombos = getOrderedSynergyCombos(state.habitComboPriorityOrder);
  const windowDates = getRolling7DayDateSet(todayKey);

  const cascade = evaluateSystemCascade(state);
  const evidenceTier = evaluateEvidenceTier7d(state, todayKey);
  const contourMultiplier = Number(
    (
      cascade.sleepMult *
      cascade.effectiveMoraleMult *
      cascade.effectiveStreakMult *
      cascade.relapseMult
    ).toFixed(2)
  );

  // Relapse lock & smooth recovery ramp:
  // 0% while 3-step Recovery Quest is open -> 50% stabilization (<3 clean days) -> 100% full contour
  const synergyRampFactor: 0 | 0.5 | 1 = cascade.synergyRampFactor;
  const relapseBlocked = synergyRampFactor === 0;
  const blockReason = relapseBlocked
    ? cascade.synergyBlockReason ??
      'Бонусы сетов отключены (0%): закройте все 3 шага Квеста возврата.'
    : undefined;

  // Track how many higher-priority active sets have already claimed each shared habit
  const habitAllocationCount = new Map<string, number>();

  return orderedCombos.map((combo, priorityIndex) => {
    const habitsStatus = combo.habitIds.map((hid) => {
      const existing = habitById.get(hid);
      const tpl = templateById.get(hid);
      const isActive = Boolean(existing && existing.status === 'active');
      const sortedDates = existing ? normalizeUniqueSortedDates(existing.completedDates) : [];
      const rolling7dDays = sortedDates.filter((dk) => windowDates.has(dk)).length;
      const metrics = existing ? computeHabitCycleMetrics(existing, todayKey) : null;
      const streak = metrics?.currentStreak ?? 0;

      // Priority weight distribution (1.0 / 0.5 / 0) for active habits across overlapping sets
      let sharedSetRank = 1;
      let assignedWeight: 1 | 0.5 | 0 = 1;
      if (isActive) {
        const priorAllocations = habitAllocationCount.get(hid) ?? 0;
        sharedSetRank = priorAllocations + 1;
        assignedWeight = SHARED_HABIT_WEIGHT_BY_RANK[Math.min(2, priorAllocations)];
        habitAllocationCount.set(hid, priorAllocations + 1);
      }

      // Rolling 7-day calendar check prevents Sunday-burst bypassing
      const ready7of7 = Boolean(isActive && rolling7dDays >= 7);

      return {
        habitId: hid,
        title: existing?.title ?? tpl?.title ?? hid,
        isActive,
        streak,
        weekFilled: rolling7dDays,
        ready7of7,
        assignedWeight,
        sharedSetRank,
      };
    });

    const activeCount = habitsStatus.filter((h) => h.isActive).length;
    const allActive = activeCount === combo.habitIds.length;
    const allReady7 = allActive && habitsStatus.every((h) => h.ready7of7);

    const totalWeight = habitsStatus.reduce((sum, h) => sum + (h.isActive ? h.assignedWeight : 1), 0);
    const priorityWeightFactor = Number((totalWeight / combo.habitIds.length).toFixed(2));

    const rawScale = relapseBlocked
      ? 0
      : Number(
          (
            contourMultiplier *
            priorityWeightFactor *
            evidenceTier.multiplier *
            synergyRampFactor
          ).toFixed(2)
        );
    const effectiveScaleMultiplier = relapseBlocked ? 0 : Math.min(2.0, Math.max(0, rawScale));

    const effectiveBonusXp =
      relapseBlocked || priorityWeightFactor <= 0
        ? 0
        : Math.max(1, Math.round(combo.bonusXp * effectiveScaleMultiplier));

    const effectiveBonusStats: Partial<Record<StatKey, number>> = {};
    if (!relapseBlocked && priorityWeightFactor > 0) {
      for (const [k, v] of Object.entries(combo.bonusStats) as [StatKey, number][]) {
        if (typeof v === 'number' && v !== 0) {
          effectiveBonusStats[k] = Number((v * effectiveScaleMultiplier).toFixed(2));
        }
      }
    }

    const effectiveBonusResources: ResourceDeltas = {};
    if (!relapseBlocked && priorityWeightFactor > 0) {
      if (combo.bonusResources.hp) {
        effectiveBonusResources.hp = Math.max(1, Math.round(combo.bonusResources.hp * effectiveScaleMultiplier));
      }
      if (combo.bonusResources.mana) {
        effectiveBonusResources.mana = Math.max(1, Math.round(combo.bonusResources.mana * effectiveScaleMultiplier));
      }
      if (combo.bonusResources.spirit) {
        effectiveBonusResources.spirit = Math.max(1, Math.round(combo.bonusResources.spirit * effectiveScaleMultiplier));
      }
    }

    // Rolling 7-day cycle block key (prevents claiming twice for the same 7-day window)
    const minWeekBlock = allReady7
      ? Math.max(
          1,
          Math.min(
            ...combo.habitIds.map((hid) => {
              const h = habitById.get(hid);
              if (!h) return 1;
              return Math.max(1, Math.floor(normalizeUniqueSortedDates(h.completedDates).length / 7));
            })
          )
        )
      : 0;

    const weekKey = minWeekBlock > 0 ? `${combo.id}::w${minWeekBlock}` : null;
    const alreadyClaimedCurrentWeek = Boolean(weekKey && claims[weekKey]);

    return {
      combo,
      priorityIndex,
      activeCount,
      requiredCount: combo.habitIds.length,
      allActive,
      habitsStatus,
      priorityWeightFactor,
      evidenceTier,
      contourMultiplier,
      synergyRampFactor,
      effectiveScaleMultiplier,
      effectiveBonusXp,
      effectiveBonusStats,
      effectiveBonusResources,
      relapseBlocked,
      blockReason,
      readyToClaimWeekKey:
        !relapseBlocked &&
        priorityWeightFactor > 0 &&
        allReady7 &&
        weekKey &&
        !alreadyClaimedCurrentWeek
          ? weekKey
          : null,
      alreadyClaimedCurrentWeek,
    };
  });
}

// ---------- Deterministic «Почему важно сейчас» (No AI Slop) ----------

export function getGoalBranchWhyNow(branch: HabitBranch, state: PlayerState): string {
  if (branch === 'finance_ai') {
    const openDebt = state.finance.debts.reduce((s, d) => s + d.remaining, 0);
    const touches = state.financeWeeklyFunnel?.touches ?? 0;
    if (openDebt > 0) {
      return `Остаток долга «Чистый ноль» ${openDebt} грн и воронка ${touches}/10 касаний — регулярные AI-блоки и офферы закрывают оба узла.`;
    }
    return `Доход $${state.finance.monthlyIncomeUsd}/$${state.finance.monthlyIncomeGoalUsd} в мес., касаний за неделю ${touches}/10 — темп касаний и демо решает выход к цели.`;
  }

  if (branch === 'body_regime') {
    if (state.owner.sleepHours < 6.5) {
      return `Сейчас недосып (${state.owner.sleepHours.toFixed(1)} ч → дебафф 0.78×) режет отдачу всех действий и провоцирует срывы — режим сна даёт самый быстрый рычаг.`;
    }
    return `База подтягиваний ${state.benchmarks.pullups}/${state.benchmarks.pullupsGoal}, вес ${state.owner.weightKg.toFixed(1)} кг, сон ${state.owner.sleepHours.toFixed(1)} ч — регулярность важнее редких рекордов.`;
  }

  if (branch === 'youtube') {
    return `«${state.youtube.channelName}»: ${state.youtube.subscribers}/${state.youtube.subscribersGoal} подп., ${state.youtube.watchHours}/${state.youtube.watchHoursGoal} ч до ${state.youtube.deadline} — регулярный короткий кадр из фактов дня держит рост без выгорания.`;
  }

  // focus_english_antirelapse
  if (state.relapseControl.debuffActive) {
    return `Активен дебафф срыва (${state.relapseControl.penaltyMultiplier.toFixed(2)}×) — закрытие чистого контура и квеста возврата вернёт множитель 1.00×.`;
  }
  const activeBook = state.books.find((b) => resolveBookStatus(b) === 'in_progress');
  if (activeBook) {
    return `Чистых дней подряд: ${state.relapseControl.cleanDaysStreak}. В работе «${activeBook.title}» (${activeBook.progress}%) — 15 мин фокуса в день закрепляют привычку.`;
  }
  return `Чистых дней подряд: ${state.relapseControl.cleanDaysStreak} — стабильный английский и вечерний разбор защищают от дофаминовых провалов.`;
}

export function getHabitWhyNow(
  habit: HabitItem,
  state: PlayerState,
  todayKey: string = getLocalDateKey()
): string {
  const metrics = computeHabitCycleMetrics(habit, todayKey);

  if (metrics.cycleCompleted) {
    return `Цикл 21/21 закрыт! Можно перевести привычку в режим поддержки или запустить новый цикл #${habit.cycleNumber + 1}.`;
  }
  if (metrics.slipped) {
    return `Серия просела после вчерашнего пропуска (${metrics.totalCycleDays}/21). Верни ритм сегодня — 1 отметка перезапустит стрик без обнуления прогресса цикла.`;
  }
  if (!metrics.completedToday && metrics.currentStreak === 6) {
    return `Сегодня 7-й день подряд! Закроешь неделю 7/7 и сразу получишь бонус стрика в Хронику.`;
  }
  if (habit.id === 'hab_sleep_regime' && state.owner.sleepHours < 6.5) {
    return `Сон сейчас ${state.owner.sleepHours.toFixed(1)} ч (дебафф 0.78×). Отбой до 23:15 завтра вернёт 1.00×–1.08× на все действия.`;
  }
  if (habit.id === 'hab_clean_evening' && state.relapseControl.debuffActive) {
    return `Активен дебафф срыва 0.75× — чистый вечер сегодня критичен для выхода из отката.`;
  }
  if (habit.id === 'hab_outreach_3') {
    const touches = state.financeWeeklyFunnel?.touches ?? 0;
    return `Недельная воронка: ${touches}/10 текстовых касаний. 3 адресных сообщения двигают доход ($${state.finance.monthlyIncomeUsd}/$${state.finance.monthlyIncomeGoalUsd}).`;
  }
  if (habit.id === 'hab_morning_body') {
    return `Подтягивания ${state.benchmarks.pullups}/${state.benchmarks.pullupsGoal}, ходьба сегодня ${state.todayWalkingMinutes} мин — утренний блок запускает энергию дня.`;
  }
  if (habit.id === 'hab_yt_honest_frame') {
    return `Канал «${state.youtube.channelName}» (${state.youtube.subscribers}/${state.youtube.subscribersGoal} подп.) — 1 честный кадр фиксирует реальный путь без задержек.`;
  }

  return getGoalBranchWhyNow(habit.branch, state);
}

// ---------- Task Importance Gradation ----------

export const TASK_IMPORTANCE_META: Record<
  TaskImportance,
  {
    label: string;
    shortLabel: string;
    rank: number;
    badgeClass: string;
    borderClass: string;
  }
> = {
  must_today: {
    label: 'Обязательно сегодня',
    shortLabel: 'Обязательно',
    rank: 0,
    badgeClass: 'bg-rose-950/70 border-rose-400/65 text-rose-200',
    borderClass: 'border-rose-500/45',
  },
  important: {
    label: 'Важно, но не горит',
    shortLabel: 'Важно',
    rank: 1,
    badgeClass: 'bg-[#d4af37]/20 border-[#f5d77f]/65 text-[#f5d77f]',
    borderClass: 'border-[#d4af37]/35',
  },
  background: {
    label: 'Фон / мелочи',
    shortLabel: 'Фон',
    rank: 2,
    badgeClass: 'bg-slate-800/80 border-slate-600/70 text-slate-300',
    borderClass: 'border-slate-800',
  },
};

export function resolveQuestImportance(quest: Quest, state: PlayerState): TaskImportance {
  const override = state.taskImportanceById?.[quest.id];
  if (override === 'must_today' || override === 'important' || override === 'background') {
    return override;
  }
  const openDebt = state.finance.debts.reduce((s, d) => s + d.remaining, 0);
  if (quest.category === 'sales_finance' && (openDebt > 0 || state.finance.monthlyIncomeUsd < 300)) {
    return 'must_today';
  }
  if (quest.category === 'strength_workout' && state.benchmarks.pullups === 0 && quest.isDaily) {
    return 'must_today';
  }
  if (quest.category === 'meditation_thoughts' && state.relapseControl.debuffActive) {
    return 'must_today';
  }
  if (quest.isDaily || quest.category === 'english' || quest.category === 'youtube') {
    return 'important';
  }
  return 'background';
}

// ---------- Blind Spots & Missed Reminders Analysis ----------

export interface BlindSpotItem {
  id: string;
  targetId: string;
  severity: 'high' | 'medium';
  kind: 'stalling' | 'imbalance' | 'resource_drop' | 'habit_slip';
  title: string;
  detail: string;
  microStepSuggestion: string;
  actionTab?: TabId;
  actionTabLabel?: string;
  deferredReason?: string;
}

export interface MissedReminderItem {
  id: string;
  targetId: string;
  urgency: 'must_today' | 'yesterday_missed';
  title: string;
  detail: string;
  actionTab?: TabId;
  actionTabLabel?: string;
}

export interface BranchBalanceSummary {
  branch: HabitBranch;
  label: string;
  recentEvents7d: number;
  activeHabitsCount: number;
  status: 'moving' | 'lagging';
}

export interface BlindSpotsReport {
  blindSpots: BlindSpotItem[];
  missedItems: MissedReminderItem[];
  branchBalance: BranchBalanceSummary[];
}

function mapEventToBranch(categoryOrType: string, text: string): HabitBranch | null {
  const hay = `${categoryOrType} ${text}`.toLowerCase();
  if (
    hay.includes('финанс') ||
    hay.includes('долг') ||
    hay.includes('доход') ||
    hay.includes('оффер') ||
    hay.includes('воронк') ||
    hay.includes('вайб-кодинг') ||
    hay.includes('код') ||
    hay.includes('sales_finance')
  ) {
    return 'finance_ai';
  }
  if (
    hay.includes('youtube') ||
    hay.includes('усат') ||
    hay.includes('shorts') ||
    hay.includes('кадр') ||
    hay.includes('ролик')
  ) {
    return 'youtube';
  }
  if (
    hay.includes('сон') ||
    hay.includes('подтяг') ||
    hay.includes('отжим') ||
    hay.includes('тренир') ||
    hay.includes('ходьб') ||
    hay.includes('тело') ||
    hay.includes('питан') ||
    hay.includes('food')
  ) {
    return 'body_regime';
  }
  if (
    hay.includes('англ') ||
    hay.includes('english') ||
    hay.includes('книг') ||
    hay.includes('медитац') ||
    hay.includes('чистый день') ||
    hay.includes('разбор') ||
    hay.includes('thought')
  ) {
    return 'focus_english_antirelapse';
  }
  return null;
}

export function analyzeBlindSpotsAndMissed(
  state: PlayerState,
  todayKey: string = getLocalDateKey()
): BlindSpotsReport {
  const yesterdayKey = shiftDateKey(todayKey, -1);
  const sevenDaysAgoKey = shiftDateKey(todayKey, -6);

  const activeDeferredByTarget = new Map<string, DeferredTaskItem>();
  for (const item of state.deferredItems ?? []) {
    if (
      item.deferredOnDate === todayKey ||
      (item.deferUntilDate && item.deferUntilDate >= todayKey)
    ) {
      activeDeferredByTarget.set(item.targetId, item);
    }
  }

  const blindSpots: BlindSpotItem[] = [];
  const missedItems: MissedReminderItem[] = [];

  // 1. Resource / Sleep / Relapse drops
  if (state.relapseControl.debuffActive) {
    const activeRelapse = state.relapseControl.history.find(
      (r) => r.id === state.relapseControl.activeRelapseId && !r.resolved
    );
    const targetId = 'bs_relapse_debuff';
    blindSpots.push({
      id: targetId,
      targetId,
      severity: 'high',
      kind: 'resource_drop',
      title: `Активен дебафф срыва (${state.relapseControl.penaltyMultiplier.toFixed(2)}×)`,
      detail: activeRelapse
        ? `Не закрыт Квест возврата: «${activeRelapse.recoveryQuest}». Все награды XP сейчас режутся на 25%.`
        : 'Активный откат режет отдачу действий до закрытия Квеста возврата.',
      microStepSuggestion: 'Сделай 10 мин без телефона + 1 короткий факт возврата и закрой Квест возврата.',
      actionTab: 'day_season',
      actionTabLabel: 'Квест возврата',
      deferredReason: activeDeferredByTarget.get(targetId)?.reason,
    });
  }

  if (state.owner.sleepHours < 6.5) {
    const targetId = 'bs_sleep_deficit';
    blindSpots.push({
      id: targetId,
      targetId,
      severity: 'high',
      kind: 'resource_drop',
      title: `Просадка сна (${state.owner.sleepHours.toFixed(1)} ч → 0.78×)`,
      detail: 'Недосып снижает силу, фокус и провоцирует вечерние срывы. Не форсируй рекорды — защити отбой сегодня.',
      microStepSuggestion: 'Поставь будильник-напоминание на отбой 22:50 и убери экран за 20 мин до сна.',
      actionTab: 'trainer_food',
      actionTabLabel: 'Сон',
      deferredReason: activeDeferredByTarget.get(targetId)?.reason,
    });
  }

  // 2. Branch imbalance (last 7 days activity)
  const branchCounts: Record<HabitBranch, number> = {
    finance_ai: 0,
    body_regime: 0,
    youtube: 0,
    focus_english_antirelapse: 0,
  };
  for (const ev of state.eventLog) {
    const dk = ev.isoDate;
    if (dk && dk < sevenDaysAgoKey) continue;
    const br = mapEventToBranch(ev.type, `${ev.title} ${ev.detail}`);
    if (br) branchCounts[br] += 1;
  }
  const activeHabits = (state.habits ?? []).filter((h) => h.status === 'active');
  const branchBalance: BranchBalanceSummary[] = HABIT_BRANCH_LIST.map((branch) => {
    const recentEvents7d = branchCounts[branch];
    const activeHabitsCount = activeHabits.filter((h) => h.branch === branch).length;
    return {
      branch,
      label: HABIT_BRANCH_META[branch].shortLabel,
      recentEvents7d,
      activeHabitsCount,
      status: recentEvents7d > 0 ? 'moving' : 'lagging',
    };
  });

  const movingBranches = branchBalance.filter((b) => b.recentEvents7d >= 2);
  const zeroBranches = branchBalance.filter((b) => b.recentEvents7d === 0);
  if (movingBranches.length > 0 && zeroBranches.length > 0) {
    const lagging = zeroBranches[0];
    const leading = movingBranches.sort((a, b) => b.recentEvents7d - a.recentEvents7d)[0];
    const targetId = `bs_imbalance_${lagging.branch}`;
    blindSpots.push({
      id: targetId,
      targetId,
      severity: 'medium',
      kind: 'imbalance',
      title: `Перекос веток: «${lagging.label}» стоит (0 за 7д)`,
      detail: `Ветка «${leading.label}» активно растёт (${leading.recentEvents7d} фактов за 7д), а «${lagging.label}» осталась без движения.`,
      microStepSuggestion: `Выдели 15 мин сегодня на 1 минимальный шаг в ветке «${lagging.label}» и зафиксируй факт.`,
      actionTab: HABIT_BRANCH_META[lagging.branch].tab,
      actionTabLabel: lagging.label,
      deferredReason: activeDeferredByTarget.get(targetId)?.reason,
    });
  }

  // 3. Stalling quests (never started / 0 completions)
  const stallingQuests = state.quests.filter((q) => !q.completedToday && q.completedCount === 0);
  for (const q of stallingQuests.slice(0, 2)) {
    const targetId = `bs_stalling_quest_${q.id}`;
    blindSpots.push({
      id: targetId,
      targetId,
      severity: resolveQuestImportance(q, state) === 'must_today' ? 'high' : 'medium',
      kind: 'stalling',
      title: `Зависший квест: «${q.title}»`,
      detail: 'Задача ещё ни разу не закрывалась (0 выполнений) — возможно, шаг слишком крупный для старта.',
      microStepSuggestion: `Микро-шаг 10 мин: начни «${q.title.slice(0, 42)}» с самого простого первого действия и зафиксируй факт.`,
      actionTab: 'day_season',
      actionTabLabel: 'К квестам',
      deferredReason: activeDeferredByTarget.get(targetId)?.reason,
    });
  }

  // 4. Slipped habits
  for (const habit of activeHabits) {
    const m = computeHabitCycleMetrics(habit, todayKey);
    if (m.slipped) {
      const targetId = `bs_habit_slip_${habit.id}`;
      blindSpots.push({
        id: targetId,
        targetId,
        severity: 'medium',
        kind: 'habit_slip',
        title: `Просел стрик привычки: «${habit.title}»`,
        detail: `Вчера привычка пропущена (прогресс цикла ${m.totalCycleDays}/21). Один закрытый шаг сегодня остановит откат.`,
        microStepSuggestion: `Сделай облегчённую 5–10 мин версию «${habit.title}» и отметь ячейку в цикле 3×7.`,
        actionTab: 'habits_streaks',
        actionTabLabel: 'Привычки',
        deferredReason: activeDeferredByTarget.get(targetId)?.reason,
      });
    }
  }

  // 5. Missed / Unclosed reminders for today & yesterday
  // 5a. Sleep not logged for today
  if (!state.sleepLogByDate?.[todayKey] && state.sleepByDate?.[todayKey] === undefined) {
    missedItems.push({
      id: 'miss_sleep_today',
      targetId: 'miss_sleep_today',
      urgency: 'must_today',
      title: 'Сон за сегодня ещё не зафиксирован',
      detail: 'Укажи время отбоя и подъёма, чтобы множитель сна и нутрициолог считались по реальному дню.',
      actionTab: 'trainer_food',
      actionTabLabel: 'Зафиксировать сон',
    });
  }

  // 5b. Main Step open today
  const todayMain = state.mainStepByDate?.[todayKey];
  if (!todayMain?.completed) {
    missedItems.push({
      id: 'miss_main_step_today',
      targetId: 'miss_main_step_today',
      urgency: 'must_today',
      title: 'Главный шаг дня ещё не закрыт',
      detail: todayMain?.text
        ? `В работе: «${todayMain.text}»`
        : 'Закрой 1 главный рычаг дня (Деньги / Продукт) в блоке 4 Столпов.',
    });
  }

  // 5c. Must-today open quests (not deferred today)
  const openMustQuests = state.quests.filter(
    (q) =>
      !q.completedToday &&
      resolveQuestImportance(q, state) === 'must_today' &&
      !activeDeferredByTarget.has(`quest_${q.id}`)
  );
  for (const q of openMustQuests.slice(0, 2)) {
    missedItems.push({
      id: `miss_must_quest_${q.id}`,
      targetId: `quest_${q.id}`,
      urgency: 'must_today',
      title: `Обязательно сегодня: «${q.title}»`,
      detail: q.subtitle,
    });
  }

  // 5d. Unclosed active habits today
  const openHabitsToday = activeHabits.filter(
    (h) => !computeHabitCycleMetrics(h, todayKey).completedToday
  );
  if (openHabitsToday.length > 0) {
    missedItems.push({
      id: 'miss_habits_today',
      targetId: 'miss_habits_today',
      urgency: 'must_today',
      title: `Не отмечены привычки цикла (${openHabitsToday.length} из ${activeHabits.length})`,
      detail: openHabitsToday
        .slice(0, 3)
        .map((h) => h.title)
        .join(' · '),
      actionTab: 'habits_streaks',
      actionTabLabel: 'Отметить',
    });
  }

  // 5e. Yesterday's unclosed pillars
  const yesterdayPillars = state.dailyPillarsByDate?.[yesterdayKey];
  if (yesterdayPillars) {
    const missedYesterdayPillars = DAILY_PILLARS.filter((p) => !yesterdayPillars[p.id]);
    if (missedYesterdayPillars.length > 0 && missedYesterdayPillars.length < DAILY_PILLARS.length) {
      missedItems.push({
        id: 'miss_yesterday_pillars',
        targetId: 'miss_yesterday_pillars',
        urgency: 'yesterday_missed',
        title: `Со вчера (${yesterdayKey}) остались незакрытыми столпы (${missedYesterdayPillars.length})`,
        detail: `Пропущено: ${missedYesterdayPillars.map((p) => p.title).join(', ')} — подхвати их сегодня в приоритете или через «Микро-шаг».`,
      });
    }
  }

  return {
    blindSpots: blindSpots.slice(0, 5),
    missedItems: missedItems.slice(0, 5),
    branchBalance,
  };
}

// ---------- App-Level Camera & Microphone Permission Memory ----------

export const MEDIA_PERMISSIONS_STORAGE_KEY = 'rpg_os_media_permissions';

export const DEFAULT_MEDIA_PERMISSIONS: MediaPermissionsState = {
  cameraConfirmed: false,
  micConfirmed: false,
};

export function loadMediaPermissions(): MediaPermissionsState {
  try {
    const raw = localStorage.getItem(MEDIA_PERMISSIONS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_MEDIA_PERMISSIONS };
    const parsed = JSON.parse(raw) as Partial<MediaPermissionsState>;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_MEDIA_PERMISSIONS };
    return {
      cameraConfirmed: Boolean(parsed.cameraConfirmed),
      micConfirmed: Boolean(parsed.micConfirmed),
      cameraConfirmedAt:
        typeof parsed.cameraConfirmedAt === 'string' ? parsed.cameraConfirmedAt : undefined,
      micConfirmedAt:
        typeof parsed.micConfirmedAt === 'string' ? parsed.micConfirmedAt : undefined,
    };
  } catch {
    return { ...DEFAULT_MEDIA_PERMISSIONS };
  }
}

export function saveMediaPermissions(perms: MediaPermissionsState): void {
  try {
    localStorage.setItem(MEDIA_PERMISSIONS_STORAGE_KEY, JSON.stringify(perms));
  } catch {
    // Ignore storage quota/privacy mode failures
  }
}

export function formatMediaPermissionError(kind: 'camera' | 'mic', err?: unknown): string {
  const name =
    err && typeof err === 'object' && 'name' in err
      ? String((err as { name?: unknown }).name)
      : '';
  const code =
    err && typeof err === 'object' && 'error' in err
      ? String((err as { error?: unknown }).error)
      : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const combined = `${name} ${code} ${msg}`.toLowerCase();

  const deviceLabel = kind === 'camera' ? 'камере' : 'микрофону';
  const deviceNom = kind === 'camera' ? 'Камера' : 'Микрофон';

  if (
    combined.includes('notallowed') ||
    combined.includes('permission') ||
    combined.includes('denied') ||
    combined.includes('service-not-allowed')
  ) {
    return `Доступ к ${deviceLabel} запрещён браузером или ОС. Откройте настройки сайта (значок замка в адресной строке) и разрешите ${deviceNom.toLowerCase()}, затем повторите попытку.`;
  }
  if (
    combined.includes('notfound') ||
    combined.includes('audio-capture') ||
    combined.includes('devicesnotfound')
  ) {
    return `${deviceNom} не найден(а) на устройстве. Проверьте подключение или выберите загрузку файла/ручной ввод.`;
  }
  if (combined.includes('notreadable') || combined.includes('trackstart')) {
    return `${deviceNom} сейчас занят(а) другим приложением. Закройте другие вкладки/приложения и попробуйте снова.`;
  }
  if (combined.includes('unsupported') || combined.includes('not supported')) {
    return kind === 'mic'
      ? 'Голосовой ввод не поддерживается в этом браузере — введите текст вручную.'
      : 'Прямой вызов камеры не поддерживается в этом браузере — выберите фото из галереи.';
  }
  return `Не удалось получить доступ к ${deviceLabel}. Проверьте разрешения браузера/ОС и попробуйте снова.`;
}
