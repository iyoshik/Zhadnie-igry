import type {
  ActionCategory,
  AutoDifficultyResult,
  BookItem,
  BookStatus,
  PlayerState,
  ProofTierId,
  RelapseRecord,
  RelapseRecoveryQuestProgress,
  StatKey,
  StatMap,
  StrengthExerciseType,
} from '../types/rpg';
import { computeCrossScreenAntiFarm } from './eventLedger';
import { evaluateProofEvidence, PROOF_TIER_META } from './proofTiers';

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
  isStabilizing: boolean;
  synergyRampFactor: 0 | 0.5 | 1;
  label: string;
} {
  const hasUnresolved = Boolean(relapseControl?.history?.some((r) => !r.resolved));
  if (relapseControl?.debuffActive || hasUnresolved) {
    const mult =
      typeof relapseControl?.penaltyMultiplier === 'number' &&
      relapseControl.penaltyMultiplier > 0 &&
      relapseControl.penaltyMultiplier < 1
        ? relapseControl.penaltyMultiplier
        : 0.75;
    return {
      multiplier: mult,
      isDebuff: true,
      isStabilizing: false,
      synergyRampFactor: 0,
      label: `Дебафф срыва (${mult.toFixed(2)}×) — закройте 3-шаговый Квест возврата`,
    };
  }

  const hasPastRelapse = Boolean(relapseControl?.history && relapseControl.history.length > 0);
  const cleanDays = relapseControl?.cleanDaysStreak ?? 0;
  if (hasPastRelapse && cleanDays < 3) {
    return {
      multiplier: 0.92,
      isDebuff: false,
      isStabilizing: true,
      synergyRampFactor: 0.5,
      label: `Стабилизация после возврата (0.92× · сеты 50% · до 3 чистых дн.: ${cleanDays}/3)`,
    };
  }

  return {
    multiplier: 1.0,
    isDebuff: false,
    isStabilizing: false,
    synergyRampFactor: 1,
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

export type SystemContourMode =
  | 'normal'
  | 'sleep_deprived'
  | 'relapse_lock'
  | 'plan_b_blackout';

export interface CategoryCascadeEffect {
  multiplier: number;
  reason: string;
  resourceDelta: { hp: number; mana: number; spirit: number };
  highStrainRestricted: boolean;
  restrictionHint?: string;
}

export interface SystemCascadeState {
  contourMode: SystemContourMode;
  contourLabel: string;
  contourSummary: string;
  effectiveHp: number;
  effectiveMana: number;
  effectiveSpirit: number;
  sleepMult: number;
  effectiveMoraleMult: number;
  effectiveStreakMult: number;
  relapseMult: number;
  isStabilizing: boolean;
  synergyRampFactor: 0 | 0.5 | 1;
  synergyBonusAllowed: boolean;
  synergyBlockReason?: string;
  activePenalties: string[];
  activeBonuses: string[];
  getCategoryEffect: (category: ActionCategory, difficultyC?: number) => CategoryCascadeEffect;
}

/**
 * Cascading state & resource engine:
 * Links sleep/deprivation, HP / Mana / Spirit, relapses, and Blackout / Plan B
 * so contour health dynamically changes action efficiency, morale/streak ceilings,
 * resource spend/recovery, and set bonus availability.
 */
export function evaluateSystemCascade(state: PlayerState): SystemCascadeState {
  const sleepInfo = getSleepMultiplier(state.owner.sleepHours);
  const relapseInfo = getRelapseMultiplier(state.relapseControl);
  const isBlackout = Boolean(state.owner.blackoutMode);
  const isSleepDeprived = state.owner.sleepHours < 6.5;
  const isSevereDeprivation = state.owner.sleepHours < 6.0;

  // Cascade sleep & relapse into effective operational resources (no dummy variables)
  const sleepHpShift = isSleepDeprived ? -10 : state.owner.sleepHours >= 8.0 ? 6 : 0;
  const sleepManaShift = isSevereDeprivation ? -22 : isSleepDeprived ? -15 : state.owner.sleepHours >= 8.0 ? 5 : 0;
  const relapseManaShift = relapseInfo.isDebuff ? -18 : 0;
  const relapseSpiritShift = relapseInfo.isDebuff ? -20 : 0;
  const blackoutManaShift = isBlackout ? -8 : 0;

  const effectiveHp = Math.min(100, Math.max(5, Math.round(state.resources.hp + sleepHpShift)));
  const manaCap = isSleepDeprived ? 72 : 100;
  const effectiveMana = Math.min(
    manaCap,
    Math.max(5, Math.round(state.resources.mana + sleepManaShift + relapseManaShift + blackoutManaShift))
  );
  const effectiveSpirit = Math.min(
    100,
    Math.max(5, Math.round(state.resources.spirit + relapseSpiritShift))
  );

  // Morale & streak cascade ceilings
  let effectiveMoraleMult = getMoraleMultiplier(state.moraleBoostActive);
  if (relapseInfo.isDebuff || effectiveSpirit < 35) {
    effectiveMoraleMult = 1.0;
  } else if (isSevereDeprivation && effectiveMoraleMult > 1.05) {
    effectiveMoraleMult = 1.05;
  }

  let effectiveStreakMult = getStreakMultiplier(state.streakDays);
  if (relapseInfo.isDebuff) {
    effectiveStreakMult = 1.0;
  } else if (effectiveSpirit < 35) {
    effectiveStreakMult = Math.min(effectiveStreakMult, 1.15);
  }

  // Relapse lock & smooth recovery ramp for synergy sets:
  // 0% while 3-step Recovery Quest is open -> 50% during stabilization (<3 clean days) -> 100% full contour
  const synergyRampFactor: 0 | 0.5 | 1 = relapseInfo.synergyRampFactor;
  const synergyBonusAllowed = synergyRampFactor > 0;
  const synergyBlockReason =
    synergyRampFactor === 0
      ? 'Бонусы сетов заблокированы (0%): активен срыв / не закрыты все 3 шага Квеста возврата.'
      : undefined;

  // Contour mode resolution (priority: relapse_lock > plan_b_blackout > sleep_deprived > normal)
  const contourMode: SystemContourMode = relapseInfo.isDebuff
    ? 'relapse_lock'
    : isBlackout
      ? 'plan_b_blackout'
      : isSleepDeprived
        ? 'sleep_deprived'
        : 'normal';

  const activePenalties: string[] = [];
  const activeBonuses: string[] = [];

  if (isSleepDeprived) {
    activePenalties.push(`Недосып ${state.owner.sleepHours.toFixed(1)} ч → потолок Mana ${manaCap}, HP −10`);
  } else if (state.owner.sleepHours >= 8.0) {
    activeBonuses.push('Сон 8+ ч → +6 HP / +5 Mana');
  }
  if (relapseInfo.isDebuff) {
    activePenalties.push(`Срыв (${relapseInfo.multiplier.toFixed(2)}×) → мораль/серия 1.00×, сеты 0%, ворота уровней закрыты`);
  } else if (relapseInfo.isStabilizing) {
    activePenalties.push(
      `Стабилизация после возврата (${relapseInfo.multiplier.toFixed(2)}×) → сеты 50% до 3 чистых дн. (${state.relapseControl.cleanDaysStreak}/3)`
    );
  }
  if (isBlackout) {
    activeBonuses.push('Блэкаут / План Б → автономные действия (тело, дорога, фокус) ×1.12 и +2 Дух');
    activePenalties.push('Блэкаут → онлайн/экранные задачи ×0.88 и повышенный расход Mana');
  }
  if (effectiveHp < 40) {
    activePenalties.push(`Низкий HP (${effectiveHp}) → тяжёлые силовые ×0.85, приоритет восстановлению`);
  } else if (effectiveHp >= 75) {
    activeBonuses.push(`Тонус HP (${effectiveHp}) → силовые/дорога ×1.05`);
  }
  if (effectiveMana < 40) {
    activePenalties.push(`Низкая Mana (${effectiveMana}) → умственные задачи ×0.85, медитация усилена ×1.10`);
  } else if (effectiveMana >= 75) {
    activeBonuses.push(`Ясность Mana (${effectiveMana}) → фокус/код/EN ×1.05`);
  }
  if (effectiveSpirit < 35) {
    activePenalties.push(`Низкий Дух (${effectiveSpirit}) → мораль снята, серия ограничена 1.15×`);
  } else if (effectiveSpirit >= 80) {
    activeBonuses.push(`Стойкий Дух (${effectiveSpirit}) → все действия ×1.04`);
  }

  const contourLabel =
    contourMode === 'relapse_lock'
      ? 'Откат срыва (нужен возврат)'
      : contourMode === 'plan_b_blackout'
        ? 'Блэкаут · План Б'
        : contourMode === 'sleep_deprived'
          ? 'Режим недосыпа'
          : 'Рабочий контур';

  const contourSummary =
    contourMode === 'relapse_lock'
      ? 'Закройте все 3 шага Квеста возврата, чтобы перейти в стабилизацию (0.92× / сеты 50%) и вернуть полный контур.'
      : relapseInfo.isStabilizing
        ? `Плавный возврат после срыва: множитель 0.92× и сеты 50%. Удержите 3 чистых дня (${state.relapseControl.cleanDaysStreak}/3) для 1.00× и 100% сетов.`
        : contourMode === 'plan_b_blackout'
          ? 'Автономные блоки (тело, дорога 3 км, медитация) усилены ×1.12; экранные задачи ослаблены ×0.88.'
          : contourMode === 'sleep_deprived'
            ? `Потолок фокуса снижен до ${manaCap} Mana — лучше короткие шаги и восстановление вместо перегруза.`
            : 'Все контуры открыты: ресурсы, сон и чистая серия работают в полную силу.';

  const getCategoryEffect = (category: ActionCategory, difficultyC = 1.0): CategoryCascadeEffect => {
    const isBodyAction = category === 'strength_workout' || category === 'road_3km';
    const isRecoveryAction = category === 'yoga_stretch' || category === 'meditation_thoughts';
    const isOnlineScreenAction =
      category === 'sales_finance' || category === 'youtube' || category === 'english';

    let mult = 1.0;
    const reasons: string[] = [];
    let highStrainRestricted = false;
    let restrictionHint: string | undefined;

    // Resource cascade
    if (isBodyAction) {
      if (effectiveHp < 40) {
        mult *= 0.85;
        reasons.push(`HP ${effectiveHp} (<40) ×0.85`);
        if (difficultyC >= 1.5) {
          highStrainRestricted = true;
          restrictionHint = `Низкий HP (${effectiveHp}): высокая нагрузка (Авто-C ≥1.5×) режется каскадом; лучше восстановление/растяжка.`;
        }
      } else if (effectiveHp >= 75) {
        mult *= 1.05;
        reasons.push('HP≥75 ×1.05');
      }
    } else if (isOnlineScreenAction) {
      if (effectiveMana < 40) {
        mult *= 0.85;
        reasons.push(`Mana ${effectiveMana} (<40) ×0.85`);
        if (difficultyC >= 1.5) {
          highStrainRestricted = true;
          restrictionHint = `Низкая Mana (${effectiveMana}): глубокие сессии перегружают контур; сначала медитация/сон.`;
        }
      } else if (effectiveMana >= 75) {
        mult *= 1.05;
        reasons.push('Mana≥75 ×1.05');
      }
    } else if (isRecoveryAction) {
      if ((category === 'yoga_stretch' && effectiveHp < 45) || (category === 'meditation_thoughts' && effectiveMana < 45)) {
        mult *= 1.1;
        reasons.push('Приоритет восстановления ×1.10');
      }
    }

    if (effectiveSpirit >= 80) {
      mult *= 1.04;
      reasons.push('Дух≥80 ×1.04');
    }

    // Blackout / Plan B cascade
    if (isBlackout) {
      if (isBodyAction || isRecoveryAction) {
        mult *= 1.12;
        reasons.push('План Б (автоном) ×1.12');
      } else if (isOnlineScreenAction) {
        mult *= 0.88;
        reasons.push('Блэкаут (экран) ×0.88');
      }
    }

    // Realistic resource deltas (spend on heavy strain, recover on restorative actions)
    const heavyStrain = difficultyC >= 1.5;
    let hpDelta = category === 'yoga_stretch' ? 6 : isBodyAction ? (heavyStrain ? -4 : 1) : 0;
    let manaDelta =
      category === 'meditation_thoughts'
        ? 8
        : isOnlineScreenAction
          ? heavyStrain
            ? isBlackout
              ? -7
              : -4
            : isBlackout
              ? -3
              : -1
          : 1;
    let spiritDelta = isBlackout && (isBodyAction || isRecoveryAction) ? 4 : 2;
    if (isRecoveryAction && relapseInfo.isDebuff) {
      spiritDelta += 2;
    }

    return {
      multiplier: Number(mult.toFixed(2)),
      reason: reasons.length > 0 ? reasons.join(' · ') : 'Базовый контур ×1.00',
      resourceDelta: { hp: hpDelta, mana: manaDelta, spirit: spiritDelta },
      highStrainRestricted,
      restrictionHint,
    };
  };

  return {
    contourMode,
    contourLabel,
    contourSummary,
    effectiveHp,
    effectiveMana,
    effectiveSpirit,
    sleepMult: sleepInfo.multiplier,
    effectiveMoraleMult,
    effectiveStreakMult,
    relapseMult: relapseInfo.multiplier,
    isStabilizing: relapseInfo.isStabilizing,
    synergyRampFactor,
    synergyBonusAllowed,
    synergyBlockReason,
    activePenalties,
    activeBonuses,
    getCategoryEffect,
  };
}

export const DEFAULT_RECOVERY_ANCHOR_DAYS = 2;

export function createInitialRecoveryProgress(
  targetDays = DEFAULT_RECOVERY_ANCHOR_DAYS
): RelapseRecoveryQuestProgress {
  return {
    step1DigitalSilenceSleep: { completed: false },
    step2RootCausePhysical: { completed: false },
    step3AnchorStreak: {
      targetDays,
      completedDates: [],
      proofsByDate: {},
      completed: false,
    },
  };
}

export function normalizeRelapseRecoveryProgress(
  record?: RelapseRecord | null
): RelapseRecoveryQuestProgress {
  const base = createInitialRecoveryProgress();
  if (!record) return base;
  if (record.resolved) {
    return {
      step1DigitalSilenceSleep: {
        completed: true,
        proofText: record.recoveryProgress?.step1DigitalSilenceSleep?.proofText ?? record.recoveryProof,
        completedAt: record.recoveryProgress?.step1DigitalSilenceSleep?.completedAt ?? record.resolvedAt,
        isoDate: record.recoveryProgress?.step1DigitalSilenceSleep?.isoDate ?? record.isoDate,
      },
      step2RootCausePhysical: {
        completed: true,
        proofText: record.recoveryProgress?.step2RootCausePhysical?.proofText ?? record.recoveryProof,
        completedAt: record.recoveryProgress?.step2RootCausePhysical?.completedAt ?? record.resolvedAt,
        isoDate: record.recoveryProgress?.step2RootCausePhysical?.isoDate ?? record.isoDate,
      },
      step3AnchorStreak: {
        targetDays: record.recoveryProgress?.step3AnchorStreak?.targetDays ?? DEFAULT_RECOVERY_ANCHOR_DAYS,
        completedDates: record.recoveryProgress?.step3AnchorStreak?.completedDates ?? [],
        proofsByDate: record.recoveryProgress?.step3AnchorStreak?.proofsByDate ?? {},
        completed: true,
        completedAt: record.recoveryProgress?.step3AnchorStreak?.completedAt ?? record.resolvedAt,
      },
    };
  }
  const rp = record.recoveryProgress;
  if (!rp) return base;
  const targetDays = Math.max(
    2,
    Math.round(Number(rp.step3AnchorStreak?.targetDays) || DEFAULT_RECOVERY_ANCHOR_DAYS)
  );
  const completedDates = Array.isArray(rp.step3AnchorStreak?.completedDates)
    ? Array.from(
        new Set(
          rp.step3AnchorStreak.completedDates.filter(
            (d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)
          )
        )
      ).sort()
    : [];
  return {
    step1DigitalSilenceSleep: {
      completed: Boolean(rp.step1DigitalSilenceSleep?.completed),
      proofText: rp.step1DigitalSilenceSleep?.proofText,
      completedAt: rp.step1DigitalSilenceSleep?.completedAt,
      isoDate: rp.step1DigitalSilenceSleep?.isoDate,
    },
    step2RootCausePhysical: {
      completed: Boolean(rp.step2RootCausePhysical?.completed),
      proofText: rp.step2RootCausePhysical?.proofText,
      completedAt: rp.step2RootCausePhysical?.completedAt,
      isoDate: rp.step2RootCausePhysical?.isoDate,
    },
    step3AnchorStreak: {
      targetDays,
      completedDates,
      proofsByDate:
        rp.step3AnchorStreak?.proofsByDate && typeof rp.step3AnchorStreak.proofsByDate === 'object'
          ? { ...rp.step3AnchorStreak.proofsByDate }
          : {},
      completed: Boolean(rp.step3AnchorStreak?.completed || completedDates.length >= targetDays),
      completedAt: rp.step3AnchorStreak?.completedAt,
    },
  };
}

export interface RecoveryQuestSummary {
  completedSteps: number;
  totalSteps: 3;
  currentStep: 1 | 2 | 3;
  anchorDaysDone: number;
  anchorDaysTarget: number;
  isComplete: boolean;
  progress: RelapseRecoveryQuestProgress;
}

export function getRecoveryQuestProgressSummary(
  record?: RelapseRecord | null
): RecoveryQuestSummary {
  const progress = normalizeRelapseRecoveryProgress(record);
  const s1 = progress.step1DigitalSilenceSleep.completed;
  const s2 = progress.step2RootCausePhysical.completed;
  const s3 = progress.step3AnchorStreak.completed;
  const completedSteps = (s1 ? 1 : 0) + (s2 ? 1 : 0) + (s3 ? 1 : 0);
  const currentStep: 1 | 2 | 3 = !s1 ? 1 : !s2 ? 2 : 3;
  return {
    completedSteps,
    totalSteps: 3,
    currentStep,
    anchorDaysDone: progress.step3AnchorStreak.completedDates.length,
    anchorDaysTarget: progress.step3AnchorStreak.targetDays,
    isComplete: s1 && s2 && s3,
    progress,
  };
}

export interface ActionScoreContext {
  title?: string;
  proofText?: string;
  artifactUrl?: string;
  hasPhoto?: boolean;
  hasTimerOrStructuredLog?: boolean;
  hasVoiceInput?: boolean;
  proofTierOverride?: ProofTierId;
  extraActionRepeatsToday?: number;
}

export interface ActionScoreBreakdown {
  baseXp: number;
  difficultyC: number;
  sleepMult: number;
  moraleMult: number;
  streakMult: number;
  antiFarmMult: number;
  antiFarmSummary: string;
  semanticActionTag: string;
  hardCappedToZero: boolean;
  relapseMult: number;
  cascadeMult: number;
  proofTier: ProofTierId;
  proofTierLabel: string;
  proofTierMult: number;
  statGrowthMult: number;
  cascadeReason: string;
  resourceDelta: { hp: number; mana: number; spirit: number };
  highStrainRestricted: boolean;
  restrictionHint?: string;
  totalMultiplier: number;
  finalXp: number;
  formulaText: string;
  statDeltas: Partial<Record<StatKey, number>>;
}

export function calculateActionScore(
  state: PlayerState,
  baseXp: number,
  category: ActionCategory,
  autoDifficultyC?: number,
  context?: ActionScoreContext
): ActionScoreBreakdown {
  const difficultyC = typeof autoDifficultyC === 'number' ? autoDifficultyC : state.lastAutoDifficulty?.c ?? 1.0;
  const cascade = evaluateSystemCascade(state);
  const sleepMult = cascade.sleepMult;
  const moraleMult = cascade.effectiveMoraleMult;
  const streakMult = cascade.effectiveStreakMult;

  // Unified EventLog-backed cross-screen anti-farm (category + cross-screen semantic repeats + light task fatigue)
  const crossAntiFarm = computeCrossScreenAntiFarm(state, {
    category,
    title: context?.title ?? '',
    proofText: context?.proofText,
    difficultyC,
    extraActionRepeatsToday: context?.extraActionRepeatsToday,
  });
  const antiFarmMult = crossAntiFarm.effectiveAntiFarmMult;

  // Unified Proof-of-Action tier weight
  const hasExplicitProofContext = Boolean(
    context?.proofTierOverride ||
      (context?.proofText && context.proofText.trim().length > 0) ||
      context?.artifactUrl ||
      context?.hasPhoto ||
      context?.hasTimerOrStructuredLog ||
      context?.hasVoiceInput
  );
  const proofEval = context?.proofTierOverride
    ? {
        tier: context.proofTierOverride,
        meta: PROOF_TIER_META[context.proofTierOverride],
      }
    : hasExplicitProofContext
      ? evaluateProofEvidence({
          proofText: context?.proofText,
          artifactUrl: context?.artifactUrl,
          hasPhoto: context?.hasPhoto,
          hasTimerOrStructuredLog: context?.hasTimerOrStructuredLog,
          hasVoiceInput: context?.hasVoiceInput,
        })
      : {
          tier: 'log_timer' as ProofTierId,
          meta: PROOF_TIER_META.log_timer,
        };
  const proofTier = proofEval.tier;
  const proofTierMeta = proofEval.meta;
  const proofTierMult = proofTierMeta.multiplier;
  const proofTierLabel = `${proofTierMeta.shortCode} ${proofTierMeta.label} (${proofTierMult.toFixed(2)}×)`;

  const relapseMult = cascade.relapseMult;
  const catEffect = cascade.getCategoryEffect(category, difficultyC);
  const cascadeMult = catEffect.multiplier;
  const statGrowthMult = catEffect.highStrainRestricted ? 0.85 : 1.0;

  if (difficultyC <= 0 || baseXp <= 0) {
    return {
      baseXp,
      difficultyC: 0,
      sleepMult,
      moraleMult,
      streakMult,
      antiFarmMult,
      antiFarmSummary: crossAntiFarm.summaryText,
      semanticActionTag: crossAntiFarm.semanticTag,
      hardCappedToZero: false,
      relapseMult,
      cascadeMult,
      proofTier,
      proofTierLabel,
      proofTierMult,
      statGrowthMult: 1.0,
      cascadeReason: catEffect.reason,
      resourceDelta: { hp: 0, mana: 0, spirit: 0 },
      highStrainRestricted: false,
      totalMultiplier: 0,
      finalXp: 0,
      formulaText: `База ${baseXp} × Авто-C 0.0× = 0 XP (нужен ненулевой факт)`,
      statDeltas: {},
    };
  }

  const totalMultiplier = crossAntiFarm.hardCappedToZero
    ? 0
    : difficultyC *
      sleepMult *
      moraleMult *
      streakMult *
      antiFarmMult *
      relapseMult *
      cascadeMult *
      proofTierMult;
  const finalXp = crossAntiFarm.hardCappedToZero ? 0 : Math.max(1, Math.round(baseXp * totalMultiplier));

  // Convert XP into tangible 1-100 stat progression (cascades with highStrainRestricted stat assimilation)
  const statPool = finalXp > 0 ? (finalXp / 45) * statGrowthMult : 0;
  const weights = CROSS_INFLUENCE[category].weights;
  const statDeltas: Partial<Record<StatKey, number>> = {};

  if (finalXp > 0) {
    for (const [key, weight] of Object.entries(weights) as [StatKey, number][]) {
      statDeltas[key] = Number((statPool * weight).toFixed(2));
    }
  }

  const cascadeSegment = cascadeMult !== 1 ? ` × Контур ${cascadeMult.toFixed(2)}×` : '';
  const proofSegment = ` × Улика ${proofTierMeta.shortCode} ${proofTierMult.toFixed(2)}×`;
  const statNote = statGrowthMult < 1 ? ` (усвоение статов ${statGrowthMult.toFixed(2)}×)` : '';
  const formulaText = crossAntiFarm.hardCappedToZero
    ? `${crossAntiFarm.summaryText} → 0 XP (факт сохранён в Хронику без накрутки)`
    : `База ${baseXp} × Авто-C ${difficultyC.toFixed(1)}× × Сон ${sleepMult.toFixed(2)}× × Мораль ${moraleMult.toFixed(2)}× × Серия ${streakMult.toFixed(2)}× × Анти-фарм ${antiFarmMult.toFixed(2)}× × Срыв ${relapseMult.toFixed(2)}×${cascadeSegment}${proofSegment} = +${finalXp} XP${statNote}`;

  return {
    baseXp,
    difficultyC,
    sleepMult,
    moraleMult,
    streakMult,
    antiFarmMult,
    antiFarmSummary: crossAntiFarm.summaryText,
    semanticActionTag: crossAntiFarm.semanticTag,
    hardCappedToZero: crossAntiFarm.hardCappedToZero,
    relapseMult,
    cascadeMult,
    proofTier,
    proofTierLabel,
    proofTierMult,
    statGrowthMult,
    cascadeReason: catEffect.reason,
    resourceDelta: crossAntiFarm.hardCappedToZero ? { hp: 0, mana: 0, spirit: 0 } : catEffect.resourceDelta,
    highStrainRestricted: catEffect.highStrainRestricted,
    restrictionHint: crossAntiFarm.hardCappedToZero ? crossAntiFarm.summaryText : catEffect.restrictionHint,
    totalMultiplier: Number(totalMultiplier.toFixed(2)),
    finalXp,
    formulaText,
    statDeltas,
  };
}

/**
 * Nonlinear Lineage 2-style XP curve: each level strictly increases XP requirements upward.
 * L1->2: 1000, L2->3: 1630, L3->4: 2904, L4->5: 4878, L5->6: 7627, L6->7: 11254...
 */
export function getXpRequiredForLevel(level: number): number {
  const safeLevel = Math.max(1, Math.floor(level));
  if (safeLevel === 1) return 1000;
  const step = safeLevel - 1;
  return Math.round(1000 * Math.pow(1.38, step) + 250 * step * step);
}

/**
 * Hard XP ceiling at the current unpassed Level Gate using Math.min.
 * While a Level Gate is not passed, XP cannot accumulate above the current gate threshold
 * (overflow like 418/250 or 1250/1000 is strictly impossible).
 */
export function clampTotalXpByLevelGates(
  candidateTotalXp: number,
  state: PlayerState
): {
  clampedTotalXp: number;
  cappedByGate: boolean;
  blockedTargetLevel: number | null;
  gateCapTotalXp: number | null;
} {
  const safeCandidate = Math.max(0, Math.round(candidateTotalXp));
  let level = 1;
  let cumulative = 0;

  while (level < 100) {
    const required = getXpRequiredForLevel(level);
    const gateThreshold = cumulative + required;
    if (safeCandidate < gateThreshold) {
      return {
        clampedTotalXp: safeCandidate,
        cappedByGate: false,
        blockedTargetLevel: null,
        gateCapTotalXp: null,
      };
    }
    const gate = evaluateLevelGate(level + 1, state);
    if (!gate.passed) {
      const clampedTotalXp = Math.min(safeCandidate, gateThreshold);
      return {
        clampedTotalXp,
        cappedByGate: true,
        blockedTargetLevel: level + 1,
        gateCapTotalXp: gateThreshold,
      };
    }
    cumulative = gateThreshold;
    level += 1;
  }

  return {
    clampedTotalXp: safeCandidate,
    cappedByGate: false,
    blockedTargetLevel: null,
    gateCapTotalXp: null,
  };
}

export interface LevelGateRequirement {
  id: string;
  label: string;
  currentText: string;
  targetText: string;
  passed: boolean;
}

export interface LevelGateEvaluation {
  targetLevel: number;
  passed: boolean;
  requirements: LevelGateRequirement[];
  missingRequirements: LevelGateRequirement[];
}

function countVerifiedArtifacts(state: PlayerState): number {
  const urls = new Set<string>();
  for (const art of state.goalArtifacts ?? []) {
    if (art?.url?.trim()) urls.add(art.url.trim());
  }
  const reversedIds = new Set<string>();
  for (const ev of state.eventLog ?? []) {
    if (ev?.reversesEventId) reversedIds.add(ev.reversesEventId);
  }
  for (const ev of state.eventLog ?? []) {
    if (!ev || ev.isReversal || reversedIds.has(ev.id)) continue;
    if (ev.artifactUrl?.trim()) urls.add(ev.artifactUrl.trim());
  }
  return urls.size;
}

function countConfirmedProofEvents(state: PlayerState): number {
  const reversedIds = new Set<string>();
  for (const ev of state.eventLog ?? []) {
    if (ev?.reversesEventId) reversedIds.add(ev.reversesEventId);
  }
  let count = 0;
  for (const ev of state.eventLog ?? []) {
    if (!ev || ev.isReversal || reversedIds.has(ev.id)) continue;
    if ((ev.xpDelta ?? 0) > 0 && typeof ev.proofText === 'string' && ev.proofText.trim().length >= 8) {
      count += 1;
    }
  }
  return count;
}

function countRolling7dActiveHabitDays(state: PlayerState): number {
  const now = new Date();
  const windowDates = new Set<string>();
  for (let offset = 0; offset < 7; offset += 1) {
    const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    windowDates.add(key);
  }
  const activeDates = new Set<string>();
  for (const h of state.habits ?? []) {
    if (h.status === 'archived') continue;
    for (const dk of h.completedDates ?? []) {
      if (windowDates.has(dk)) activeDates.add(dk);
    }
  }
  const reversedIds = new Set<string>();
  for (const ev of state.eventLog ?? []) {
    if (ev?.reversesEventId) reversedIds.add(ev.reversesEventId);
  }
  for (const ev of state.eventLog ?? []) {
    if (!ev || ev.isReversal || reversedIds.has(ev.id)) continue;
    if ((ev.xpDelta ?? 0) > 0 && ev.isoDate && windowDates.has(ev.isoDate)) {
      activeDates.add(ev.isoDate);
    }
  }
  return activeDates.size;
}

/**
 * Evaluates mandatory real-world Level Gates for advancing to `targetLevel`.
 * XP alone is insufficient if relapse debuff is active, recovery quest is open,
 * resource/stat thresholds are below floor, or target quotas/artifacts/debts are unmet.
 */
export function evaluateLevelGate(
  targetLevel: number,
  state: PlayerState
): LevelGateEvaluation {
  const requirements: LevelGateRequirement[] = [];
  const remainingDebt = state.finance.debts.reduce((s, d) => s + Math.max(0, d.remaining), 0);
  const startDebtTotal = state.finance.debts.reduce((s, d) => s + Math.max(0, d.total), 0) || 1050;
  const paidDebt = Math.max(0, startDebtTotal - remainingDebt);
  const closedDebtsCount = state.finance.debts.filter((d) => d.remaining <= 0).length;
  const cleanDays = state.relapseControl?.cleanDaysStreak ?? 0;
  const artifactsCount = countVerifiedArtifacts(state);
  const proofEventsCount = countConfirmedProofEvents(state);
  const completedBooksCount = state.books.filter((b) => resolveBookStatus(b) === 'completed').length;
  const claimedSetsCount = Object.keys(state.habitComboClaims ?? {}).length;
  const rolling7dActiveDays = countRolling7dActiveHabitDays(state);

  const cascade = evaluateSystemCascade(state);
  const minEffectiveResource = Math.min(
    cascade.effectiveHp,
    cascade.effectiveMana,
    cascade.effectiveSpirit
  );
  const avgStatRating = computeEffectiveStats(state).confirmedAverageRating;

  const activeRelapse = state.relapseControl?.history?.find(
    (r) => r.id === state.relapseControl.activeRelapseId && !r.resolved
  );
  const recoverySummary = activeRelapse ? getRecoveryQuestProgressSummary(activeRelapse) : null;

  // Universal gate 1 (L >= 2): no active relapse penalty & 3-step Recovery Quest closed
  requirements.push({
    id: 'no_relapse_debuff',
    label: 'Нет неснятого срыва (3-шаговый Квест возврата)',
    currentText: state.relapseControl?.debuffActive
      ? recoverySummary
        ? `Дебафф 0.75× · Шаг ${recoverySummary.completedSteps}/3`
        : 'Активен дебафф 0.75×'
      : 'Чистый контур',
    targetText: 'Квест возврата 3/3 закрыт',
    passed: !state.relapseControl?.debuffActive,
  });

  // Universal gate 2 (L >= 2): resource contour floor + stat rating floor
  const reqResourceFloor = targetLevel >= 4 ? 50 : 40;
  const reqStatRating = Math.min(72, 34 + (targetLevel - 1) * 4);
  requirements.push({
    id: `l${targetLevel}_contour_resources`,
    label: 'Контур ресурсов (HP / Mana / Дух) и рейтинг статов',
    currentText: `Мин. ресурс ${minEffectiveResource} · Рейтинг ${avgStatRating}`,
    targetText: `Ресурсы ≥ ${reqResourceFloor} · Статы ≥ ${reqStatRating}`,
    passed: minEffectiveResource >= reqResourceFloor && avgStatRating >= reqStatRating,
  });

  if (targetLevel === 2) {
    const streakOrClean = Math.max(cleanDays, state.streakDays);
    requirements.push({
      id: 'l2_clean_or_streak',
      label: 'Чистая серия или ритм дней',
      currentText: `${streakOrClean} дн.`,
      targetText: '≥ 2 дн.',
      passed: streakOrClean >= 2,
    });
    requirements.push({
      id: 'l2_proof_events',
      label: 'Подтверждённые факты в Хронике',
      currentText: `${proofEventsCount}`,
      targetText: '≥ 3 фактов',
      passed: proofEventsCount >= 3,
    });
  } else if (targetLevel === 3) {
    requirements.push({
      id: 'l3_clean_days',
      label: 'Серия чистых дней',
      currentText: `${cleanDays} дн.`,
      targetText: '≥ 3 дн.',
      passed: cleanDays >= 3,
    });
    requirements.push({
      id: 'l3_rhythm_or_set',
      label: 'Ритм окна 7д или закрытый сет привычек',
      currentText: `Окно 7д: ${rolling7dActiveDays} дн. · Сетов: ${claimedSetsCount}`,
      targetText: '≥ 4 дн/7д или ≥ 1 сет',
      passed: rolling7dActiveDays >= 4 || claimedSetsCount >= 1,
    });
    requirements.push({
      id: 'l3_artifacts',
      label: 'Подтверждённые артефакты (URL)',
      currentText: `${artifactsCount}`,
      targetText: '≥ 1 артефакт',
      passed: artifactsCount >= 1,
    });
    requirements.push({
      id: 'l3_debt_progress',
      label: 'Первый урон долгам / Боссу',
      currentText: `Погашено ${paidDebt} грн (закрыто ${closedDebtsCount})`,
      targetText: '≥ 200 грн или 1 долг',
      passed: paidDebt >= 200 || closedDebtsCount >= 1 || remainingDebt === 0,
    });
  } else if (targetLevel === 4) {
    requirements.push({
      id: 'l4_clean_days',
      label: 'Серия чистых дней',
      currentText: `${cleanDays} дн.`,
      targetText: '≥ 5 дн.',
      passed: cleanDays >= 5,
    });
    requirements.push({
      id: 'l4_rhythm_or_set',
      label: 'Целевые сеты или плотный ритм 7д',
      currentText: `Окно 7д: ${rolling7dActiveDays} дн. · Сетов: ${claimedSetsCount}`,
      targetText: '≥ 5 дн/7д или ≥ 1 сет',
      passed: rolling7dActiveDays >= 5 || claimedSetsCount >= 1,
    });
    requirements.push({
      id: 'l4_artifacts',
      label: 'Подтверждённые артефакты (URL)',
      currentText: `${artifactsCount}`,
      targetText: '≥ 3 артефакта',
      passed: artifactsCount >= 3,
    });
    requirements.push({
      id: 'l4_debt_half',
      label: 'Босс «Чистый ноль» (≥600 грн погашено)',
      currentText: `Остаток ${remainingDebt} грн`,
      targetText: 'Остаток ≤ 450 грн',
      passed: remainingDebt <= 450,
    });
  } else if (targetLevel === 5) {
    requirements.push({
      id: 'l5_clean_days',
      label: 'Серия чистых дней',
      currentText: `${cleanDays} дн.`,
      targetText: '≥ 7 дн.',
      passed: cleanDays >= 7,
    });
    requirements.push({
      id: 'l5_set_closed',
      label: 'Закрытые сеты привычек (окно 7д)',
      currentText: `Сетов: ${claimedSetsCount} · Окно 7д: ${rolling7dActiveDays} дн.`,
      targetText: '≥ 1 закрытый сет или 6/7д',
      passed: claimedSetsCount >= 1 || rolling7dActiveDays >= 6,
    });
    requirements.push({
      id: 'l5_boss_zero',
      label: 'Босс «Чистый ноль» побеждён',
      currentText: remainingDebt === 0 ? 'Долги 0 грн' : `Остаток ${remainingDebt} грн`,
      targetText: '0 грн долгов',
      passed: remainingDebt === 0,
    });
    requirements.push({
      id: 'l5_artifacts',
      label: 'Подтверждённые артефакты (URL)',
      currentText: `${artifactsCount}`,
      targetText: '≥ 5 артефактов',
      passed: artifactsCount >= 5,
    });
  } else if (targetLevel >= 6) {
    const reqClean = Math.min(21, 7 + (targetLevel - 5) * 2);
    const reqArtifacts = 5 + (targetLevel - 5) * 2;
    const reqIncome = (targetLevel - 5) * 150;
    const reqBooks = targetLevel - 4;
    const reqSets = Math.max(1, targetLevel - 4);
    requirements.push({
      id: `l${targetLevel}_clean_days`,
      label: 'Серия чистых дней',
      currentText: `${cleanDays} дн.`,
      targetText: `≥ ${reqClean} дн.`,
      passed: cleanDays >= reqClean,
    });
    requirements.push({
      id: `l${targetLevel}_sets`,
      label: 'Закрытые сеты привычек',
      currentText: `${claimedSetsCount}`,
      targetText: `≥ ${reqSets} сет.`,
      passed: claimedSetsCount >= reqSets,
    });
    requirements.push({
      id: `l${targetLevel}_boss_zero`,
      label: 'Нулевой долг удержан',
      currentText: `${remainingDebt} грн`,
      targetText: '0 грн',
      passed: remainingDebt === 0,
    });
    requirements.push({
      id: `l${targetLevel}_artifacts`,
      label: 'Подтверждённые артефакты (URL)',
      currentText: `${artifactsCount}`,
      targetText: `≥ ${reqArtifacts}`,
      passed: artifactsCount >= reqArtifacts,
    });
    requirements.push({
      id: `l${targetLevel}_income_or_books`,
      label: 'Доход AI или полностью прочитанные книги',
      currentText: `$${state.finance.monthlyIncomeUsd}/мес · книг ${completedBooksCount}`,
      targetText: `≥ $${reqIncome} или ≥ ${reqBooks} книг`,
      passed: state.finance.monthlyIncomeUsd >= reqIncome || completedBooksCount >= reqBooks,
    });
  }

  const missingRequirements = requirements.filter((r) => !r.passed);
  return {
    targetLevel,
    passed: missingRequirements.length === 0,
    requirements,
    missingRequirements,
  };
}

export function canLevelUp(
  state: PlayerState,
  targetLevel?: number
): LevelGateEvaluation {
  const info = getLevelInfo(state.totalXp, state);
  const nextTarget = targetLevel ?? info.level + 1;
  return evaluateLevelGate(nextTarget, state);
}

export interface LevelInfoResult {
  level: number;
  xpOnlyLevel: number;
  currentLevelXp: number;
  xpForNextLevel: number;
  progressPct: number;
  gateBlocked: boolean;
  overflowXp: number;
  nextLevelGate: LevelGateEvaluation | null;
}

export function getLevelInfo(totalXp: number, state?: PlayerState): LevelInfoResult {
  const safeXp = Math.max(0, Math.round(totalXp));

  // Raw XP-only level on the nonlinear Lineage curve
  let xpOnlyLevel = 1;
  let xpRem = safeXp;
  while (xpRem >= getXpRequiredForLevel(xpOnlyLevel)) {
    xpRem -= getXpRequiredForLevel(xpOnlyLevel);
    xpOnlyLevel += 1;
  }

  let level = 1;
  let remaining = safeXp;
  let required = getXpRequiredForLevel(level);
  let gateBlocked = false;
  let nextLevelGate: LevelGateEvaluation | null = null;

  while (remaining >= required) {
    if (state) {
      const gate = evaluateLevelGate(level + 1, state);
      if (!gate.passed) {
        gateBlocked = true;
        nextLevelGate = gate;
        break;
      }
    }
    remaining -= required;
    level += 1;
    required = getXpRequiredForLevel(level);
  }

  if (!nextLevelGate && state) {
    nextLevelGate = evaluateLevelGate(level + 1, state);
  }

  const clampedCurrentLevelXp = gateBlocked
    ? Math.min(Math.round(remaining), required)
    : Math.round(remaining);
  const overflowXp = 0;

  return {
    level,
    xpOnlyLevel,
    currentLevelXp: clampedCurrentLevelXp,
    xpForNextLevel: required,
    progressPct: Math.min(100, Math.round((clampedCurrentLevelXp / required) * 100)),
    gateBlocked,
    overflowXp,
    nextLevelGate,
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
