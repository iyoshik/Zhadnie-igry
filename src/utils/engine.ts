import type {
  ActionCategory,
  AutoDifficultyResult,
  BookItem,
  BookStatus,
  PlayerState,
  StatKey,
  StatMap,
  StrengthExerciseType,
} from '../types/rpg';

export const BOOK_STATUS_META: Record<
  BookStatus,
  {
    label: string;
    shortLabel: string;
    description: string;
  }
> = {
  not_started: {
    label: 'Не начато',
    shortLabel: 'Не начато',
    description: 'Источник ещё не открыт · 0%',
  },
  summary: {
    label: 'Краткое содержание / конспект',
    shortLabel: 'Конспект / выжимка',
    description: 'Изучена выжимка · даёт XP, баффы статов открываются после полного прочтения',
  },
  in_progress: {
    label: 'В процессе',
    shortLabel: 'В процессе',
    description: 'Чтение оригинала в процессе · честный процент прогресса',
  },
  completed: {
    label: 'Прочитано полностью',
    shortLabel: 'Прочитано полностью',
    description: 'Источник пройден целиком (100%) · постоянный бафф статов активен',
  },
};

export function resolveBookStatus(book: Partial<BookItem>): BookStatus {
  if (
    book.status === 'not_started' ||
    book.status === 'summary' ||
    book.status === 'in_progress' ||
    book.status === 'completed'
  ) {
    return book.status;
  }
  if (book.completed || (typeof book.progress === 'number' && book.progress >= 100)) {
    return 'completed';
  }
  if (typeof book.progress === 'number' && book.progress > 0) {
    return 'in_progress';
  }
  return 'not_started';
}

export const MIN_PROOF_LENGTH = 12;

export function validateProofText(
  text: string,
  minLength = MIN_PROOF_LENGTH
): { valid: boolean; trimmed: string; remaining: number; reason?: string } {
  const trimmed = text.trim();
  const remaining = Math.max(0, minLength - trimmed.length);
  if (remaining > 0) {
    return {
      valid: false,
      trimmed,
      remaining,
      reason: `Опишите факт/вывод (ещё минимум ${remaining} симв.)`,
    };
  }
  return { valid: true, trimmed, remaining: 0 };
}

export const STAT_META: Record<
  StatKey,
  {
    label: string;
    short: string;
    branch: 'body' | 'mind' | 'influence';
    branchLabel: string;
    benchmarkText: (val: number) => string;
    targetGoal: number;
  }
> = {
  strength: {
    label: 'Сила',
    short: 'СИЛ',
    branch: 'body',
    branchLabel: 'Тело',
    targetGoal: 75,
    benchmarkText: (v) =>
      v < 35
        ? 'База старта: 0 подтягиваний, 8 отжиманий, работа с собственным весом и резинками'
        : v < 55
          ? 'Уверенный прогресс: 3–6 чистых подтягиваний, 20+ отжиманий, брусья'
          : v < 75
            ? 'Атлетический уровень: 8–12 подтягиваний, крепкий мышечный корсет'
            : 'Цель достигнута (75+): 12–15+ подтягиваний, сухая масса ~80–82 кг, выраженный рельеф',
  },
  flexibility: {
    label: 'Гибкость',
    short: 'ГИБ',
    branch: 'body',
    branchLabel: 'Тело',
    targetGoal: 65,
    benchmarkText: (v) =>
      v < 40
        ? 'Базовая подвижность суставов, нужна ежедневная 10–15 мин разминка и растяжка'
        : v < 65
          ? 'Свободная амплитуда в плечах и тазобедренных, меньше зажимов от ноутбука'
          : 'Высокая мобильность, лёгкая осанка и быстрое восстановление связок',
  },
  endurance: {
    label: 'Выносливость',
    short: 'ВЫН',
    branch: 'body',
    branchLabel: 'Тело',
    targetGoal: 70,
    benchmarkText: (v) =>
      v < 40
        ? '25 приседаний за 60 сек, адаптация к маршруту 3 км до площадки и обратно'
        : v < 65
          ? 'Спокойные 6 км пешком/бегом + полная тренировка на брусьях без просадки пульса'
          : 'Высокий аэробный резерв, энергия держится до вечера даже в короткий зимний день',
  },
  intelligence: {
    label: 'Интеллект',
    short: 'ИНТ',
    branch: 'mind',
    branchLabel: 'Разум',
    targetGoal: 85,
    benchmarkText: (v) =>
      v < 75
        ? 'Сильный аналитический фундамент (71 на старте): архитектура AI-систем и английский A2→B1'
        : v < 85
          ? 'Уверенный AI-инженер: интеграции API, промпт-системы, рабочий English B1'
          : 'Экспертное системное мышление: собственные AI-продукты и свободный B2',
  },
  focus: {
    label: 'Фокус',
    short: 'ФОК',
    branch: 'mind',
    branchLabel: 'Разум',
    targetGoal: 75,
    benchmarkText: (v) =>
      v < 50
        ? 'Уязвим к недосыпу и лагам старого железа, нужны короткие сессии глубокой работы'
        : v < 70
          ? 'Стабильные 60–90 мин блоки Deep Work без отвлечений на телефон'
          : 'Лазерная концентрация, быстрое переключение задач без потери качества',
  },
  discipline: {
    label: 'Дисциплина',
    short: 'ДИС',
    branch: 'mind',
    branchLabel: 'Разум',
    targetGoal: 75,
    benchmarkText: (v) =>
      v < 45
        ? 'Формирование ритма: отбой до 22:50, ежедневный Shadowing и регулярность YouTube'
        : v < 70
          ? 'Устойчивые серии 14+ дней, действия выполняются на автопилоте даже без настроения'
          : 'Железная система: несокрушимый режим сна, тренировок и выпусков',
  },
  resilience: {
    label: 'Устойчивость',
    short: 'УСТ',
    branch: 'influence',
    branchLabel: 'Влияние',
    targetGoal: 75,
    benchmarkText: (v) =>
      v < 50
        ? 'Адаптация к зиме, отключениям света и финансовому прессингу на старте'
        : v < 70
          ? 'Спокойная реакция на форс-мажоры, быстрый возврат в строй после сбоев'
          : 'Антихрупкость: внешние кризисы превращаются в топливо и контент',
  },
  charisma: {
    label: 'Харизма',
    short: 'ХАР',
    branch: 'influence',
    branchLabel: 'Влияние',
    targetGoal: 80,
    benchmarkText: (v) =>
      v < 60
        ? 'Естественная подача в кадре «Усатый.ЖиФ» (54 на старте), рост уверенности в переговорах'
        : v < 75
          ? 'Узнаваемый стиль, сильное удержание зрителей и уверенные продажи бизнесу'
          : 'Магнит для аудитории и клиентов: высокий отклик, лидерский голос',
  },
  mastery: {
    label: 'Мастерство',
    short: 'МАС',
    branch: 'influence',
    branchLabel: 'Влияние',
    targetGoal: 80,
    benchmarkText: (v) =>
      v < 50
        ? 'Первые коммерческие AI-автоматизации, монтаж и системный рост канала'
        : v < 70
          ? 'Надёжный стек AI-разработчика, стабильный доход к цели $1 000/мес'
          : 'Высокий чек, масштабируемые AI-ассистенты и сильный личный бренд',
  },
};

export const STAT_KEYS: StatKey[] = [
  'strength',
  'flexibility',
  'endurance',
  'intelligence',
  'focus',
  'discipline',
  'resilience',
  'charisma',
  'mastery',
];

// Cross-Influence Matrix
export const CROSS_INFLUENCE: Record<
  ActionCategory,
  {
    label: string;
    weights: Partial<Record<StatKey, number>>;
  }
> = {
  strength_workout: {
    label: 'Силовая тренировка',
    weights: { strength: 0.5, endurance: 0.25, discipline: 0.25 },
  },
  road_3km: {
    label: 'Дорога 3 км',
    weights: { endurance: 0.55, resilience: 0.25, flexibility: 0.2 },
  },
  yoga_stretch: {
    label: 'Йога / Растяжка',
    weights: { flexibility: 0.55, resilience: 0.25, focus: 0.2 },
  },
  meditation_thoughts: {
    label: 'Медитация / Мысли',
    weights: { focus: 0.45, resilience: 0.35, intelligence: 0.2 },
  },
  english: {
    label: 'Английский A2→B1',
    weights: { intelligence: 0.6, focus: 0.2, discipline: 0.2 },
  },
  sales_finance: {
    label: 'Продажи / Финансы',
    weights: { mastery: 0.5, charisma: 0.3, resilience: 0.2 },
  },
  youtube: {
    label: 'YouTube «Усатый.ЖиФ»',
    weights: { charisma: 0.4, mastery: 0.4, discipline: 0.2 },
  },
};

export function getSleepMultiplier(sleepHours: number): {
  multiplier: number;
  label: string;
  isDebuff: boolean;
} {
  if (sleepHours < 6.5) {
    return {
      multiplier: 0.78,
      label: 'Дебафф недосыпа (< 6.5 ч)',
      isDebuff: true,
    };
  }
  if (sleepHours < 7.2) {
    return {
      multiplier: 0.94,
      label: 'Неполный сон (6.5–7.1 ч)',
      isDebuff: false,
    };
  }
  if (sleepHours < 8.0) {
    return {
      multiplier: 1.0,
      label: 'Нормальный сон (7.2–7.9 ч)',
      isDebuff: false,
    };
  }
  return {
    multiplier: 1.08,
    label: 'Полное восстановление (8+ ч)',
    isDebuff: false,
  };
}

export function getMoraleMultiplier(moraleBoostActive: boolean): number {
  return moraleBoostActive ? 1.15 : 1.0;
}

export function getStreakMultiplier(streakDays: number): number {
  // Up to +35% (+5% per day, capped at 7 days = 1.35x)
  const bonus = Math.min(0.35, Math.max(0, streakDays) * 0.05);
  return Number((1 + bonus).toFixed(2));
}

export function getAntiFarmMultiplier(repeatCountToday: number): number {
  // 0.65^(n-1), where repeatCountToday = n - 1 (0 repeats before => 1.0, 1 repeat before => 0.65, 2 => 0.4225)
  return Number(Math.pow(0.65, Math.max(0, repeatCountToday)).toFixed(3));
}

export function getRelapseMultiplier(relapseControl?: PlayerState['relapseControl']): {
  multiplier: number;
  isDebuff: boolean;
  label: string;
} {
  if (relapseControl?.debuffActive) {
    const mult =
      typeof relapseControl.penaltyMultiplier === 'number' &&
      relapseControl.penaltyMultiplier > 0 &&
      relapseControl.penaltyMultiplier < 1
        ? relapseControl.penaltyMultiplier
        : 0.75;
    return {
      multiplier: mult,
      isDebuff: true,
      label: `Дебафф срыва (${mult.toFixed(2)}×) — закройте Квест возврата`,
    };
  }
  return {
    multiplier: 1.0,
    isDebuff: false,
    label: 'Чистый контур (1.00×)',
  };
}

export function calculateWalkingAutoC(totalMinutesToday: number): AutoDifficultyResult {
  const mins = Math.max(0, Math.round(totalMinutesToday));
  if (mins <= 0) {
    return { c: 0, tierLabel: 'Нет факта', factSummary: '0 мин ходьбы' };
  }
  if (mins < 20) {
    return { c: 0.8, tierLabel: 'Лёгкий шаг', factSummary: `${mins} мин ходьбы` };
  }
  if (mins <= 49) {
    return { c: 1.0, tierLabel: 'База', factSummary: `${mins} мин ходьбы` };
  }
  if (mins <= 89) {
    return { c: 1.5, tierLabel: 'Вызов', factSummary: `${mins} мин ходьбы` };
  }
  return { c: 2.0, tierLabel: 'Предел', factSummary: `${mins} мин ходьбы` };
}

export function calculateFocusAutoC(minutes: number): AutoDifficultyResult {
  const mins = Math.max(0, Math.round(minutes));
  if (mins <= 0) {
    return { c: 0, tierLabel: 'Нет факта', factSummary: '0 мин' };
  }
  if (mins < 20) {
    return { c: 0.8, tierLabel: 'Лёгкий шаг', factSummary: `${mins} мин` };
  }
  if (mins <= 44) {
    return { c: 1.0, tierLabel: 'База', factSummary: `${mins} мин` };
  }
  if (mins <= 89) {
    return { c: 1.5, tierLabel: 'Вызов', factSummary: `${mins} мин` };
  }
  return { c: 2.0, tierLabel: 'Предел', factSummary: `${mins} мин` };
}

export function getExerciseBaseline(
  benchmarks: PlayerState['benchmarks'],
  exercise: StrengthExerciseType
): { base: number; label: string } {
  if (exercise === 'pushups') {
    return { base: benchmarks.pushups, label: 'отжиманий' };
  }
  if (exercise === 'squats') {
    return { base: benchmarks.squats60s, label: 'приседаний' };
  }
  return { base: benchmarks.pullups, label: 'подтягиваний' };
}

export function calculateStrengthAutoC(
  reps: number,
  benchmarks: PlayerState['benchmarks'],
  exercise: StrengthExerciseType,
  isExplicitRecord = false
): AutoDifficultyResult {
  const count = Math.max(0, Math.round(reps));
  const { base, label } = getExerciseBaseline(benchmarks, exercise);

  // Strict anti-fake rule: 0 reps can NEVER grant a record or XP
  if (count <= 0) {
    return {
      c: 0,
      tierLabel: 'Нет факта',
      factSummary: `0 ${label} (нужно ≥ 1 повт.)`,
      isRecord: false,
    };
  }

  // Starting pullups baseline is 0: >= 1 clean rep is a true personal record
  if (base <= 0) {
    return {
      c: 2.0,
      tierLabel: 'Предел · Личный рекорд',
      factSummary: `${count} ${label} (первый рекорд!)`,
      isRecord: true,
    };
  }

  const pct = Math.round((count / base) * 100);
  const validExplicitRecord = isExplicitRecord && count > base;

  if (pct > 135 || validExplicitRecord) {
    return {
      c: 2.0,
      tierLabel: validExplicitRecord ? 'Предел · Личный рекорд' : 'Предел',
      factSummary: `${count} ${label} (${pct}% базы)`,
      isRecord: validExplicitRecord || count > base,
    };
  }
  if (pct >= 106) {
    return {
      c: 1.5,
      tierLabel: 'Вызов',
      factSummary: `${count} ${label} (${pct}% базы)`,
      isRecord: count > base,
    };
  }
  if (pct >= 70) {
    return {
      c: 1.0,
      tierLabel: 'База',
      factSummary: `${count} ${label} (${pct}% базы)`,
      isRecord: false,
    };
  }
  return {
    c: 0.8,
    tierLabel: 'Лёгкий шаг',
    factSummary: `${count} ${label} (${pct}% базы)`,
    isRecord: false,
  };
}

export interface ActionScoreBreakdown {
  baseXp: number;
  difficultyC: number;
  sleepMult: number;
  moraleMult: number;
  streakMult: number;
  antiFarmMult: number;
  relapseMult: number;
  totalMultiplier: number;
  finalXp: number;
  formulaText: string;
  statDeltas: Partial<Record<StatKey, number>>;
}

export function calculateActionScore(
  state: PlayerState,
  baseXp: number,
  category: ActionCategory,
  autoDifficultyC?: number
): ActionScoreBreakdown {
  const difficultyC = typeof autoDifficultyC === 'number' ? autoDifficultyC : state.lastAutoDifficulty?.c ?? 1.0;
  const sleepMult = getSleepMultiplier(state.owner.sleepHours).multiplier;
  const moraleMult = getMoraleMultiplier(state.moraleBoostActive);
  const streakMult = getStreakMultiplier(state.streakDays);
  const repeats = state.todayCategoryCounts[category] ?? 0;
  const antiFarmMult = getAntiFarmMultiplier(repeats);
  const relapseMult = getRelapseMultiplier(state.relapseControl).multiplier;

  if (difficultyC <= 0 || baseXp <= 0) {
    return {
      baseXp,
      difficultyC: 0,
      sleepMult,
      moraleMult,
      streakMult,
      antiFarmMult,
      relapseMult,
      totalMultiplier: 0,
      finalXp: 0,
      formulaText: `База ${baseXp} × Авто-C 0.0× = 0 XP (нужен ненулевой факт)`,
      statDeltas: {},
    };
  }

  const totalMultiplier =
    difficultyC * sleepMult * moraleMult * streakMult * antiFarmMult * relapseMult;
  const finalXp = Math.max(1, Math.round(baseXp * totalMultiplier));

  // Convert XP into tangible 1-100 stat progression
  const statPool = finalXp / 45;
  const weights = CROSS_INFLUENCE[category].weights;
  const statDeltas: Partial<Record<StatKey, number>> = {};

  for (const [key, weight] of Object.entries(weights) as [StatKey, number][]) {
    statDeltas[key] = Number((statPool * weight).toFixed(2));
  }

  const formulaText =
    `База ${baseXp} × Авто-C ${difficultyC.toFixed(1)}× × Сон ${sleepMult.toFixed(2)}× × Мораль ${moraleMult.toFixed(2)}× × Серия ${streakMult.toFixed(2)}× × Повтор ${antiFarmMult.toFixed(2)}× × Срыв ${relapseMult.toFixed(2)}× = +${finalXp} XP`;

  return {
    baseXp,
    difficultyC,
    sleepMult,
    moraleMult,
    streakMult,
    antiFarmMult,
    relapseMult,
    totalMultiplier: Number(totalMultiplier.toFixed(2)),
    finalXp,
    formulaText,
    statDeltas,
  };
}

export function getLevelInfo(totalXp: number): {
  level: number;
  currentLevelXp: number;
  xpForNextLevel: number;
  progressPct: number;
} {
  let level = 1;
  let remaining = totalXp;
  let required = 250;

  while (remaining >= required) {
    remaining -= required;
    level += 1;
    required = Math.round(250 + (level - 1) * 90);
  }

  return {
    level,
    currentLevelXp: Math.round(remaining),
    xpForNextLevel: required,
    progressPct: Math.min(100, Math.round((remaining / required) * 100)),
  };
}

export function computeEffectiveStats(state: PlayerState): {
  base: StatMap;
  gearBonus: StatMap;
  bookBonus: StatMap;
  confirmedTotal: StatMap;
  previewTotal: StatMap;
  total: StatMap;
  confirmedAverageRating: number;
  previewAverageRating: number;
  averageRating: number;
  isPreviewActive: boolean;
} {
  const gearBonus: StatMap = {
    strength: 0,
    flexibility: 0,
    endurance: 0,
    intelligence: 0,
    focus: 0,
    discipline: 0,
    resilience: 0,
    charisma: 0,
    mastery: 0,
  };

  const bookBonus: StatMap = {
    strength: 0,
    flexibility: 0,
    endurance: 0,
    intelligence: 0,
    focus: 0,
    discipline: 0,
    resilience: 0,
    charisma: 0,
    mastery: 0,
  };

  for (const item of state.inventory) {
    if (item.owned && item.equipped) {
      for (const key of STAT_KEYS) {
        gearBonus[key] += item.bonuses[key] ?? 0;
      }
    }
  }

  for (const book of state.books) {
    const status = resolveBookStatus(book);
    if (status === 'completed') {
      for (const key of STAT_KEYS) {
        bookBonus[key] += book.bonuses[key] ?? 0;
      }
    }
  }

  const confirmedTotal = { ...state.baseStats };
  for (const key of STAT_KEYS) {
    const raw = state.baseStats[key] + gearBonus[key] + bookBonus[key];
    confirmedTotal[key] = Math.min(100, Math.max(1, Number(raw.toFixed(1))));
  }

  const previewTotal = { ...confirmedTotal };
  previewTotal.strength = Math.max(previewTotal.strength, 75);
  previewTotal.endurance = Math.max(previewTotal.endurance, 68);
  previewTotal.discipline = Math.max(previewTotal.discipline, 72);
  previewTotal.charisma = Math.max(previewTotal.charisma, 74);

  const confirmedSum = STAT_KEYS.reduce((acc, k) => acc + confirmedTotal[k], 0);
  const previewSum = STAT_KEYS.reduce((acc, k) => acc + previewTotal[k], 0);
  const confirmedAverageRating = Math.round(confirmedSum / STAT_KEYS.length);
  const previewAverageRating = Math.round(previewSum / STAT_KEYS.length);

  const total = state.goalPreviewStr75 ? previewTotal : confirmedTotal;
  const averageRating = state.goalPreviewStr75 ? previewAverageRating : confirmedAverageRating;

  return {
    base: state.baseStats,
    gearBonus,
    bookBonus,
    confirmedTotal,
    previewTotal,
    total,
    confirmedAverageRating,
    previewAverageRating,
    averageRating,
    isPreviewActive: state.goalPreviewStr75,
  };
}

// Mifflin-St Jeor Equation for Male: 10*weight(kg) + 6.25*height(cm) - 5*age + 5
// For Vladimir: 10*75.3 + 6.25*183 - 5*35 + 5 = 753 + 1143.75 - 175 + 5 = 1726.75 -> 1727 kcal
export function calculateNutritionTargets(weightKg: number, heightCm: number, age: number) {
  const bmr = Math.round(10 * weightKg + 6.25 * heightCm - 5 * age + 5);
  // Active + lean bulk surplus (~1.65x multiplier -> ~2850 kcal for 1727 BMR)
  const bulkCalories = Math.round(bmr * 1.65);
  const proteinGrams = Math.round(weightKg * 1.9); // ~143g for 75.3 kg
  const fatGrams = Math.round(weightKg * 1.1); // ~83g
  const carbsGrams = Math.max(150, Math.round((bulkCalories - proteinGrams * 4 - fatGrams * 9) / 4));

  return {
    bmr,
    bulkCalories,
    proteinGrams,
    fatGrams,
    carbsGrams,
  };
}

export function getStatRankLabel(value: number): string {
  if (value >= 85) return 'Легенда';
  if (value >= 70) return 'Мастер';
  if (value >= 55) return 'Специалист';
  if (value >= 40) return 'Адепт';
  return 'Точка А';
}
