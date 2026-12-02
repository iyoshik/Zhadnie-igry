import type {
  MoodState,
  PlayerState,
  WorkoutFeeling,
  WorkoutProgramDay,
} from '../types/rpg';
import { getSleepMultiplier, resolveBookStatus } from './engine';

export interface CoachRecommendationResult {
  headline: string;
  nextStep: string;
  loadFlag: 'progress' | 'hold' | 'deload';
}

export function buildCoachRecommendation(params: {
  programDay: WorkoutProgramDay;
  actualMinutes: number;
  missedDetails: string;
  feeling: WorkoutFeeling;
  sleepHours: number;
  relapseDebuff: boolean;
  pullupsBenchmark: number;
}): CoachRecommendationResult {
  const { programDay, actualMinutes, missedDetails, feeling, sleepHours, relapseDebuff, pullupsBenchmark } = params;
  const hasMissed = missedDetails.trim().length > 0;
  const lowSleep = sleepHours < 6.5;

  if (feeling === 'exhausted' || (feeling === 'hard' && lowSleep)) {
    return {
      loadFlag: 'deload',
      headline: 'Сбавить объём на 20% и защитить восстановление',
      nextStep: lowSleep
        ? `Сон ${sleepHours.toFixed(1)} ч + высокая усталость тормозят рост силы. На следующую сессию «${programDay.title.split('·')[0].trim()}» сними 1 рабочий подход, добавь 10 мин растяжки и вытяни сон ≥ 7.0 ч.`
        : `Выжатость после ${actualMinutes} мин — сигнал перегруза ЦНС. Следующую тренировку проведи в техническом режиме (минус 1 подход в базе, упор на чистую амплитуду и вис).`,
    };
  }

  if (hasMissed) {
    return {
      loadFlag: 'hold',
      headline: 'Закрыть недоделанный объём без форсирования',
      nextStep: `Зафиксирована недоделка («${missedDetails.trim().slice(0, 80)}»). Не увеличивай нагрузку на следующей сессии: повтори этот же план, начни с проблемного упражнения на свежих силах${
        programDay.category === 'strength_workout' && pullupsBenchmark === 0
          ? ' (приоритет — медленные негативы 5 сек и резинка №5)'
          : ''
      }.`,
    };
  }

  if (relapseDebuff) {
    return {
      loadFlag: 'hold',
      headline: 'Стабильный ритм для выхода из отката',
      nextStep:
        'Тренировка в момент отката отлично возвращает контроль над телом. Сохрани текущую схему без рекордов до снятия дебаффа срыва — сейчас важнее регулярность.',
    };
  }

  if (feeling === 'easy') {
    return {
      loadFlag: 'progress',
      headline: 'Есть запас — повышаем планку на следующей тренировке',
      nextStep:
        programDay.category === 'strength_workout'
          ? `Нагрузка прошла легко (${actualMinutes} мин). В следующий раз добавь +1 повтор в негативах/отжиманиях или перейди на более тонкую резинку №4 в первом подходе.`
          : `Отличный запас по выносливости (${actualMinutes} мин). Увеличь темп на маршруте на 5–10% или добавь +1 подход на брусьях/приседаниях.`,
    };
  }

  return {
    loadFlag: 'progress',
    headline: 'Рабочий тренировочный импульс — плавная прогрессия',
    nextStep:
      programDay.category === 'strength_workout'
        ? `Чёткая рабочая сессия (${actualMinutes} мин). На следующей тренировке удержи ту же технику и добавь +5 сек к активному вису либо +1 чистое повторение в базовом подходе.`
        : `Хороший рабочий темп (${actualMinutes} мин). Закрепи результат сном ≥ 7 ч и нормой белка, а в следующий раз добавь 5 мин к объёму или 1 подход.`,
  };
}

export interface NutritionAdvice {
  remainingCalories: number;
  remainingProtein: number;
  remainingFat: number;
  remainingCarbs: number;
  statusLabel: string;
  statusTone: 'emerald' | 'amber' | 'rose' | 'sky';
  summary: string;
  sleepImpactNote: string;
  nextMealGuide: string;
}

export function analyzeNutritionDay(
  state: PlayerState,
  targets: {
    bmr: number;
    bulkCalories: number;
    proteinGrams: number;
    fatGrams: number;
    carbsGrams: number;
  },
  totals: { calories: number; protein: number; fat: number; carbs: number }
): NutritionAdvice {
  const remainingCalories = Math.max(0, targets.bulkCalories - totals.calories);
  const remainingProtein = Math.max(0, targets.proteinGrams - totals.protein);
  const remainingFat = Math.max(0, targets.fatGrams - totals.fat);
  const remainingCarbs = Math.max(0, targets.carbsGrams - totals.carbs);

  const calRatio = targets.bulkCalories > 0 ? totals.calories / targets.bulkCalories : 0;
  const proRatio = targets.proteinGrams > 0 ? totals.protein / targets.proteinGrams : 0;
  const sleepInfo = getSleepMultiplier(state.owner.sleepHours);

  let statusLabel = 'Старт дня · Рацион пуст';
  let statusTone: NutritionAdvice['statusTone'] = 'sky';
  let summary = `Для сухой массы (${state.owner.weightKg.toFixed(1)} кг → 80 кг) нужно ~${targets.bulkCalories} ккал и ${targets.proteinGrams} г белка.`;

  if (totals.calories === 0) {
    statusLabel = 'Нет записей за сегодня';
    statusTone = 'sky';
    summary = `Внесите первый приём пищи (пресет или фото). Сейчас недобор ${targets.bulkCalories} ккал и ${targets.proteinGrams} г белка.`;
  } else if (calRatio < 0.55) {
    statusLabel = 'Сильный дефицит энергии';
    statusTone = 'amber';
    summary = `Набрано ${Math.round(calRatio * 100)}% калорий и ${Math.round(proRatio * 100)}% белка. При таком дефиците тело не построит силу для подтягиваний.`;
  } else if (calRatio >= 0.85 && calRatio <= 1.12 && proRatio >= 0.85) {
    statusLabel = 'Оптимальный баланс дня';
    statusTone = 'emerald';
    summary = `Отличное попадание: ${totals.calories} ккал (${Math.round(calRatio * 100)}%) и ${totals.protein} г белка (${Math.round(proRatio * 100)}%).`;
  } else if (calRatio > 1.15) {
    statusLabel = 'Профицит выше цели';
    statusTone = 'rose';
    summary = `Превышение цели на +${totals.calories - targets.bulkCalories} ккал. Вечером сделай акцент на чистый белок и овощи без лишнего сахара.`;
  } else if (proRatio < 0.7) {
    statusLabel = 'Недобор белка';
    statusTone = 'amber';
    summary = `Калории идут, но белка всего ${totals.protein}/${targets.proteinGrams} г — мышцы после турника не успеют восстановиться.`;
  } else {
    statusLabel = 'Рабочий набор · Добирай остаток';
    statusTone = 'sky';
    summary = `Осталось добрать ${remainingCalories} ккал и ${remainingProtein} г белка до целевого окна.`;
  }

  const sleepImpactNote = sleepInfo.isDebuff
    ? `Недосып (${state.owner.sleepHours.toFixed(1)} ч → ${sleepInfo.multiplier}×) снижает синтез мышечного белка и повышает тягу к сладкому/срывам. Держи сложные углеводы днём и не ешь тяжёлое за 2 ч до сна.`
    : `Сон ${state.owner.sleepHours.toFixed(1)} ч (${sleepInfo.multiplier}×) поддерживает нормальное восстановление и усвоение белка.`;

  let nextMealGuide = 'Куриное филе 180 г + картошка 250 г + овощи (~510 ккал, ~60 г белка).';
  if (remainingCalories === 0 && remainingProtein <= 15) {
    nextMealGuide = 'Дневная норма закрыта: достаточно воды/чая без сахара или 150 г творога при голоде.';
  } else if (remainingProtein >= 40 && remainingCarbs >= 60) {
    nextMealGuide = `Следующий приём: 180–200 г куриного филе (или 4 яйца + творог) + 250 г картошки/гречки — закроет ~55 г белка и ~50 г углеводов.`;
  } else if (remainingProtein >= 30) {
    nextMealGuide = `Нужен концентрированный белок (осталось ${remainingProtein} г): 200 г творога 5% или 180 г куриного филе без лишнего жира.`;
  } else if (remainingCarbs >= 50) {
    nextMealGuide = `Белок почти в норме, добери энергию (осталось ${remainingCarbs} г углеводов): 250 г картошки/крупы + 2 ломтика хлеба или банан перед дорогой 3 км.`;
  } else if (remainingFat >= 25) {
    nextMealGuide = `Добери полезные жиры (осталось ${remainingFat} г): 3 яйца или 50 г твёрдого сыра с цельнозерновым хлебом.`;
  }

  return {
    remainingCalories,
    remainingProtein,
    remainingFat,
    remainingCarbs,
    statusLabel,
    statusTone,
    summary,
    sleepImpactNote,
    nextMealGuide,
  };
}

export interface PsychologistGuidance {
  modeTitle: string;
  realityAnchor: string;
  actionPrescription: string;
  antiShameRule: string;
}

export interface AutoMoodDetectionResult {
  mood: MoodState;
  label: string;
  reason: string;
  signals: string[];
}

const MOOD_LABELS: Record<MoodState, string> = {
  elevated: 'Подъём',
  focused: 'Фокус',
  tired: 'Усталость',
  overloaded: 'Перегруз',
};

function getPrevDateKeySimple(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(y, m - 1, d - 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

/**
 * Deterministically detects recommended psychological mode from real PlayerState facts
 * (sleep hours/quality, recent/active relapses, closed vs stalling steps/habits/resources).
 */
export function detectRecommendedMoodState(
  state: PlayerState,
  todayKey: string,
  todayPillarsMap?: Record<string, boolean>,
  mainStepCompleted?: boolean
): AutoMoodDetectionResult {
  const yesterdayKey = getPrevDateKeySimple(todayKey);
  const sleepHours =
    state.sleepLogByDate?.[todayKey]?.hours ??
    state.sleepByDate?.[todayKey] ??
    state.owner.sleepHours;
  const sleepInfo = getSleepMultiplier(sleepHours);

  const hasActiveRelapse = Boolean(state.relapseControl.debuffActive);
  const recentRelapse = state.relapseControl.history.find(
    (r) => r.isoDate === todayKey || r.isoDate === yesterdayKey
  );

  const pillarsMap = todayPillarsMap ?? state.dailyPillarsByDate?.[todayKey] ?? {};
  const closedPillarsCount = Object.values(pillarsMap).filter(Boolean).length;
  const closedQuestsToday = state.quests.filter((q) => q.completedToday).length;
  const stallingQuestsCount = state.quests.filter(
    (q) => !q.completedToday && q.completedCount === 0
  ).length;
  const activeHabitsDoneToday = (state.habits ?? []).filter(
    (h) => h.status === 'active' && (h.completedDates ?? []).includes(todayKey)
  ).length;
  const isMainDone =
    mainStepCompleted ?? Boolean(state.mainStepByDate?.[todayKey]?.completed);
  const lowResources = state.resources.hp < 50 || state.resources.mana < 45;

  const signals: string[] = [
    `Сон: ${sleepHours.toFixed(1)} ч (${sleepInfo.multiplier}×)`,
    hasActiveRelapse
      ? `Срыв: дебафф ${state.relapseControl.penaltyMultiplier.toFixed(2)}×`
      : recentRelapse
        ? 'Недавний срыв (сегодня/вчера)'
        : `Чистых дней: ${state.relapseControl.cleanDaysStreak}`,
    `Столпы: ${closedPillarsCount}/4`,
    stallingQuestsCount > 0 ? `Зависших квестов: ${stallingQuestsCount}` : `Закрыто квестов: ${closedQuestsToday}`,
  ];

  // 1. Overloaded: active relapse OR severe sleep deficit (<6.0h) OR sleep debuff combined with stress/stalling
  if (
    hasActiveRelapse ||
    sleepHours < 6.0 ||
    (sleepHours < 6.5 && (Boolean(recentRelapse) || stallingQuestsCount >= 3 || lowResources))
  ) {
    const reasons: string[] = [];
    if (hasActiveRelapse) reasons.push('активен дебафф срыва (0.75×)');
    if (sleepHours < 6.0) reasons.push(`сильный недосып (${sleepHours.toFixed(1)} ч)`);
    else if (sleepHours < 6.5) reasons.push(`недосып (${sleepHours.toFixed(1)} ч)`);
    if (recentRelapse && !hasActiveRelapse) reasons.push('был срыв сегодня/вчера');
    if (stallingQuestsCount >= 3) reasons.push(`накопилось ${stallingQuestsCount} зависших квестов`);
    if (lowResources) reasons.push('просели HP/Mana');
    return {
      mood: 'overloaded',
      label: MOOD_LABELS.overloaded,
      reason: `Определено автоматически: ${reasons.join(' + ')} — сначала разгрузка и один малый посильный шаг.`,
      signals,
    };
  }

  // 2. Tired: incomplete sleep (<7.0h), recent resolved relapse, or blackout + sub-optimal sleep
  if (
    sleepHours < 7.0 ||
    Boolean(recentRelapse) ||
    (lowResources && closedPillarsCount === 0) ||
    (state.owner.blackoutMode && sleepHours < 7.2)
  ) {
    const reasons: string[] = [];
    if (sleepHours < 7.0) reasons.push(`неполный сон (${sleepHours.toFixed(1)} ч < 7.0 ч)`);
    if (recentRelapse) reasons.push('восстановление после недавнего срыва');
    if (state.owner.blackoutMode && sleepHours < 7.2) reasons.push('зимний режим света + неполный сон');
    if (lowResources && closedPillarsCount === 0) reasons.push('низкий стартовый ресурс');
    return {
      mood: 'tired',
      label: MOOD_LABELS.tired,
      reason: `Определено автоматически: ${reasons.join(' · ')} — сегодня выгоднее бережный минимум вместо форсирования.`,
      signals,
    };
  }

  // 3. Elevated: solid sleep (>=7.5h), clean contour, and tangible momentum today or strong streak
  if (
    sleepHours >= 7.5 &&
    (closedPillarsCount >= 2 ||
      isMainDone ||
      closedQuestsToday >= 1 ||
      activeHabitsDoneToday >= 2 ||
      state.relapseControl.cleanDaysStreak >= 3)
  ) {
    const wins: string[] = [`хороший сон (${sleepHours.toFixed(1)} ч)`];
    if (closedPillarsCount >= 2) wins.push(`закрыто ${closedPillarsCount}/4 столпов`);
    if (isMainDone) wins.push('закрыт Главный шаг дня');
    if (closedQuestsToday >= 1) wins.push(`выполнено квестов: ${closedQuestsToday}`);
    if (activeHabitsDoneToday >= 2) wins.push(`привычек сегодня: ${activeHabitsDoneToday}`);
    if (state.relapseControl.cleanDaysStreak >= 3) {
      wins.push(`серия чистых дней: ${state.relapseControl.cleanDaysStreak}`);
    }
    return {
      mood: 'elevated',
      label: MOOD_LABELS.elevated,
      reason: `Определено автоматически: ${wins.join(', ')} — направь импульс в один главный артефакт без распыления.`,
      signals,
    };
  }

  // 4. Focused: steady baseline workday
  return {
    mood: 'focused',
    label: MOOD_LABELS.focused,
    reason: `Определено автоматически: сон ${sleepHours.toFixed(1)} ч, контур чистый, столпов закрыто ${closedPillarsCount}/4 — спокойный рабочий фокус на приоритетах дня.`,
    signals,
  };
}

export function buildPsychologistGuidance(
  state: PlayerState,
  selectedMood: MoodState
): PsychologistGuidance {
  const activeRelapse = state.relapseControl.history.find(
    (r) => r.id === state.relapseControl.activeRelapseId && !r.resolved
  );

  if (state.relapseControl.debuffActive) {
    return {
      modeTitle: 'Протокол возврата после срыва (без самобичевания)',
      realityAnchor: activeRelapse
        ? `Срыв («${activeRelapse.categoryLabel}») уже случился — потеряно: «${activeRelapse.whatLost}». Твой накопленный опыт (${state.totalXp} XP) и вся Хроника на месте: откат не обнуляет тебя.`
        : `Дебафф 0.75× — это просто честный сигнал перегрузки, а не приговор. Накопленный прогресс (${state.totalXp} XP) сохранён.`,
      actionPrescription: activeRelapse
        ? `Сделай ровно один реальный шаг прямо сейчас: выполни свой «Квест возврата» — «${activeRelapse.recoveryQuest}» — и закрой его с честным фактом, чтобы вернуть 1.00×.`
        : 'Сделай 10 минут без телефона (ходьба или дыхание), сформулируй 1 конкретный шаг и закрой Квест возврата.',
      antiShameRule:
        'Самобичевание запускает второй срыв, чтобы заглушить вину. Разбери триггер как инженер: усталость + скука + открытый доступ = исправляем среду, а не казним себя.',
    };
  }

  if (selectedMood === 'overloaded') {
    return {
      modeTitle: 'Состояние: Перегруз — сначала разгрузка нервной системы',
      realityAnchor:
        state.owner.sleepHours < 6.5
          ? `Недосып (${state.owner.sleepHours.toFixed(1)} ч) + давление долгов и быта создают ложное ощущение «я не справляюсь». Это физиология, а не слабость.`
          : 'При перегрузе мозг требует дешёвого дофамина (скроллинг/азарт), чтобы выключить шум. Сейчас опасно принимать импульсивные решения.',
      actionPrescription:
        'Не геройствуй: запусти таймер медитации на 5–10 мин или выйди на 20 мин быстрой ходьбы без ленты/новостей, затем сделай ОДНО малое дело на 15 мин.',
      antiShameRule:
        'Сделать 15 минут фокуса в тяжёлый день и не сорваться — это победа высшего класса, а не «мало».',
    };
  }

  if (selectedMood === 'tired') {
    return {
      modeTitle: 'Состояние: Усталость — бережный минимум вместо нуля',
      realityAnchor:
        'Когда энергии мало, перфекционизм шепчет «или идеально, или забей». В RPG-системе 20 минут базового шага (0.8×–1.0×) всегда сильнее провала.',
      actionPrescription:
        'Выбери 1 восстановительное действие (растяжка 15 мин / спокойный Shadowing 20 мин) и защити отбой до 22:50 — завтрашний множитель сна важнее ночной гонки.',
      antiShameRule:
        'Усталость — не лень. Зафиксируй честный минимум, поешь белок и выспись.',
    };
  }

  if (selectedMood === 'elevated') {
    return {
      modeTitle: 'Состояние: Подъём — конвертируй импульс в артефакт',
      realityAnchor:
        'Высокая энергия быстро распыляется на 5 дел сразу или на эйфорию. Направь её в один тяжёлый рычаг дня.',
      actionPrescription:
        'Поставь 45–60 мин глубокой работы в самой ценной ветке (AI-ассистенты / продажи бизнесу / запись выпуска «Усатый.ЖиФ») и зафиксируй готовый артефакт.',
      antiShameRule:
        'Не переоценивай пик и не выжигай завтрашний день — остановись вовремя, чтобы удержать серию.',
    };
  }

  return {
    modeTitle: 'Состояние: Фокус — режим системного строителя',
    realityAnchor: `Чистых дней подряд: ${state.relapseControl.cleanDaysStreak}. Спокойный рабочий фокус без эмоциональных качелей — главная точка роста к целям 2027–2028.`,
    actionPrescription:
      'Закрой 1 блок AI/продаж (45+ мин → Авто-C 1.5×), 1 блок тела (турник или дорога 3 км) и зафиксируй «Чистый день» вечером.',
    antiShameRule:
      'Трезвая оценка фактов без прикрас и без уничижения: смотри на цифры, корректируй шаг, иди дальше.',
  };
}

export interface FinanceStrategistReport {
  priorityAction: string;
  debtStrategy: string;
  cashAndFundsNote: string;
  incomePathNote: string;
}

export function buildFinanceStrategist(state: PlayerState): FinanceStrategistReport {
  const openDebts = state.finance.debts
    .filter((d) => d.remaining > 0)
    .sort((a, b) => a.remaining - b.remaining);
  const totalDebt = openDebts.reduce((s, d) => s + d.remaining, 0);
  const fundsSaved = state.finance.funds.reduce((s, f) => s + f.saved, 0);
  const fundsTarget = state.finance.funds.reduce((s, f) => s + f.target, 0);
  const incomeGap = Math.max(0, state.finance.monthlyIncomeGoalUsd - state.finance.monthlyIncomeUsd);

  if (totalDebt > 0) {
    const smallest = openDebts[0];
    return {
      priorityAction: `Приоритет №1: добить долг «${smallest.creditor}» (${smallest.remaining} грн) — быстрая победа снизит давление и HP босса «Чистый ноль».`,
      debtStrategy: `Остаток Босса «Чистый ноль»: ${totalDebt} грн (${openDebts.map((d) => `${d.creditor} ${d.remaining}`).join(' · ')}). Пока долги > 0, направляй 70% свободных поступлений в закрытие долгов, а не в импульсивные покупки.`,
      cashAndFundsNote: `На руках: ${state.finance.cashUah.toLocaleString('ru-RU')} грн · В фондах ПК/iPhone: ${fundsSaved.toLocaleString('ru-RU')} / ${fundsTarget.toLocaleString('ru-RU')} грн. Фонды активно разгоняем сразу после «Чистого нуля».`,
      incomePathNote: `До цели $${state.finance.monthlyIncomeGoalUsd}/мес осталось $${incomeGap}. Один мини-проект AI-автоматизации ($100–150) сразу закрывает весь долг 1 050 грн и запускает фонд ПК.`,
    };
  }

  return {
    priorityAction: 'Босс «Чистый ноль» повержен! Направляй минимум 25–30% чистого дохода в фонды Рабочего ПК и iPhone 14/15.',
    debtStrategy: 'Долгов: 0 грн. Правило безопасности — не брать новых мелких долгов и держать базовый буфер на руках ≥ 2 000 грн.',
    cashAndFundsNote: `На руках: ${state.finance.cashUah.toLocaleString('ru-RU')} грн · Фонды апгрейда: ${fundsSaved.toLocaleString('ru-RU')} / ${fundsTarget.toLocaleString('ru-RU')} грн (${fundsTarget > 0 ? Math.round((fundsSaved / fundsTarget) * 100) : 0}%).`,
    incomePathNote:
      incomeGap > 0
        ? `Текущий доход: $${state.finance.monthlyIncomeUsd}/мес. До цели $1 000/мес не хватает $${incomeGap} — фиксируй по 3–5 точечных офферов бизнесу в день.`
        : `Цель $${state.finance.monthlyIncomeGoalUsd}/мес взята! Удерживай стабильность 3 месяца подряд и расширяй чек AI-интеграций.`,
  };
}

export interface YoutubeProducerIdea {
  format: 'Shorts 9:16' | 'Выпуск 8–12 мин';
  hook: string;
  angle: string;
}

export function buildYoutubeProducerIdeas(state: PlayerState): {
  headline: string;
  ideas: YoutubeProducerIdea[];
} {
  const remainingDebt = state.finance.debts.reduce((s, d) => s + d.remaining, 0);
  const lastMeaningful = state.eventLog.find(
    (e) => e.type === 'quest' || e.type === 'relapse' || e.type === 'recovery' || e.type === 'stat'
  );

  const ideas: YoutubeProducerIdea[] = [];

  if (state.relapseControl.debuffActive) {
    ideas.push({
      format: 'Shorts 9:16',
      hook: '«Словил срыв и не удалил прогресс — почему обнуление ломает людей, а Квест возврата работает»',
      angle: 'Покажи экран в «Режиме съёмки»: честный дебафф 0.75×, сохранённый XP и выполнение квеста возврата вживую.',
    });
  } else if (state.owner.blackoutMode) {
    ideas.push({
      format: 'Shorts 9:16',
      hook: '«Света нет, старый iPhone SE с трещиной и 0 подтягиваний — как я качаю AI и тело зимой без отмазок»',
      angle: 'Контраст реальных ограничений + живой кадр экрана RPG OS с авто-расчётом C и тренировкой при фонарике.',
    });
  }

  ideas.push({
    format: 'Выпуск 8–12 мин',
    hook: `«Из Точки А (${state.benchmarks.pullups} подтягиваний, долг ${remainingDebt} грн) к $1 000/мес на AI — реальная RPG-система»`,
    angle: `Покажи блок «Было → Стало» из карточки итога и реальные цифры из Хроники: вес ${state.owner.weightKg.toFixed(1)} кг, сон ${state.owner.sleepHours.toFixed(1)} ч, путь к 5 подтягиваниям.`,
  });

  if (lastMeaningful) {
    ideas.push({
      format: 'Shorts 9:16',
      hook: `«Реальный факт дня: ${lastMeaningful.title}»`,
      angle: lastMeaningful.proofText
        ? `Разверни свой записанный факт («${lastMeaningful.proofText.slice(0, 90)}») в 45-секундный вертикальный отчёт с карточкой «Для кадра / Итог».`
        : 'Запиши 30–45 сек поверх экрана RPG OS в «Режиме съёмки»: проблема → действие → цифра результата.',
    });
  } else {
    ideas.push({
      format: 'Shorts 9:16',
      hook: '«Почему я убрал фейковые клики из своего трекера жизни и сделал Proof-of-Action»',
      angle: 'Покажи, как 0 минут даёт 0 XP, а реальный факт пересчитывает 7-факторную формулу.',
    });
  }

  return {
    headline: `«${state.youtube.channelName}»: ${state.youtube.subscribers}/${state.youtube.subscribersGoal} подп. · ${state.youtube.watchHours}/${state.youtube.watchHoursGoal} ч — снимай реальный путь без глянца`,
    ideas: ideas.slice(0, 3),
  };
}

export interface SkillMentorAdvice {
  focusSkillName: string;
  recommendation: string;
  artifactPrompt: string;
  booksNote: string;
}

export function buildSkillMentorAdvice(state: PlayerState): SkillMentorAdvice {
  const sortedSkills = [...state.profession.skills].sort(
    (a, b) => a.level - b.level || a.xp / a.maxXp - b.xp / b.maxXp
  );
  const weakest = sortedSkills[0];
  const inProgressBooks = state.books
    .filter((b) => resolveBookStatus(b) === 'in_progress')
    .sort((a, b) => b.progress - a.progress);
  const summaryBooks = state.books.filter((b) => resolveBookStatus(b) === 'summary');
  const notStartedBooks = state.books.filter((b) => resolveBookStatus(b) === 'not_started');

  let booksNote =
    'Все добавленные книги/статьи прочитаны полностью! Добавь следующий прикладной источник по AI-продажам или системности.';
  if (inProgressBooks[0]) {
    booksNote = `В процессе чтения: «${inProgressBooks[0].title}» (${inProgressBooks[0].progress}%). Добей до 100% с практическим выводом, чтобы активировать постоянный бафф статов.`;
  } else if (summaryBooks[0]) {
    booksNote = `По «${summaryBooks[0].title}» зафиксирован конспект (${summaryBooks[0].progress}% полного текста). Прочтение целиком откроет постоянный бафф статов.`;
  } else if (notStartedBooks[0]) {
    booksNote = `Готово к старту: «${notStartedBooks[0].title}» (0%). Начни с первых глав или зафиксируй краткий конспект с выводом.`;
  }

  const artifactHints: Record<string, string> = {
    sk_prompt: 'Собери 1 переиспользуемый системный промпт под реальную нишу (кафе, СТО, салон) и проверь на 3 тестовых диалогах.',
    sk_api: 'Подними рабочий webhook/скрипт интеграции (Telegram/CRM/Google Sheets) и сохрани скрин/лог успешного запроса.',
    sk_assist: 'Сделай мини-демо AI-ассистента, который отвечает клиенту и собирает заявку — это готовый оффер для продаж.',
    sk_sales: 'Напиши и отправь 5 живых персонализированных сообщений местным бизнесам с коротким разбором их боли.',
  };

  return {
    focusSkillName: weakest?.name ?? 'AI-разработка',
    recommendation: weakest
      ? `Самая отстающая ветка — «${weakest.name}» (Ур. ${weakest.level}, ${weakest.xp}/${weakest.maxXp} XP). Выдели 45+ минут (Авто-C 1.5×) именно на неё, чтобы ускорить выход к $1 000/мес.`
      : 'Держи ежедневный блок 45+ мин глубокой практики с измеримым артефактом.',
    artifactPrompt:
      (weakest && artifactHints[weakest.id]) ||
      'Фиксируй не «почитал/посмотрел», а осязаемый артефакт: скрипт, промпт, отправленное КП или заметка с внедрением.',
    booksNote,
  };
}
