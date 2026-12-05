import type { PlayerState, StatKey, TabId } from '../types/rpg';
import {
  computeEffectiveStats,
  evaluateSystemCascade,
  getLevelInfo,
  getRecoveryQuestProgressSummary,
  getRelapseMultiplier,
  getSleepMultiplier,
  STAT_META,
} from './engine';
import { evaluateSynergyCombos } from './habitsAndBlindSpots';
import { PROOF_TIER_META } from './proofTiers';

export interface ActiveStatusEffect {
  id: string;
  kind: 'buff' | 'debuff';
  severity: 'high' | 'medium' | 'positive';
  title: string;
  shortBadge: string;
  multiplierText?: string;
  cause: string;
  impact: string;
  removalCondition: string;
  targetTab: TabId;
}

/**
 * Single source of truth for all active Buffs & Debuffs in the RPG OS HUD.
 * Derived strictly from real engine math (evaluateSystemCascade, getLevelInfo,
 * getSleepMultiplier, getRelapseMultiplier, Boss «Чистый ноль», and Synergy Sets).
 */
export function evaluateActiveStatusEffects(state: PlayerState): {
  effects: ActiveStatusEffect[];
  buffs: ActiveStatusEffect[];
  debuffs: ActiveStatusEffect[];
} {
  const cascade = evaluateSystemCascade(state);
  const sleepInfo = getSleepMultiplier(state.owner.sleepHours);
  const relapseInfo = getRelapseMultiplier(state.relapseControl);
  const levelInfo = getLevelInfo(state.totalXp, state);
  const effectiveStats = computeEffectiveStats(state);
  const combos = evaluateSynergyCombos(state);

  const activeRelapse = state.relapseControl?.history?.find(
    (r) => r.id === state.relapseControl.activeRelapseId && !r.resolved
  );
  const recoverySummary = activeRelapse ? getRecoveryQuestProgressSummary(activeRelapse) : null;

  const remainingDebt = state.finance.debts.reduce((s, d) => s + Math.max(0, d.remaining), 0);
  const activeDebtsText = state.finance.debts
    .filter((d) => d.remaining > 0)
    .map((d) => `${d.creditor} ${d.remaining} грн`)
    .join(' · ');

  const effects: ActiveStatusEffect[] = [];

  // 1. Sleep Debuff (< 6.5h -> 0.78x) or Full Recovery Buff (>= 8.0h -> 1.08x)
  if (sleepInfo.isDebuff) {
    effects.push({
      id: 'debuff_sleep',
      kind: 'debuff',
      severity: 'high',
      title: 'Недосып (режим < 6.5 ч)',
      shortBadge: `Недосып ${sleepInfo.multiplier}×`,
      multiplierText: `${sleepInfo.multiplier}×`,
      cause: `Зафиксировано ${state.owner.sleepHours.toFixed(1)} ч сна (${state.owner.sleepWindow}) — ниже порога 6.5 ч.`,
      impact: `Все действия режутся множителем ${sleepInfo.multiplier}×, потолок Фокус-Маны снижен до 72, HP −10${state.owner.sleepHours < 6.0 ? ', потолок морали ограничен 1.05×' : ''}.`,
      removalCondition: 'Зафиксируйте сон ≥ 7.2 ч в разделе «Тело · Сон» (или через полевой мост #сон).',
      targetTab: 'trainer_food',
    });
  } else if (state.owner.sleepHours >= 8.0) {
    effects.push({
      id: 'buff_sleep_recovery',
      kind: 'buff',
      severity: 'positive',
      title: 'Полное восстановление сна',
      shortBadge: `Сон ${sleepInfo.multiplier}×`,
      multiplierText: `${sleepInfo.multiplier}×`,
      cause: `Подтверждённый сон ${state.owner.sleepHours.toFixed(1)} ч (≥ 8.0 ч).`,
      impact: 'Множитель сна 1.08×, каскад даёт +6 HP и +5 Фокус-Маны.',
      removalCondition: 'Удерживается при регулярном сне ≥ 8.0 ч; снимается при падении ниже 8.0 ч.',
      targetTab: 'trainer_food',
    });
  } else {
    effects.push({
      id: 'buff_sleep_normal',
      kind: 'buff',
      severity: 'positive',
      title: sleepInfo.label,
      shortBadge: `Сон ${sleepInfo.multiplier}×`,
      multiplierText: `${sleepInfo.multiplier}×`,
      cause: `Зафиксировано ${state.owner.sleepHours.toFixed(1)} ч сна (${state.owner.sleepWindow}).`,
      impact: `Множитель сна ${sleepInfo.multiplier}× без штрафа к потолку Mana.`,
      removalCondition: 'Для усиления до 1.08× (+6 HP / +5 Mana) доведите сон до ≥ 8.0 ч.',
      targetTab: 'trainer_food',
    });
  }

  // 2. Relapse Lock (0.75x / 0% sets) or Post-Relapse Stabilization (0.92x / 50% sets) or Clean Contour
  if (relapseInfo.isDebuff) {
    effects.push({
      id: 'debuff_relapse_lock',
      kind: 'debuff',
      severity: 'high',
      title: 'Откат срыва (блок контура)',
      shortBadge: `Срыв ${relapseInfo.multiplier.toFixed(2)}× (${recoverySummary ? `${recoverySummary.completedSteps}/3` : '0/3'})`,
      multiplierText: `${relapseInfo.multiplier.toFixed(2)}×`,
      cause: activeRelapse
        ? `Зафиксирован срыв (${activeRelapse.categoryLabel}): «${activeRelapse.whatHappened.slice(0, 80)}».`
        : 'Активен неснятый штраф срыва.',
      impact:
        'Множитель срыва 0.75×, мораль и серия сброшены в 1.00×, бонусы сетов 0%, Ворота уровня закрыты, Mana −18 и Дух −20.',
      removalCondition: `Закройте все 3 шага Квеста возврата (сейчас ${recoverySummary ? `${recoverySummary.completedSteps}/3` : '0/3'}, на шаге 3 — 2 разных календарных дня) с доказательством ≥ T2.`,
      targetTab: 'day_season',
    });
  } else if (relapseInfo.isStabilizing) {
    effects.push({
      id: 'debuff_stabilization',
      kind: 'debuff',
      severity: 'medium',
      title: 'Стабилизация после возврата',
      shortBadge: `Стабилизация 0.92× (${state.relapseControl.cleanDaysStreak}/3д)`,
      multiplierText: '0.92×',
      cause: `Квест возврата закрыт, но после срыва прошло ${state.relapseControl.cleanDaysStreak} из 3 чистых дней.`,
      impact: 'Множитель 0.92× и бонусы сетов привычек работают на 50% (плавный разгон без мгновенного отката).',
      removalCondition: `Удержите 3 чистых дня подряд (${state.relapseControl.cleanDaysStreak}/3), чтобы вернуть 1.00× и 100% сетов.`,
      targetTab: 'habits_streaks',
    });
  } else {
    effects.push({
      id: 'buff_clean_contour',
      kind: 'buff',
      severity: 'positive',
      title: 'Чистый контур',
      shortBadge: `Чистый · ${state.relapseControl.cleanDaysStreak}д`,
      multiplierText: '1.00×',
      cause: `Нет неснятых срывов; серия чистых дней: ${state.relapseControl.cleanDaysStreak}.`,
      impact: 'Сеты привычек открыты на 100%, Ворота уровней не заблокированы срывом.',
      removalCondition: 'Сохраняется, пока не зафиксирован новый срыв.',
      targetTab: 'habits_streaks',
    });
  }

  // 3. Level Gate Lock (when XP reached threshold but real-world requirements are open)
  if (levelInfo.gateBlocked && levelInfo.nextLevelGate) {
    const missingText = levelInfo.nextLevelGate.missingRequirements
      .map((r) => `${r.label} (${r.currentText} / ${r.targetText})`)
      .join('; ');
    effects.push({
      id: 'debuff_level_gate',
      kind: 'debuff',
      severity: 'medium',
      title: `Ворота Ур. ${levelInfo.level + 1} закрыты`,
      shortBadge: `Ворота Ур.${levelInfo.level + 1} (+${levelInfo.overflowXp} XP)`,
      cause: `Накоплен XP для Ур. ${levelInfo.level + 1} (запас +${levelInfo.overflowXp} XP), но не выполнены реальные условия перехода.`,
      impact: 'Уровень удерживается на текущем значении; новый XP продолжает честно копиться в запас.',
      removalCondition: `Закройте условия ворот: ${missingText}.`,
      targetTab: 'goals_lore',
    });
  }

  // 4. Blackout / Plan B Mode
  if (state.owner.blackoutMode) {
    effects.push({
      id: 'effect_blackout_plan_b',
      kind: 'buff',
      severity: 'medium',
      title: 'Блэкаут · Автономный План Б',
      shortBadge: 'План Б ×1.12 / ×0.88',
      multiplierText: '×1.12 / ×0.88',
      cause: 'Включён режим блэкаута / отключений света.',
      impact: 'Автономные блоки (тело, дорога 3 км, растяжка, медитация) усилены ×1.12 и +2 Дух; онлайн/экранные задачи ослаблены ×0.88 и тратят больше Mana (−8).',
      removalCondition: 'Отключите переключатель «Блэкаут» при возвращении стабильного света/сети.',
      targetTab: 'day_season',
    });
  }

  // 5. Resource Overload Debuffs / Peak Buffs (HP, Mana, Spirit)
  if (cascade.effectiveHp < 40) {
    effects.push({
      id: 'debuff_low_hp',
      kind: 'debuff',
      severity: 'high',
      title: 'Перегруз тела (HP < 40)',
      shortBadge: `HP ${cascade.effectiveHp} (×0.85)`,
      multiplierText: '0.85×',
      cause: `Эффективный HP упал до ${cascade.effectiveHp}/100 (с учётом сна).`,
      impact: 'Силовые тренировки и дорога 3 км режутся ×0.85; при высокой нагрузке (Авто-C ≥1.5×) рост статов снижен до ×0.85.',
      removalCondition: 'Поднимите HP ≥ 40 через сон, растяжку/йогу и нормальное питание/белок.',
      targetTab: 'trainer_food',
    });
  } else if (cascade.effectiveHp >= 75) {
    effects.push({
      id: 'buff_high_hp',
      kind: 'buff',
      severity: 'positive',
      title: 'Тонус тела (HP ≥ 75)',
      shortBadge: `Тонус HP ×1.05`,
      multiplierText: '1.05×',
      cause: `Эффективный HP составляет ${cascade.effectiveHp}/100.`,
      impact: 'Силовые тренировки и дорога 3 км получают бонус ×1.05.',
      removalCondition: 'Удерживается при HP ≥ 75.',
      targetTab: 'trainer_food',
    });
  }

  if (cascade.effectiveMana < 40) {
    effects.push({
      id: 'debuff_low_mana',
      kind: 'debuff',
      severity: 'high',
      title: 'Истощение фокуса (Mana < 40)',
      shortBadge: `Mana ${cascade.effectiveMana} (×0.85)`,
      multiplierText: '0.85×',
      cause: `Эффективная Фокус-Мана упала до ${cascade.effectiveMana}/100.`,
      impact: 'Умственные/экранные задачи (код, продажи, EN, YouTube) ×0.85; медитация усилена ×1.10.',
      removalCondition: 'Восстановите Фокус-Ману ≥ 40 сном или медитацией/тишиной.',
      targetTab: 'day_season',
    });
  } else if (cascade.effectiveMana >= 75) {
    effects.push({
      id: 'buff_high_mana',
      kind: 'buff',
      severity: 'positive',
      title: 'Ясность фокуса (Mana ≥ 75)',
      shortBadge: `Ясность ×1.05`,
      multiplierText: '1.05×',
      cause: `Эффективная Фокус-Мана составляет ${cascade.effectiveMana}/100.`,
      impact: 'Код/AI, продажи, английский и YouTube получают бонус ×1.05.',
      removalCondition: 'Удерживается при Mana ≥ 75.',
      targetTab: 'profession_books',
    });
  }

  if (cascade.effectiveSpirit < 35) {
    effects.push({
      id: 'debuff_low_spirit',
      kind: 'debuff',
      severity: 'high',
      title: 'Низкий Дух (< 35)',
      shortBadge: `Дух ${cascade.effectiveSpirit} (кап)`,
      cause: `Эффективный Дух упал до ${cascade.effectiveSpirit}/100.`,
      impact: 'Бафф морали снят в 1.00×, бонус серии ограничен потолком 1.15×.',
      removalCondition: 'Поднимите Дух ≥ 35 через закрытие реальных шагов, возврат или План Б.',
      targetTab: 'day_season',
    });
  } else if (cascade.effectiveSpirit >= 80) {
    effects.push({
      id: 'buff_high_spirit',
      kind: 'buff',
      severity: 'positive',
      title: 'Стойкий Дух (≥ 80)',
      shortBadge: `Дух ×1.04`,
      multiplierText: '1.04×',
      cause: `Эффективный Дух составляет ${cascade.effectiveSpirit}/100.`,
      impact: 'Все подтверждённые действия получают общий множитель ×1.04.',
      removalCondition: 'Удерживается при Духе ≥ 80.',
      targetTab: 'day_season',
    });
  }

  // 6. Morale & Streak Buffs
  if (cascade.effectiveMoraleMult > 1.0) {
    effects.push({
      id: 'buff_morale',
      kind: 'buff',
      severity: 'positive',
      title: 'Поднятый моральный дух',
      shortBadge: `Мораль +${Math.round((cascade.effectiveMoraleMult - 1) * 100)}%`,
      multiplierText: `${cascade.effectiveMoraleMult.toFixed(2)}×`,
      cause: 'Включён рабочий настрой и нет блокировок по срыву/Духу.',
      impact: `Усиливает опыт действий на ×${cascade.effectiveMoraleMult.toFixed(2)}.`,
      removalCondition: 'Снимается вручную, при срыве, Духе < 35 или недосыпе < 6 ч (кап 1.05×).',
      targetTab: 'day_season',
    });
  }

  if (state.streakDays > 0 && cascade.effectiveStreakMult > 1.0) {
    effects.push({
      id: 'buff_streak',
      kind: 'buff',
      severity: 'positive',
      title: `Серия ${state.streakDays} дн.`,
      shortBadge: `Серия ${cascade.effectiveStreakMult.toFixed(2)}×`,
      multiplierText: `${cascade.effectiveStreakMult.toFixed(2)}×`,
      cause: `Подряд активных календарных дней: ${state.streakDays}.`,
      impact: `+${Math.round((cascade.effectiveStreakMult - 1) * 100)}% к опыту (до +35% на 7+ дней).`,
      removalCondition: 'Обнуляется при пропуске календарного дня; временно обнуляется в 1.00× при срыве.',
      targetTab: 'habits_streaks',
    });
  }

  // 7. Boss «Чистый ноль» pressure or victory
  if (remainingDebt > 0) {
    effects.push({
      id: 'debuff_boss_clean_zero',
      kind: 'debuff',
      severity: 'medium',
      title: `Босс «Чистый ноль»: ${remainingDebt} грн`,
      shortBadge: `Босс: ${remainingDebt} ₴`,
      cause: `Незакрытые долги: ${activeDebtsText || `${remainingDebt} грн`}.`,
      impact: `Блокирует Ворота уровня (Ур.3: ≥200 грн, Ур.4: остаток ≤450 грн, Ур.5+: 0 грн). Рейтинг статов: ${effectiveStats.confirmedAverageRating}/100.`,
      removalCondition: 'Погасите долги в разделе «Финансы» с подтверждением платежа (улика).',
      targetTab: 'finance',
    });
  } else {
    effects.push({
      id: 'buff_boss_defeated',
      kind: 'buff',
      severity: 'positive',
      title: 'Босс «Чистый ноль» повержен',
      shortBadge: 'Долги: 0 ₴',
      cause: 'Все три долга (Вода, Магазин, Сосед) полностью закрыты.',
      impact: 'Финансовые ворота Ур.3–5+ по долгам открыты.',
      removalCondition: 'Сохраняется при удержании нулевого долга.',
      targetTab: 'finance',
    });
  }

  // 8. Active Synergy Sets summary (100% / 50% / 0%)
  const readyCombos = combos.filter(
    (c) => Boolean(c.readyToClaimWeekKey) && !c.alreadyClaimedCurrentWeek && !c.relapseBlocked && c.effectiveBonusXp > 0,
  );
  if (readyCombos.length > 0) {
    effects.push({
      id: 'buff_synergy_sets',
      kind: 'buff',
      severity: 'positive',
      title: `Готовые сеты (${readyCombos.length})`,
      shortBadge: `Сеты ${Math.round(cascade.synergyRampFactor * 100)}%`,
      cause: `Выполнены квоты окна 7д по связкам: ${readyCombos.map((c) => c.combo.name).join(', ')}.`,
      impact: `Доступно +${readyCombos.reduce((s, c) => s + c.effectiveBonusXp, 0)} бонусного XP по правилу приоритета 100% / 50% / 0%.`,
      removalCondition: 'Заберите бонус во вкладке «Связки и Сеты»; при срыве замок 0%.',
      targetTab: 'habits_streaks',
    });
  }

  return {
    effects,
    buffs: effects.filter((e) => e.kind === 'buff'),
    debuffs: effects.filter((e) => e.kind === 'debuff'),
  };
}

export interface CauseLogEntry {
  id: string;
  timestamp: string;
  isoDate: string;
  eventType: string;
  whatHappened: string;
  effectsSummary: string;
  statChanges: string[];
  resourceChanges: string[];
  xpDelta: number;
  whyFormula: string;
  proofText?: string;
  proofTierBadge?: string;
  sourceTag?: string;
  isReversal: boolean;
}

/**
 * Projects the unified EventLog into an explicit Cause → Effects → Why chain (CauseLog)
 * so every stat, resource, set, and XP shift is auditable without hidden magic.
 */
export function buildCauseLog(state: PlayerState, limit = 80): CauseLogEntry[] {
  const entries = (state.eventLog ?? []).slice(0, limit);
  return entries.map((ev) => {
    const statChanges: string[] = [];
    if (ev.statDeltas) {
      for (const [k, delta] of Object.entries(ev.statDeltas) as [StatKey, number][]) {
        if (typeof delta === 'number' && delta !== 0 && STAT_META[k]) {
          statChanges.push(`${STAT_META[k].label} ${delta > 0 ? '+' : ''}${delta}`);
        }
      }
    }

    const resourceChanges: string[] = [];
    if (ev.resourceDeltas) {
      if (typeof ev.resourceDeltas.hp === 'number' && ev.resourceDeltas.hp !== 0) {
        resourceChanges.push(`HP ${ev.resourceDeltas.hp > 0 ? '+' : ''}${ev.resourceDeltas.hp}`);
      }
      if (typeof ev.resourceDeltas.mana === 'number' && ev.resourceDeltas.mana !== 0) {
        resourceChanges.push(`Mana ${ev.resourceDeltas.mana > 0 ? '+' : ''}${ev.resourceDeltas.mana}`);
      }
      if (typeof ev.resourceDeltas.spirit === 'number' && ev.resourceDeltas.spirit !== 0) {
        resourceChanges.push(`Дух ${ev.resourceDeltas.spirit > 0 ? '+' : ''}${ev.resourceDeltas.spirit}`);
      }
    }

    const xpDelta = typeof ev.xpDelta === 'number' ? ev.xpDelta : 0;
    const effectParts: string[] = [];
    if (xpDelta !== 0) effectParts.push(`${xpDelta > 0 ? '+' : ''}${xpDelta} XP`);
    if (statChanges.length > 0) effectParts.push(statChanges.join(', '));
    if (resourceChanges.length > 0) effectParts.push(resourceChanges.join(', '));
    if (effectParts.length === 0) effectParts.push(ev.detail || 'Обновлён фактический статус без начисления XP');

    const proofTierMeta = ev.proofTier ? PROOF_TIER_META[ev.proofTier] : undefined;
    const proofTierBadge = proofTierMeta
      ? `${proofTierMeta.shortCode} ${proofTierMeta.label} (${proofTierMeta.multiplier.toFixed(2)}×)`
      : undefined;

    const sourceTag =
      typeof ev.actionKey === 'string' && ev.actionKey.startsWith('tg_field:')
        ? 'Telegram / Полевой мост'
        : ev.classificationLabel;

    const whyFormula =
      ev.formula ||
      (ev.isReversal
        ? 'Обратная корректировка: отмена исходного события без повторного фарма XP.'
        : ev.detail || 'Прямая фиксация факта в едином журнале EventLog.');

    return {
      id: ev.id,
      timestamp: ev.timestamp,
      isoDate: ev.isoDate || '',
      eventType: ev.type,
      whatHappened: ev.title,
      effectsSummary: effectParts.join(' · '),
      statChanges,
      resourceChanges,
      xpDelta,
      whyFormula,
      proofText: ev.proofText,
      proofTierBadge,
      sourceTag,
      isReversal: Boolean(ev.isReversal),
    };
  });
}
