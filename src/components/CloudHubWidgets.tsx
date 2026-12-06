import React, { useEffect, useMemo } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  Brain,
  Dumbbell,
  Flame,
  Heart,
  Shield,
  Sparkles,
  Target,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import type { PlayerState } from '../types/rpg';
import type { SystemCascadeState } from '../utils/engine';
import {
  buildCauseLog,
  type ActiveStatusEffect,
} from '../utils/statusEffects';
import { soundEngine } from '../utils/sound';
import type { DrawerGroupId, DrawerTabId } from './StitchHudShell';

export type CloudWidgetId = 'body' | 'boss' | 'tree' | 'chronicle';

interface CloudHubWidgetsProps {
  state: PlayerState;
  expandedId: CloudWidgetId | null;
  onExpand: (id: CloudWidgetId | null) => void;
  onOpenDrawer: (group: DrawerGroupId, tab?: DrawerTabId) => void;
  cascade: SystemCascadeState;
  confirmedAverageRating: number;
  level: number;
  gateBlocked: boolean;
  todayKcal: number;
  todayProtein: number;
  remainingDebt: number;
  fundsSaved: number;
  statusEffects: {
    effects: ActiveStatusEffect[];
    buffs: ActiveStatusEffect[];
    debuffs: ActiveStatusEffect[];
  };
  debtPulsing?: boolean;
}

const SPRING_CLOUD = {
  type: 'spring' as const,
  stiffness: 340,
  damping: 26,
  mass: 0.9,
};

export const CloudHubWidgets: React.FC<CloudHubWidgetsProps> = ({
  state,
  expandedId,
  onExpand,
  onOpenDrawer,
  cascade,
  confirmedAverageRating,
  level,
  gateBlocked,
  todayKcal,
  todayProtein,
  remainingDebt,
  fundsSaved,
  statusEffects,
  debtPulsing,
}) => {
  const prefersReducedMotion = useReducedMotion();

  // Close expanded cloud card on Escape
  useEffect(() => {
    if (!expandedId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onExpand(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expandedId, onExpand]);

  const totalDebtStart = useMemo(
    () => state.finance.debts.reduce((s, d) => s + Math.max(0, d.total), 0) || 1050,
    [state.finance.debts]
  );
  const bossDamagePct = Math.min(
    100,
    Math.round(((totalDebtStart - remainingDebt) / Math.max(1, totalDebtStart)) * 100)
  );
  const latestCause = useMemo(() => buildCauseLog(state, 2)[0] ?? null, [state]);
  const flowRunsCount = state.flowStudio?.runs?.length ?? 0;

  const pills: Array<{
    id: CloudWidgetId;
    title: string;
    compactValue: string;
    desktopSub: string;
    tone: 'emerald' | 'terracotta' | 'gold' | 'parchment';
    badge?: string;
    Icon: React.FC<{ className?: string }>;
    side: 'left' | 'right';
  }> = [
    {
      id: 'body',
      title: 'Состояние',
      compactValue: `${state.owner.weightKg.toFixed(1)}кг · ${state.owner.sleepHours.toFixed(1)}ч`,
      desktopSub: `${todayKcal} ккал · Белок ${todayProtein} г`,
      tone: state.owner.sleepHours < 6.5 ? 'terracotta' : 'emerald',
      badge: state.owner.sleepHours < 6.5 ? '×0.78' : undefined,
      Icon: Dumbbell,
      side: 'left',
    },
    {
      id: 'boss',
      title: 'Босс',
      compactValue: remainingDebt > 0 ? `${remainingDebt} ₴` : '0 ₴ ✓',
      desktopSub: `Фонды ${fundsSaved} ₴ · AI $${state.finance.monthlyIncomeUsd}`,
      tone: remainingDebt > 0 ? 'terracotta' : 'emerald',
      badge: remainingDebt > 0 ? 'Ноль' : 'Взят',
      Icon: Shield,
      side: 'right',
    },
    {
      id: 'tree',
      title: 'Дерево',
      compactValue: `${confirmedAverageRating}/100`,
      desktopSub: `Ур.${level} · ${state.totalXp} XP · 4 ветки`,
      tone: 'gold',
      Icon: Brain,
      side: 'left',
    },
    {
      id: 'chronicle',
      title: 'Лог · Flow',
      compactValue: `Б${statusEffects.buffs.length}/Д${statusEffects.debuffs.length}`,
      desktopSub: `YT ${state.youtube.subscribers}/${state.youtube.subscribersGoal} · Flow ${flowRunsCount}`,
      tone: 'parchment',
      Icon: Target,
      side: 'right',
    },
  ];

  const renderRestingPill = (pill: (typeof pills)[number], compactMobile: boolean) => {
    const { id, title, compactValue, desktopSub, tone, badge, Icon } = pill;
    const isExpanded = expandedId === id;

    const accentBorder =
      tone === 'terracotta'
        ? 'border-[#B85A1E]/80 hover:border-[#E6B566]'
        : tone === 'emerald'
          ? 'border-[#34D399]/60 hover:border-[#E6B566]'
          : 'border-[#C88A3B]/75 hover:border-[#E6B566]';

    const iconColor =
      tone === 'terracotta'
        ? 'text-[#FBBF24]'
        : tone === 'emerald'
          ? 'text-[#34D399]'
          : 'text-[#E6B566]';

    return (
      <motion.button
        key={`${compactMobile ? 'm' : 'd'}-${id}`}
        type="button"
        layoutId={compactMobile ? `cloud-m-${id}` : `cloud-d-${id}`}
        data-cloud-pill={id}
        onClick={() => {
          soundEngine.playClick();
          onExpand(id);
        }}
        whileHover={prefersReducedMotion ? undefined : { y: -2, scale: 1.02 }}
        whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
        transition={SPRING_CLOUD}
        className={`stitch-cloud-pill text-left min-w-0 pointer-events-auto ${accentBorder} ${
          id === 'boss' && debtPulsing ? 'vital-flash-gold' : ''
        } ${isExpanded ? 'opacity-0 pointer-events-none' : 'opacity-100'} ${
          compactMobile
            ? 'px-2.5 py-1.5 rounded-full flex items-center gap-1.5 shrink-0'
            : 'w-full px-4 py-3 rounded-2xl space-y-1'
        }`}
      >
        {compactMobile ? (
          <>
            <Icon className={`w-3.5 h-3.5 shrink-0 ${iconColor}`} />
            <div className="leading-tight min-w-0">
              <div className="text-[11px] font-bold text-[#F4EFE6] whitespace-nowrap">{title}</div>
              <div className="text-[10.5px] font-semibold text-[#E6B566] tabular-nums whitespace-nowrap">
                {compactValue}
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Icon className={`w-4.5 h-4.5 shrink-0 ${iconColor}`} />
                <span className="font-display text-lg font-bold text-[#F4EFE6] truncate leading-tight">
                  {title}
                </span>
              </div>
              {badge && (
                <span className="px-2 py-0.5 rounded-full bg-[#143528]/90 border border-[#C88A3B]/60 text-[10.5px] font-bold text-[#E6B566] shrink-0 tabular-nums">
                  {badge}
                </span>
              )}
            </div>
            <div className="text-[13px] font-bold text-[#E6B566] tabular-nums truncate">
              {compactValue}
            </div>
            <div className="text-[11.5px] font-medium text-[#CFE2D7]/85 tabular-nums truncate">
              {desktopSub}
            </div>
          </>
        )}
      </motion.button>
    );
  };

  const openAndCollapse = (group: DrawerGroupId, tab: DrawerTabId) => {
    soundEngine.playClick();
    onExpand(null);
    onOpenDrawer(group, tab);
  };

  return (
    <>
      {/* 1. MOBILE (< lg): COMPACT SINGLE-ROW CLOUD PILL RIBBON BELOW HEADER (HERO 100% UNOBSTRUCTED!) */}
      <div className="lg:hidden w-full flex items-center justify-start sm:justify-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 pointer-events-auto">
        {pills.map((p) => renderRestingPill(p, true))}
      </div>

      {/* 2. DESKTOP (lg+): LEFT & RIGHT FLOATING CLOUD FLANKS AROUND THE 3D ROOM HERO */}
      <div className="hidden lg:flex flex-1 min-h-0 items-center justify-between gap-6 pointer-events-none">
        <div className="w-68 space-y-4">
          {pills.filter((p) => p.side === 'left').map((p) => renderRestingPill(p, false))}
        </div>
        <div className="flex-1" />
        <div className="w-68 space-y-4">
          {pills.filter((p) => p.side === 'right').map((p) => renderRestingPill(p, false))}
        </div>
      </div>

      {/* 3. CENTER-EXPANDED LUMINOUS CLOUD CARD OVERLAY (SPRING TRANSITION + GLOW EFFECTS + REAL ACTIONS) */}
      <AnimatePresence>
        {expandedId && (
          <motion.div
            key="cloud-center-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Интерактивная облачная карточка"
            data-cloud-center-modal={expandedId}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                soundEngine.playClick();
                onExpand(null);
              }
            }}
            className="fixed inset-0 z-40 bg-[#081711]/74 backdrop-blur-md flex items-center justify-center p-3.5 sm:p-6 pointer-events-auto select-text"
          >
            <motion.div
              key={`cloud-center-card-${expandedId}`}
              initial={
                prefersReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.78, y: 24 }
              }
              animate={
                prefersReducedMotion
                  ? { opacity: 1 }
                  : { opacity: 1, scale: 1, y: 0 }
              }
              exit={
                prefersReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.84, y: 16 }
              }
              transition={SPRING_CLOUD}
              className="relative w-full max-w-md rounded-3xl stitch-cloud-expanded p-5 space-y-4 overflow-hidden"
            >
              {/* Luminous Ambient Glow Aura & Corner Sparks Inside Expanded Cloud */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-14 left-1/2 -translate-x-1/2 w-64 h-36 rounded-full"
                style={{
                  background:
                    expandedId === 'boss'
                      ? 'radial-gradient(circle, rgba(184, 90, 30, 0.36) 0%, transparent 72%)'
                      : 'radial-gradient(circle, rgba(230, 181, 102, 0.28) 0%, transparent 72%)',
                  filter: 'blur(18px)',
                }}
              />

              {/* Close Button */}
              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onExpand(null);
                }}
                aria-label="Свернуть облачную карточку"
                className="absolute top-3.5 right-3.5 z-10 w-9 h-9 rounded-full bg-[#143528]/90 border border-[#C88A3B]/80 hover:border-[#E6B566] text-[#E6B566] flex items-center justify-center active:scale-95 transition-transform"
              >
                <X className="w-4 h-4" />
              </button>

              {expandedId === 'body' && (
                <>
                  <div className="flex items-center gap-2.5 pr-10">
                    <div className="w-10 h-10 rounded-full bg-[#143528] border border-[#34D399]/70 flex items-center justify-center text-[#34D399]">
                      <Dumbbell className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#34D399]">
                        Тело · Сон · Питание
                      </div>
                      <h3 className="font-display text-2xl font-bold text-[#E6B566] leading-tight">
                        Состояние персонажа
                      </h3>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs tabular-nums">
                    <div className="rounded-2xl bg-[#081711]/82 border border-[#5C4018] p-3">
                      <div className="text-[#CFE2D7]/75">Сон и множитель</div>
                      <div className="text-lg font-bold text-[#F4EFE6] mt-0.5">
                        {state.owner.sleepHours.toFixed(1)} ч ·{' '}
                        <span className={cascade.sleepMult < 1 ? 'text-[#FBBF24]' : 'text-[#34D399]'}>
                          ×{cascade.sleepMult.toFixed(2)}
                        </span>
                      </div>
                    </div>
                    <div className="rounded-2xl bg-[#081711]/82 border border-[#5C4018] p-3">
                      <div className="text-[#CFE2D7]/75">Вес и Турник</div>
                      <div className="text-lg font-bold text-[#F4EFE6] mt-0.5">
                        {state.owner.weightKg.toFixed(1)} кг · {state.benchmarks.pullups}/{state.benchmarks.pullupsGoal}
                      </div>
                    </div>
                    <div className="col-span-2 rounded-2xl bg-[#081711]/82 border border-[#5C4018] p-3 flex items-center justify-between">
                      <div>
                        <div className="text-[#CFE2D7]/75">Сегодня КБЖУ и Белок</div>
                        <div className="text-base font-bold text-[#34D399] mt-0.5">
                          {todayKcal} ккал · Белок {todayProtein} г
                        </div>
                      </div>
                      <div className="flex items-center gap-2 text-xs font-bold">
                        <span className="inline-flex items-center gap-1 text-[#34D399]">
                          <Heart className="w-3.5 h-3.5" />
                          {cascade.effectiveHp}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[#1E88E5]">
                          <Zap className="w-3.5 h-3.5" />
                          {cascade.effectiveMana}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openAndCollapse('body', 'trainer_food')}
                      className="btn-3d-gold min-h-[42px] px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <span>Сон, Еда и Тренер</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openAndCollapse('body', 'avatar_3d')}
                      className="btn-3d-surface min-h-[42px] px-3 rounded-xl text-xs font-semibold text-[#E6B566]"
                    >
                      3D-Аватар (.glb) →
                    </button>
                  </div>
                </>
              )}

              {expandedId === 'boss' && (
                <>
                  <div className="flex items-center gap-2.5 pr-10">
                    <div className="w-10 h-10 rounded-full bg-[#B85A1E]/25 border border-[#FBBF24] flex items-center justify-center text-[#FBBF24]">
                      <Shield className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#FBBF24]">
                        Стартовый Босс · Ворота Ур.5
                      </div>
                      <h3 className="font-display text-2xl font-bold text-[#E6B566] leading-tight">
                        Босс «Чистый ноль»
                      </h3>
                    </div>
                  </div>

                  <div className="rounded-2xl bg-[#081711]/85 border border-[#B85A1E]/65 p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-xs font-bold tabular-nums">
                      <span className="text-[#F4EFE6]">
                        Остаток HP Босса: <span className="text-[#FBBF24]">{remainingDebt} ₴</span>
                      </span>
                      <span className="text-[#34D399]">Снято {bossDamagePct}%</span>
                    </div>
                    <div className="h-2.5 rounded-full bg-[#0E291E] border border-[#5C4018] overflow-hidden">
                      <div
                        className="h-full bar-glow-terracotta rounded-full transition-all duration-300"
                        style={{ width: `${Math.max(5, 100 - bossDamagePct)}%` }}
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 pt-1 text-[11px] tabular-nums">
                      {state.finance.debts.map((d) => (
                        <div
                          key={d.id}
                          className="rounded-lg bg-[#0E291E]/90 border border-[#5C4018] px-2 py-1.5 text-center"
                        >
                          <div className="text-[#CFE2D7]/75 truncate">{d.creditor}</div>
                          <div
                            className={`font-bold ${
                              d.remaining === 0 ? 'text-[#34D399]' : 'text-[#E6B566]'
                            }`}
                          >
                            {d.remaining} ₴
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs text-[#CFE2D7] tabular-nums px-1">
                    <span>Фонды: <strong className="text-[#34D399]">{fundsSaved} ₴</strong></span>
                    <span>Наличные: <strong className="text-[#F4EFE6]">{state.finance.cashUah} ₴</strong></span>
                    <span>AI/мес: <strong className="text-[#E6B566]">${state.finance.monthlyIncomeUsd}</strong></span>
                  </div>

                  <button
                    type="button"
                    onClick={() => openAndCollapse('finance', 'finance')}
                    className="btn-3d-gold w-full min-h-[44px] px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5"
                  >
                    <span>Открыть Финансы и нанести удар Боссу</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </>
              )}

              {expandedId === 'tree' && (
                <>
                  <div className="flex items-center gap-2.5 pr-10">
                    <div className="w-10 h-10 rounded-full bg-[#143528] border border-[#E6B566] flex items-center justify-center text-[#E6B566]">
                      <Brain className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#34D399]">
                        4 ветки · Уровень {level}
                      </div>
                      <h3 className="font-display text-2xl font-bold text-[#E6B566] leading-tight">
                        Дерево Навыков и Сеты
                      </h3>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs tabular-nums">
                    <div className="rounded-2xl bg-[#081711]/82 border border-[#5C4018] p-3">
                      <div className="text-[#CFE2D7]/75">Подтверждённый индекс</div>
                      <div className="text-xl font-bold text-[#34D399] mt-0.5">
                        {confirmedAverageRating}/100
                      </div>
                    </div>
                    <div className="rounded-2xl bg-[#081711]/82 border border-[#5C4018] p-3">
                      <div className="text-[#CFE2D7]/75">Опыт и Ворота</div>
                      <div className="text-xl font-bold text-[#E6B566] mt-0.5">
                        {state.totalXp} XP{gateBlocked ? ' · 🔒' : ''}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#081711]/75 border border-[#5C4018] px-3 py-2 text-xs text-[#CFE2D7]">
                    Контур: <strong className="text-[#E6B566]">{cascade.contourLabel}</strong> · Дух{' '}
                    <strong className="text-[#FBBF24] tabular-nums">{cascade.effectiveSpirit}</strong> · Срыв{' '}
                    <strong className="tabular-nums">×{cascade.relapseMult.toFixed(2)}</strong>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openAndCollapse('system', 'tree_stats')}
                      className="btn-3d-gold min-h-[42px] px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <span>2D-Дерево навыков</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openAndCollapse('system', 'habits_streaks')}
                      className="btn-3d-surface min-h-[42px] px-3 rounded-xl text-xs font-semibold text-[#E6B566] flex items-center justify-center gap-1"
                    >
                      <Flame className="w-3.5 h-3.5 text-[#FBBF24]" />
                      <span>Связки 21д</span>
                    </button>
                  </div>
                </>
              )}

              {expandedId === 'chronicle' && (
                <>
                  <div className="flex items-center gap-2.5 pr-10">
                    <div className="w-10 h-10 rounded-full bg-[#143528] border border-[#E6B566] flex items-center justify-center text-[#E6B566]">
                      <Sparkles className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#E6B566]">
                        CauseLog · YouTube · Flow · AI
                      </div>
                      <h3 className="font-display text-2xl font-bold text-[#E6B566] leading-tight">
                        Причины, Лог и Flow
                      </h3>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
                    {statusEffects.debuffs.slice(0, 2).map((d) => (
                      <span
                        key={d.id}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#B85A1E]/25 border border-[#B85A1E] text-[#FBBF24]"
                      >
                        <AlertTriangle className="w-3 h-3" />
                        {d.shortBadge}
                      </span>
                    ))}
                    {statusEffects.buffs.slice(0, 2).map((b) => (
                      <span
                        key={b.id}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#143528] border border-[#34D399]/55 text-[#34D399]"
                      >
                        <Sparkles className="w-3 h-3" />
                        {b.shortBadge}
                      </span>
                    ))}
                  </div>

                  {latestCause && (
                    <div className="rounded-xl bg-[#081711]/82 border border-[#5C4018] p-3 text-xs space-y-0.5">
                      <div className="text-[10.5px] text-[#CFE2D7]/70">Последняя запись CauseLog</div>
                      <div className="font-bold text-[#F4EFE6] truncate">{latestCause.whatHappened}</div>
                      <div className="text-[11px] text-[#34D399] truncate">{latestCause.effectsSummary}</div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openAndCollapse('chronicle', 'cause_log')}
                      className="btn-3d-gold min-h-[42px] px-3 rounded-xl text-xs font-bold"
                    >
                      Причины и Лог →
                    </button>
                    <button
                      type="button"
                      onClick={() => openAndCollapse('chronicle', 'flow_studio')}
                      className="btn-3d-surface min-h-[42px] px-3 rounded-xl text-xs font-semibold text-[#34D399] flex items-center justify-center gap-1.5"
                    >
                      <Workflow className="w-3.5 h-3.5" />
                      <span>Студия Flow ({flowRunsCount})</span>
                    </button>
                  </div>
                </>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
