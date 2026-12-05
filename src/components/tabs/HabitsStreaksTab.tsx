import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  Award,
  Check,
  CheckCircle2,
  Flame,
  Layers,
  Lock,
  PauseCircle,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Target,
} from 'lucide-react';
import type {
  ActionCategory,
  HabitBranch,
  HabitStatus,
  PlayerState,
  ResourceDeltas,
  StatKey,
} from '../../types/rpg';
import { STAT_META } from '../../utils/engine';
import { getLocalDateKey } from '../../utils/pillarsCalendar';
import {
  computeHabitCycleMetrics,
  evaluateRolling7dQuotas,
  evaluateSynergyCombos,
  getGoalBranchWhyNow,
  getHabitWhyNow,
  HABIT_BRANCH_LIST,
  HABIT_BRANCH_META,
  HABIT_CATALOG,
  type HabitCatalogTemplate,
} from '../../utils/habitsAndBlindSpots';

export interface CustomHabitCreatePayload {
  title: string;
  description: string;
  branch: HabitBranch;
  category: ActionCategory;
  targetStats: StatKey[];
  resourceBonus?: ResourceDeltas;
}

interface HabitsStreaksTabProps {
  state: PlayerState;
  onToggleHabitToday: (habitId: string, coords: { x: number; y: number }) => void;
  onActivateCatalogHabit: (template: HabitCatalogTemplate) => void;
  onCreateCustomHabit: (payload: CustomHabitCreatePayload) => void;
  onSetHabitStatus: (habitId: string, status: HabitStatus) => void;
  onStartNextHabitCycle: (habitId: string) => void;
  onClaimSynergyCombo: (comboId: string, weekKey: string, coords: { x: number; y: number }) => void;
  onReorderComboPriority?: (comboId: string, direction: 'up' | 'down') => void;
}

const BRANCH_DEFAULT_CATEGORY: Record<HabitBranch, ActionCategory> = {
  finance_ai: 'sales_finance',
  body_regime: 'strength_workout',
  youtube: 'youtube',
  focus_english_antirelapse: 'meditation_thoughts',
};

const ALL_STAT_KEYS: StatKey[] = [
  'discipline',
  'focus',
  'resilience',
  'mastery',
  'strength',
  'endurance',
  'intelligence',
  'charisma',
  'flexibility',
];

export const HabitsStreaksTab: React.FC<HabitsStreaksTabProps> = ({
  state,
  onToggleHabitToday,
  onActivateCatalogHabit,
  onCreateCustomHabit,
  onSetHabitStatus,
  onStartNextHabitCycle,
  onClaimSynergyCombo,
  onReorderComboPriority,
}) => {
  const todayKey = getLocalDateKey();
  const [catalogBranchFilter, setCatalogBranchFilter] = useState<'all' | HabitBranch>('all');
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customTitle, setCustomTitle] = useState('');
  const [customDesc, setCustomDesc] = useState('');
  const [customBranch, setCustomBranch] = useState<HabitBranch>('finance_ai');
  const [customStats, setCustomStats] = useState<StatKey[]>(['discipline', 'mastery']);
  const [customResource, setCustomResource] = useState<'none' | 'hp' | 'mana' | 'spirit'>('spirit');
  const [doubleClickNotice, setDoubleClickNotice] = useState<string | null>(null);
  const lastToggleRef = useRef<{ habitId: string; at: number } | null>(null);

  const habits = state.habits ?? [];
  const activeHabits = useMemo(() => habits.filter((h) => h.status === 'active'), [habits]);
  const maintenanceOrArchived = useMemo(
    () => habits.filter((h) => h.status !== 'active'),
    [habits]
  );

  const habitMetricsMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeHabitCycleMetrics>>();
    for (const h of habits) {
      map.set(h.id, computeHabitCycleMetrics(h, todayKey));
    }
    return map;
  }, [habits, todayKey]);

  const rolling7dQuotas = useMemo(
    () => evaluateRolling7dQuotas(state, todayKey),
    [state, todayKey]
  );

  const activeDoneToday = activeHabits.filter((h) => habitMetricsMap.get(h.id)?.completedToday).length;
  const holdingStreaksCount = activeHabits.filter(
    (h) => (habitMetricsMap.get(h.id)?.currentStreak ?? 0) >= 2
  ).length;
  const slippedCount = activeHabits.filter((h) => habitMetricsMap.get(h.id)?.slipped).length;

  const combos = useMemo(() => evaluateSynergyCombos(state, todayKey), [state, todayKey]);
  const habitById = useMemo(() => new Map(habits.map((h) => [h.id, h])), [habits]);

  const filteredCatalog = useMemo(
    () =>
      catalogBranchFilter === 'all'
        ? HABIT_CATALOG
        : HABIT_CATALOG.filter((t) => t.branch === catalogBranchFilter),
    [catalogBranchFilter]
  );

  const handleSafeToggleHabit = (habitId: string, e: React.MouseEvent<HTMLElement>) => {
    const now = Date.now();
    if (
      lastToggleRef.current &&
      lastToggleRef.current.habitId === habitId &&
      now - lastToggleRef.current.at < 1200
    ) {
      setDoubleClickNotice('Защита от двойного клика: отметка уже обработана.');
      window.setTimeout(() => setDoubleClickNotice(null), 1800);
      return;
    }
    lastToggleRef.current = { habitId, at: now };
    const r = e.currentTarget.getBoundingClientRect();
    onToggleHabitToday(habitId, {
      x: r.left + r.width / 2,
      y: r.top,
    });
  };

  const handleToggleCustomStat = (sk: StatKey) => {
    setCustomStats((prev) => {
      if (prev.includes(sk)) {
        return prev.length > 1 ? prev.filter((x) => x !== sk) : prev;
      }
      if (prev.length >= 3) {
        return [...prev.slice(1), sk];
      }
      return [...prev, sk];
    });
  };

  const handleSubmitCustomHabit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = customTitle.trim();
    if (cleanTitle.length < 3) return;
    const resourceBonus: ResourceDeltas | undefined =
      customResource === 'none' ? undefined : { [customResource]: 3 };
    onCreateCustomHabit({
      title: cleanTitle,
      description:
        customDesc.trim() || `Личная привычка ветки «${HABIT_BRANCH_META[customBranch].shortLabel}»`,
      branch: customBranch,
      category: BRANCH_DEFAULT_CATEGORY[customBranch],
      targetStats: customStats.length > 0 ? customStats : ['discipline'],
      resourceBonus,
    });
    setCustomTitle('');
    setCustomDesc('');
    setShowCustomForm(false);
  };

  return (
    <div className="space-y-5">
      {/* Header & KPI Strip */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#E6B566] flex items-center gap-2">
              <Flame className="w-6 h-6 text-[#C88A3B] shrink-0" />
              <span>Привычки и стрики · Цикл 21 день (3×7)</span>
            </h2>
            <p className="text-xs text-[#CFE2D7]/75 mt-0.5">
              Закрепление по 3 недели × 7 ячеек · Бонус за 7/7 дней подряд и сет-бонусы за связки из 3 привычек · Дата: {todayKey}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowCustomForm((v) => !v)}
            className="btn-3d-gold min-h-[38px] px-3.5 rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>{showCustomForm ? 'Скрыть форму' : 'Своя привычка'}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums">
          <div className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-3">
            <div className="text-[11px] font-sans text-[#CFE2D7]/75">В цикле сегодня</div>
            <div className="text-lg font-bold text-[#E6B566]">
              {activeDoneToday}/{activeHabits.length}
            </div>
          </div>
          <div className="rounded-lg bg-[#0B2017]/80 border border-emerald-500/35 p-3">
            <div className="text-[11px] font-sans text-[#CFE2D7]/75">Держатся стрики (2+д)</div>
            <div className="text-lg font-bold text-emerald-300">{holdingStreaksCount}</div>
          </div>
          <div
            className={`rounded-lg bg-[#0B2017]/80 border p-3 ${
              slippedCount > 0 ? 'border-amber-500/50' : 'border-[#5C4018]'
            }`}
          >
            <div className="text-[11px] font-sans text-[#CFE2D7]/75">Просели вчера</div>
            <div className={`text-lg font-bold ${slippedCount > 0 ? 'text-amber-300' : 'text-[#CFE2D7]'}`}>
              {slippedCount}
            </div>
          </div>
          <div className="rounded-lg bg-[#0B2017]/80 border border-[#C88A3B]/50 p-3">
            <div className="text-[11px] font-sans text-[#CFE2D7]/75">В поддержке / архиве</div>
            <div className="text-lg font-bold text-[#E6B566]">{maintenanceOrArchived.length}</div>
          </div>
        </div>

        {doubleClickNotice && (
          <div className="rounded-lg bg-amber-950/50 border border-amber-500/45 px-3 py-2 text-xs text-amber-200">
            {doubleClickNotice}
          </div>
        )}

        {/* Custom Habit Creator */}
        {showCustomForm && (
          <form
            onSubmit={handleSubmitCustomHabit}
            className="rounded-xl bg-[#0B2017]/90 border border-[#C88A3B]/45 p-3.5 space-y-3"
          >
            <div className="text-xs font-bold text-[#E6B566]">
              Создать свою привычку (цикл 21 день: 3×7)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder="Название (напр.: 20 мин кода без соцсетей)"
                className="min-h-[38px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
              />
              <select
                value={customBranch}
                onChange={(e) => setCustomBranch(e.target.value as HabitBranch)}
                className="min-h-[38px] rounded-lg bg-[#143528] border border-[#5C4018] px-2.5 text-xs text-[#F4EFE6] focus:outline-none focus:border-[#C88A3B]"
                aria-label="Ветка целей привычки"
              >
                {HABIT_BRANCH_LIST.map((br) => (
                  <option key={br} value={br}>
                    {HABIT_BRANCH_META[br].label}
                  </option>
                ))}
              </select>
            </div>
            <input
              type="text"
              value={customDesc}
              onChange={(e) => setCustomDesc(e.target.value)}
              placeholder="Конкретный критерий выполнения за день (опционально)"
              className="w-full min-h-[36px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
            />

            <div className="space-y-1.5">
              <div className="text-[11px] text-[#CFE2D7]">
                Прокачиваемые характеристики (выберите 1–3):
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ALL_STAT_KEYS.map((sk) => {
                  const selected = customStats.includes(sk);
                  return (
                    <button
                      key={sk}
                      type="button"
                      onClick={() => handleToggleCustomStat(sk)}
                      className={`px-2 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                        selected
                          ? 'bg-[#C88A3B]/20 border-[#E6B566] text-[#E6B566]'
                          : 'bg-[#143528] border-[#5C4018] text-[#CFE2D7]/75 hover:text-[#F4EFE6]'
                      }`}
                    >
                      {STAT_META[sk].label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                <span className="text-[#CFE2D7]/75">Ресурс:</span>
                {(
                  [
                    { id: 'none', label: 'Без ресурса' },
                    { id: 'hp', label: '+3 HP' },
                    { id: 'mana', label: '+3 Mana' },
                    { id: 'spirit', label: '+3 Дух' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setCustomResource(opt.id)}
                    className={`px-2 py-1 rounded border text-[11px] ${
                      customResource === opt.id
                        ? 'bg-emerald-950/60 border-emerald-400 text-emerald-200'
                        : 'bg-[#143528] border-[#5C4018] text-[#CFE2D7]/75'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <button
                type="submit"
                disabled={customTitle.trim().length < 3}
                className="btn-3d-gold min-h-[38px] px-4 rounded-lg text-xs font-bold disabled:opacity-45 disabled:cursor-not-allowed"
              >
                Добавить в цикл 21д
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Active Habits 3×7 Grid */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
            <Target className="w-5 h-5 text-[#C88A3B]" />
            <span>Активные привычки цикла ({activeHabits.length})</span>
          </h3>
          <span className="text-[11px] text-[#CFE2D7]/75">
            7/7 дней подряд = бонус стрика (+40 XP и статы в Хронику)
          </span>
        </div>

        {activeHabits.length === 0 ? (
          <div className="rounded-lg bg-[#0B2017]/75 border border-[#5C4018] p-4 text-xs text-[#CFE2D7]/75">
            Нет активных привычек. Выберите 2–4 базовые привычки из каталога ниже или создайте свою.
          </div>
        ) : (
          <div className="space-y-3">
            {activeHabits.map((habit) => {
              const m = habitMetricsMap.get(habit.id) ?? computeHabitCycleMetrics(habit, todayKey);
              const branchMeta = HABIT_BRANCH_META[habit.branch];
              const whyNow = getHabitWhyNow(habit, state, todayKey);

              return (
                <div
                  key={habit.id}
                  className={`rounded-xl border p-3.5 space-y-3 transition-all ${
                    m.cycleCompleted
                      ? 'bg-emerald-950/25 border-emerald-400/60'
                      : m.completedToday
                        ? 'bg-emerald-950/15 border-emerald-500/45'
                        : m.slipped
                          ? 'bg-amber-950/20 border-amber-500/50'
                          : 'bg-[#0B2017]/85 border-[#5C4018]'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${branchMeta.badgeClass}`}
                        >
                          {branchMeta.shortLabel}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-[#0B2017] border border-[#5C4018] text-[10px] font-mono text-[#CFE2D7] tabular-nums">
                          Цикл #{habit.cycleNumber} · {m.totalCycleDays}/21
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-bold tabular-nums ${
                            m.currentWeekFilled >= 7
                              ? 'bg-emerald-950/70 border-emerald-400/60 text-emerald-200'
                              : 'bg-[#C88A3B]/15 border-[#C88A3B]/45 text-[#E6B566]'
                          }`}
                        >
                          Нед. {m.currentWeekNumber}: {m.currentWeekFilled}/7 · Стрик {m.currentStreak}д
                        </span>
                        {m.slipped && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-950/75 border border-amber-400/60 text-amber-200 text-[10px] font-semibold flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" />
                            <span>Просел вчера</span>
                          </span>
                        )}
                      </div>

                      <h4 className="text-sm sm:text-base font-bold text-[#F4EFE6] leading-snug">
                        {habit.title}
                      </h4>
                      <p className="text-xs text-[#CFE2D7]/75 leading-relaxed">{habit.description}</p>
                      <div className="text-[11px] text-[#E6B566]/90 bg-[#143528]/80 border border-[#5C4018] rounded-md px-2.5 py-1.5 leading-snug">
                        <span className="font-semibold text-[#E6B566]">Почему сейчас: </span>
                        {whyNow}
                      </div>
                    </div>

                    <div className="flex sm:flex-col items-stretch sm:items-end gap-1.5 shrink-0">
                      {!m.cycleCompleted ? (
                        <button
                          type="button"
                          onClick={(e) => handleSafeToggleHabit(habit.id, e)}
                          className={`min-h-[40px] px-3.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all active:scale-95 ${
                            m.completedToday
                              ? 'bg-emerald-600/25 border border-emerald-400/70 text-emerald-200 hover:bg-emerald-600/35'
                              : 'btn-3d-gold'
                          }`}
                        >
                          {m.completedToday ? (
                            <>
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                              <span>Выполнено сегодня</span>
                            </>
                          ) : (
                            <>
                              <Check className="w-4 h-4 shrink-0" />
                              <span>Отметить день</span>
                            </>
                          )}
                        </button>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => onStartNextHabitCycle(habit.id)}
                            className="btn-3d-gold min-h-[36px] px-3 rounded-lg text-xs font-bold flex items-center gap-1"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Новый цикл 21д</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onSetHabitStatus(habit.id, 'maintenance')}
                            className="btn-3d-navy min-h-[36px] px-2.5 rounded-lg text-xs text-emerald-200 flex items-center gap-1"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>В поддержку</span>
                          </button>
                        </div>
                      )}

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onSetHabitStatus(habit.id, 'maintenance')}
                          className="min-h-[28px] px-2 rounded border border-[#5C4018] bg-[#0E291E] text-[10px] text-[#CFE2D7] hover:text-[#F4EFE6] flex items-center gap-1"
                          title="Перевести в поддержку (сохранит историю)"
                        >
                          <PauseCircle className="w-3 h-3" />
                          <span>Поддержка</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onSetHabitStatus(habit.id, 'archived')}
                          className="min-h-[28px] px-2 rounded border border-[#5C4018] bg-[#0E291E] text-[10px] text-[#CFE2D7]/75 hover:text-rose-300 flex items-center gap-1"
                          title="Убрать в архив (история сохранится)"
                        >
                          <Archive className="w-3 h-3" />
                          <span>Архив</span>
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* 3×7 Visual Cycle Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2 pt-1">
                    {m.weeks.map((weekCells, wIdx) => {
                      const weekNum = wIdx + 1;
                      const filledInWeek = weekCells.filter((c) => c.filled).length;
                      const weekRewardClaimed = (habit.streakBonusWeeksAwarded ?? []).includes(
                        weekNum
                      );

                      return (
                        <div
                          key={`${habit.id}_w${weekNum}`}
                          className={`rounded-lg border p-2 space-y-1.5 ${
                            filledInWeek === 7
                              ? 'bg-emerald-950/35 border-emerald-500/45'
                              : m.currentWeekNumber === weekNum
                                ? 'bg-[#0E291E]/90 border-[#C88A3B]/35'
                                : 'bg-[#081711]/80 border-[#5C4018]'
                          }`}
                        >
                          <div className="flex items-center justify-between text-[10px] font-mono">
                            <span className="text-[#CFE2D7] font-semibold">
                              Неделя {weekNum} (д. {wIdx * 7 + 1}–{wIdx * 7 + 7})
                            </span>
                            <span
                              className={
                                filledInWeek === 7
                                  ? 'text-emerald-300 font-bold'
                                  : 'text-[#CFE2D7]/75'
                              }
                            >
                              {filledInWeek}/7{weekRewardClaimed ? ' ★' : ''}
                            </span>
                          </div>
                          <div className="grid grid-cols-7 gap-1">
                            {weekCells.map((cell) => (
                              <div
                                key={cell.dayNumber}
                                title={
                                  cell.filled
                                    ? `День ${cell.dayNumber}: выполнено (${cell.dateKey ?? ''})`
                                    : cell.isNextSlot
                                      ? `День ${cell.dayNumber}: следующая отметка`
                                      : `День ${cell.dayNumber}`
                                }
                                className={`h-6 rounded flex items-center justify-center font-mono text-[10px] font-bold border transition-all ${
                                  cell.filled
                                    ? 'bg-gradient-to-br from-emerald-500/85 to-teal-400/80 border-emerald-300 text-[#0B2017]'
                                    : cell.isNextSlot
                                      ? 'bg-[#C88A3B]/15 border-[#E6B566]/80 text-[#E6B566]'
                                      : 'bg-[#0E291E] border-[#5C4018] text-[#CFE2D7]/60'
                                }`}
                              >
                                {cell.filled ? '✓' : cell.dayNumber}
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Stats & Resources Footer */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#CFE2D7]/75 pt-1 border-t border-[#5C4018]">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                      <span className="text-[#CFE2D7] font-sans">Качает:</span>
                      {habit.targetStats.map((sk) => (
                        <span key={sk} className="text-[#E6B566]">
                          {STAT_META[sk].short}
                        </span>
                      ))}
                      {habit.resourceBonus?.hp ? (
                        <span className="text-emerald-300">+{habit.resourceBonus.hp} HP</span>
                      ) : null}
                      {habit.resourceBonus?.mana ? (
                        <span className="text-[#E6B566]">+{habit.resourceBonus.mana} Mana</span>
                      ) : null}
                      {habit.resourceBonus?.spirit ? (
                        <span className="text-[#E6B566]">+{habit.resourceBonus.spirit} Дух</span>
                      ) : null}
                    </div>
                    <span>
                      Рекорд стрика: <strong className="text-[#F4EFE6]/90">{m.bestStreak}д</strong> · Всего отметок:{' '}
                      <strong className="text-[#F4EFE6]/90">{habit.totalCompletedAllTime}</strong>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Rolling 7-Day Window Quotas (Anti-Sunday-Burst Rhythm Control) */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3 border-[#C88A3B]/50">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-lg sm:text-xl font-bold text-[#E6B566] flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[#E6B566] shrink-0" />
              <span>Недельные квоты · Скользящее окно 7 дней</span>
            </h3>
            <p className="text-xs text-[#CFE2D7]/75">
              Считаются уникальные календарные дни в окне [сегодня − 6д .. сегодня] — закрыть неделю одним рывком в воскресенье нельзя
            </p>
          </div>
          {rolling7dQuotas[0] && (
            <span className="px-2 py-0.5 rounded bg-[#0B2017] border border-[#5C4018] font-mono text-[10px] text-[#CFE2D7]">
              Окно: {rolling7dQuotas[0].windowLabel}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          {rolling7dQuotas.map((q) => {
            const pct = Math.min(100, Math.round((q.activeDays7d / q.targetDays7d) * 100));
            return (
              <div
                key={q.id}
                className={`rounded-lg border p-3 space-y-2 ${
                  q.passed
                    ? 'bg-emerald-950/25 border-emerald-500/45'
                    : 'bg-[#0B2017]/85 border-[#5C4018]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#F4EFE6]">{q.label}</span>
                  <span
                    className={`font-mono font-bold tabular-nums ${
                      q.passed ? 'text-emerald-300' : 'text-[#E6B566]'
                    }`}
                  >
                    {q.activeDays7d}/{q.targetDays7d} дн.
                  </span>
                </div>
                <div className="h-2 rounded-sm bg-[#081711] border border-[#5C4018] overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      q.passed ? 'bg-emerald-400' : 'bg-[#C88A3B]'
                    }`}
                    style={{ width: `${Math.max(4, pct)}%` }}
                  />
                </div>
                <div className="text-[10.5px] font-mono text-[#CFE2D7]/75 tabular-nums">
                  Действий за 7д: {q.totalActions7d} · Ритм: {q.passed ? 'выполнен ✓' : 'в процессе'}
                </div>
                {q.antiBurstNote && (
                  <div className="text-[10.5px] text-amber-300 leading-snug">
                    {q.antiBurstNote}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Synergy Combos (Strict Priority 1.0 / 0.5 / 0 + Rolling 7d + Evidence Tier + Relapse 0% Lock) */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3.5 border-[#C88A3B]/40">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
              <Layers className="w-5 h-5 text-[#C88A3B]" />
              <span>Синергия комбинаций (приоритет 1.0 / 0.5 / 0 · окно 7д)</span>
            </h3>
            <p className="text-xs text-[#CFE2D7]/75">
              Общая привычка отдаёт 100% первому активному сету по приоритету, 50% второму и 0% третьему (без штрафа за количество привычек). Бонус масштабируется от контура и ранга улики (Tier 1 / 2 / 3).
            </p>
          </div>
          {combos[0] && (
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
              <span className="px-2 py-0.5 rounded bg-[#143528] border border-[#C88A3B]/55 text-[#E6B566]">
                {combos[0].evidenceTier.label} ({combos[0].evidenceTier.multiplier.toFixed(2)}×)
              </span>
              <span className="px-2 py-0.5 rounded bg-[#0B2017] border border-[#5C4018] text-[#F4EFE6]/90">
                Контур {combos[0].contourMultiplier.toFixed(2)}×
              </span>
            </div>
          )}
        </div>

        {combos[0]?.relapseBlocked ? (
          <div className="rounded-lg bg-rose-950/45 border border-rose-500/50 px-3 py-2.5 text-xs text-rose-200 flex items-center gap-2">
            <Lock className="w-4 h-4 text-rose-300 shrink-0" />
            <span>{combos[0].blockReason}</span>
          </div>
        ) : combos[0]?.synergyRampFactor === 0.5 ? (
          <div className="rounded-lg bg-amber-950/40 border border-amber-500/45 px-3 py-2.5 text-xs text-amber-200 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-amber-300 shrink-0" />
            <span>
              Плавный возврат после Квеста возврата: бонусы сетов открыты на 50% (0.50×). Удержите 3 чистых дня подряд ({state.relapseControl.cleanDaysStreak}/3) для полного возврата 100%.
            </span>
          </div>
        ) : null}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {combos.map((item, idx) => {
            const missingTemplates = item.combo.habitIds
              .filter((hid) => {
                const existing = habitById.get(hid);
                return !existing || existing.status !== 'active';
              })
              .map((hid) => HABIT_CATALOG.find((t) => t.id === hid))
              .filter((t): t is HabitCatalogTemplate => Boolean(t));

            return (
              <div
                key={item.combo.id}
                className={`rounded-xl border p-3.5 flex flex-col gap-2.5 ${
                  item.relapseBlocked
                    ? 'bg-rose-950/15 border-rose-500/40'
                    : item.readyToClaimWeekKey
                      ? 'bg-[#C88A3B]/12 border-[#E6B566]'
                      : item.allActive
                        ? 'bg-[#0B2017]/90 border-emerald-500/40'
                        : 'bg-[#0B2017]/80 border-[#5C4018]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-1.5 py-0.5 rounded bg-[#C88A3B]/20 border border-[#C88A3B]/50 text-[#E6B566] font-mono text-[10px] font-bold">
                        Приоритет #{idx + 1}
                      </span>
                      <span className="text-sm font-bold text-[#E6B566]">{item.combo.name}</span>
                    </div>
                    <p className="text-[11px] text-[#CFE2D7]/75 leading-snug mt-0.5">
                      {item.combo.subtitle}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {onReorderComboPriority && (
                      <>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => onReorderComboPriority(item.combo.id, 'up')}
                          className="w-7 h-7 rounded bg-[#0B2017] border border-[#5C4018] hover:border-[#C88A3B] text-[#CFE2D7] flex items-center justify-center disabled:opacity-30"
                          title="Повысить приоритет сета (перераспределить веса общих привычек 1.0 / 0.5 / 0)"
                          aria-label="Повысить приоритет сета"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === combos.length - 1}
                          onClick={() => onReorderComboPriority(item.combo.id, 'down')}
                          className="w-7 h-7 rounded bg-[#0B2017] border border-[#5C4018] hover:border-[#C88A3B] text-[#CFE2D7] flex items-center justify-center disabled:opacity-30"
                          title="Понизить приоритет сета"
                          aria-label="Понизить приоритет сета"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold ${
                        item.allActive
                          ? 'bg-emerald-950/65 border-emerald-400/50 text-emerald-200'
                          : 'bg-[#0B2017] border-[#5C4018] text-[#CFE2D7]'
                      }`}
                    >
                      {item.activeCount}/{item.requiredCount}
                    </span>
                  </div>
                </div>

                <ul className="space-y-1 text-[11px]">
                  {item.habitsStatus.map((hs) => (
                    <li
                      key={hs.habitId}
                      className="flex items-center justify-between gap-1.5 rounded bg-[#143528]/75 border border-[#5C4018] px-2 py-1"
                    >
                      <span
                        className={`truncate ${
                          hs.isActive ? 'text-[#F4EFE6]' : 'text-[#CFE2D7]/60'
                        }`}
                      >
                        {hs.isActive ? '● ' : '○ '}
                        {hs.title}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10px]">
                        {hs.isActive && (
                          <span
                            className={`px-1.5 py-[1px] rounded border ${
                              hs.assignedWeight === 1
                                ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
                                : hs.assignedWeight === 0.5
                                  ? 'bg-amber-950/60 border-amber-500/40 text-amber-200'
                                  : 'bg-[#0B2017] border-[#5C4018] text-[#CFE2D7]/75'
                            }`}
                            title="Вклад этой привычки в данный сет по правилу приоритета 1.0 / 0.5 / 0"
                          >
                            {Math.round(hs.assignedWeight * 100)}%
                          </span>
                        )}
                        <span
                          className={
                            hs.ready7of7
                              ? 'text-emerald-300 font-bold'
                              : hs.isActive
                                ? 'text-[#E6B566]'
                                : 'text-[#CFE2D7]/60'
                          }
                        >
                          {hs.isActive ? `${hs.weekFilled}/7д` : 'выкл'}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>

                <div className="rounded bg-[#081711] border border-[#5C4018] px-2.5 py-2 text-[10.5px] font-mono leading-snug space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[#CFE2D7]">
                    <span>Вес сета: {Math.round(item.priorityWeightFactor * 100)}%</span>
                    <span className={item.relapseBlocked ? 'text-rose-300 font-bold' : 'text-emerald-300 font-bold'}>
                      {item.relapseBlocked
                        ? 'Срыв: 0% (0 XP)'
                        : `Масштаб ×${item.effectiveScaleMultiplier.toFixed(2)} → +${item.effectiveBonusXp} XP`}
                    </span>
                  </div>
                  <div className="text-[10px] text-[#CFE2D7]/75">
                    База {item.combo.bonusXp} XP × вес {Math.round(item.priorityWeightFactor * 100)}% × контур {item.contourMultiplier.toFixed(2)}× × {item.evidenceTier.label.split('·')[0].trim()} ({item.evidenceTier.multiplier.toFixed(2)}×)
                    {item.synergyRampFactor === 0.5 ? ' × возврат 50%' : ''}
                  </div>
                </div>

                <div className="mt-auto pt-1">
                  {item.relapseBlocked ? (
                    <div className="text-[11px] text-rose-300 font-semibold flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                      <span>Заблокировано (0%) до закрытия Квеста возврата и восстановления</span>
                    </div>
                  ) : item.readyToClaimWeekKey ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        onClaimSynergyCombo(item.combo.id, item.readyToClaimWeekKey!, {
                          x: r.left + r.width / 2,
                          y: r.top,
                        });
                      }}
                      className="btn-3d-gold w-full min-h-[36px] rounded-lg text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <Award className="w-4 h-4" />
                      <span>Забрать сет-бонус (+{item.effectiveBonusXp} XP)</span>
                    </button>
                  ) : item.alreadyClaimedCurrentWeek ? (
                    <div className="text-[11px] text-emerald-300 font-semibold flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Сет-бонус этого 7-дневного окна уже засчитан</span>
                    </div>
                  ) : missingTemplates.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        for (const tpl of missingTemplates) {
                          onActivateCatalogHabit(tpl);
                        }
                      }}
                      className="btn-3d-navy w-full min-h-[34px] rounded-lg text-[11px] text-[#E6B566] flex items-center justify-center gap-1.5"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Активировать связку (+{missingTemplates.length})</span>
                    </button>
                  ) : (
                    <div className="text-[11px] text-[#CFE2D7]/75">
                      Связка собрана — удержи все 3 привычки 7/7 дней в скользящем окне.
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Catalog of Ready-Made Habit Cards by Goal Branch */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-xl font-bold text-[#E6B566]">
              Каталог привычек по веткам целей
            </h3>
            <p className="text-xs text-[#CFE2D7]/75">
              {catalogBranchFilter === 'all'
                ? 'Выберите 1–4 привычки под главные цели — без перегруза и лишнего шума'
                : getGoalBranchWhyNow(catalogBranchFilter, state)}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setCatalogBranchFilter('all')}
              className={`min-h-[32px] px-2.5 rounded-md border text-[11px] font-semibold ${
                catalogBranchFilter === 'all'
                  ? 'bg-[#C88A3B]/20 border-[#E6B566] text-[#E6B566]'
                  : 'bg-[#0B2017] border-[#5C4018] text-[#CFE2D7]/75 hover:text-[#F4EFE6]'
              }`}
            >
              Все ({HABIT_CATALOG.length})
            </button>
            {HABIT_BRANCH_LIST.map((br) => (
              <button
                key={br}
                type="button"
                onClick={() => setCatalogBranchFilter(br)}
                className={`min-h-[32px] px-2.5 rounded-md border text-[11px] font-semibold ${
                  catalogBranchFilter === br
                    ? 'bg-[#C88A3B]/20 border-[#E6B566] text-[#E6B566]'
                    : 'bg-[#0B2017] border-[#5C4018] text-[#CFE2D7]/75 hover:text-[#F4EFE6]'
                }`}
              >
                {HABIT_BRANCH_META[br].shortLabel}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {filteredCatalog.map((tpl) => {
            const existing = habitById.get(tpl.id);
            const isActive = existing?.status === 'active';
            const branchMeta = HABIT_BRANCH_META[tpl.branch];

            return (
              <div
                key={tpl.id}
                className={`rounded-lg border p-3 flex flex-col justify-between gap-2 ${
                  isActive
                    ? 'bg-emerald-950/20 border-emerald-500/40'
                    : 'bg-[#0B2017]/80 border-[#5C4018]'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${branchMeta.badgeClass}`}
                    >
                      {branchMeta.shortLabel}
                    </span>
                    <span className="text-[10px] font-mono text-[#CFE2D7]/75">
                      {tpl.targetStats.map((s) => STAT_META[s].short).join(' · ')}
                    </span>
                  </div>
                  <div className="text-xs sm:text-sm font-bold text-[#F4EFE6]">{tpl.title}</div>
                  <p className="text-[11px] text-[#CFE2D7]/75 leading-snug">{tpl.description}</p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[10px] text-[#CFE2D7]/60">
                    {existing
                      ? existing.status === 'active'
                        ? `В цикле: ${computeHabitCycleMetrics(existing, todayKey).totalCycleDays}/21`
                        : existing.status === 'maintenance'
                          ? 'В поддержке'
                          : 'В архиве'
                      : 'Готово к запуску (21д)'}
                  </span>
                  <button
                    type="button"
                    disabled={isActive}
                    onClick={() => onActivateCatalogHabit(tpl)}
                    className={`min-h-[32px] px-3 rounded-md text-[11px] font-semibold whitespace-nowrap ${
                      isActive
                        ? 'bg-emerald-950/50 border border-emerald-500/40 text-emerald-300 cursor-default'
                        : 'btn-3d-navy text-[#E6B566]'
                    }`}
                  >
                    {isActive ? '✓ В цикле' : existing ? 'Вернуть в цикл' : '+ В цикл 21д'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Maintenance & Archive Section */}
      {maintenanceOrArchived.length > 0 && (
        <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3">
          <h3 className="font-display text-lg font-bold text-[#F4EFE6]/90 flex items-center gap-2">
            <Archive className="w-4 h-4 text-[#CFE2D7]/75" />
            <span>Поддержка и архив ({maintenanceOrArchived.length})</span>
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {maintenanceOrArchived.map((habit) => {
              const m = habitMetricsMap.get(habit.id) ?? computeHabitCycleMetrics(habit, todayKey);
              return (
                <div
                  key={habit.id}
                  className="rounded-lg bg-[#0B2017]/75 border border-[#5C4018] px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[#F4EFE6]/90 truncate">{habit.title}</div>
                    <div className="text-[10px] font-mono text-[#CFE2D7]/75">
                      {habit.status === 'maintenance' ? 'Поддержка' : 'Архив'} · Цикл #{habit.cycleNumber} ({m.totalCycleDays}/21) · Рекорд {m.bestStreak}д
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onSetHabitStatus(habit.id, 'active')}
                      className="btn-3d-navy min-h-[30px] px-2.5 rounded text-[11px] text-[#E6B566]"
                    >
                      Активировать
                    </button>
                    {m.cycleCompleted && (
                      <button
                        type="button"
                        onClick={() => onStartNextHabitCycle(habit.id)}
                        className="btn-3d-gold min-h-[30px] px-2.5 rounded text-[11px]"
                      >
                        Новый цикл
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
