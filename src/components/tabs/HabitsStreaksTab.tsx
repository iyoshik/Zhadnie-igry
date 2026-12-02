import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Award,
  Check,
  CheckCircle2,
  Flame,
  Layers,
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
            <h2 className="font-display text-2xl font-bold text-[#f5d77f] flex items-center gap-2">
              <Flame className="w-6 h-6 text-[#d4af37] shrink-0" />
              <span>Привычки и стрики · Цикл 21 день (3×7)</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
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
          <div className="rounded-lg bg-[#060a14]/80 border border-slate-800 p-3">
            <div className="text-[11px] font-sans text-slate-400">В цикле сегодня</div>
            <div className="text-lg font-bold text-[#f5d77f]">
              {activeDoneToday}/{activeHabits.length}
            </div>
          </div>
          <div className="rounded-lg bg-[#060a14]/80 border border-emerald-500/35 p-3">
            <div className="text-[11px] font-sans text-slate-400">Держатся стрики (2+д)</div>
            <div className="text-lg font-bold text-emerald-300">{holdingStreaksCount}</div>
          </div>
          <div
            className={`rounded-lg bg-[#060a14]/80 border p-3 ${
              slippedCount > 0 ? 'border-amber-500/50' : 'border-slate-800'
            }`}
          >
            <div className="text-[11px] font-sans text-slate-400">Просели вчера</div>
            <div className={`text-lg font-bold ${slippedCount > 0 ? 'text-amber-300' : 'text-slate-300'}`}>
              {slippedCount}
            </div>
          </div>
          <div className="rounded-lg bg-[#060a14]/80 border border-sky-500/35 p-3">
            <div className="text-[11px] font-sans text-slate-400">В поддержке / архиве</div>
            <div className="text-lg font-bold text-sky-300">{maintenanceOrArchived.length}</div>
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
            className="rounded-xl bg-[#060a14]/90 border border-[#d4af37]/45 p-3.5 space-y-3"
          >
            <div className="text-xs font-bold text-[#f5d77f]">
              Создать свою привычку (цикл 21 день: 3×7)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder="Название (напр.: 20 мин кода без соцсетей)"
                className="min-h-[38px] rounded-lg bg-[#0f172a] border border-slate-700 px-3 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#d4af37]"
              />
              <select
                value={customBranch}
                onChange={(e) => setCustomBranch(e.target.value as HabitBranch)}
                className="min-h-[38px] rounded-lg bg-[#0f172a] border border-slate-700 px-2.5 text-xs text-slate-100 focus:outline-none focus:border-[#d4af37]"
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
              className="w-full min-h-[36px] rounded-lg bg-[#0f172a] border border-slate-700 px-3 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#d4af37]"
            />

            <div className="space-y-1.5">
              <div className="text-[11px] text-slate-300">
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
                          ? 'bg-[#d4af37]/20 border-[#f5d77f] text-[#f5d77f]'
                          : 'bg-[#0f172a] border-slate-700 text-slate-400 hover:text-slate-200'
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
                <span className="text-slate-400">Ресурс:</span>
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
                        : 'bg-[#0f172a] border-slate-700 text-slate-400'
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
          <h3 className="font-display text-xl font-bold text-[#f5d77f] flex items-center gap-2">
            <Target className="w-5 h-5 text-[#d4af37]" />
            <span>Активные привычки цикла ({activeHabits.length})</span>
          </h3>
          <span className="text-[11px] text-slate-400">
            7/7 дней подряд = бонус стрика (+40 XP и статы в Хронику)
          </span>
        </div>

        {activeHabits.length === 0 ? (
          <div className="rounded-lg bg-[#060a14]/75 border border-slate-800 p-4 text-xs text-slate-400">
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
                          : 'bg-[#060a14]/85 border-slate-800'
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
                        <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-[10px] font-mono text-slate-300 tabular-nums">
                          Цикл #{habit.cycleNumber} · {m.totalCycleDays}/21
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-bold tabular-nums ${
                            m.currentWeekFilled >= 7
                              ? 'bg-emerald-950/70 border-emerald-400/60 text-emerald-200'
                              : 'bg-[#d4af37]/15 border-[#d4af37]/45 text-[#f5d77f]'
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

                      <h4 className="text-sm sm:text-base font-bold text-slate-100 leading-snug">
                        {habit.title}
                      </h4>
                      <p className="text-xs text-slate-400 leading-relaxed">{habit.description}</p>
                      <div className="text-[11px] text-sky-200/90 bg-sky-950/25 border border-sky-500/25 rounded-md px-2.5 py-1.5 leading-snug">
                        <span className="font-semibold text-sky-300">Почему сейчас: </span>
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
                          className="min-h-[28px] px-2 rounded border border-slate-700 bg-[#080f20] text-[10px] text-slate-300 hover:text-sky-200 flex items-center gap-1"
                          title="Перевести в поддержку (сохранит историю)"
                        >
                          <PauseCircle className="w-3 h-3" />
                          <span>Поддержка</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onSetHabitStatus(habit.id, 'archived')}
                          className="min-h-[28px] px-2 rounded border border-slate-700 bg-[#080f20] text-[10px] text-slate-400 hover:text-rose-300 flex items-center gap-1"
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
                                ? 'bg-[#0c1428]/90 border-[#d4af37]/35'
                                : 'bg-[#04070f]/80 border-slate-800/80'
                          }`}
                        >
                          <div className="flex items-center justify-between text-[10px] font-mono">
                            <span className="text-slate-300 font-semibold">
                              Неделя {weekNum} (д. {wIdx * 7 + 1}–{wIdx * 7 + 7})
                            </span>
                            <span
                              className={
                                filledInWeek === 7
                                  ? 'text-emerald-300 font-bold'
                                  : 'text-slate-400'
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
                                    ? 'bg-gradient-to-br from-emerald-500/85 to-teal-400/80 border-emerald-300 text-[#060a14]'
                                    : cell.isNextSlot
                                      ? 'bg-[#d4af37]/15 border-[#f5d77f]/80 text-[#f5d77f]'
                                      : 'bg-[#080f20] border-slate-800 text-slate-500'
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
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400 pt-1 border-t border-slate-800/70">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                      <span className="text-slate-300 font-sans">Качает:</span>
                      {habit.targetStats.map((sk) => (
                        <span key={sk} className="text-sky-300">
                          {STAT_META[sk].short}
                        </span>
                      ))}
                      {habit.resourceBonus?.hp ? (
                        <span className="text-emerald-300">+{habit.resourceBonus.hp} HP</span>
                      ) : null}
                      {habit.resourceBonus?.mana ? (
                        <span className="text-sky-300">+{habit.resourceBonus.mana} Mana</span>
                      ) : null}
                      {habit.resourceBonus?.spirit ? (
                        <span className="text-[#f5d77f]">+{habit.resourceBonus.spirit} Дух</span>
                      ) : null}
                    </div>
                    <span>
                      Рекорд стрика: <strong className="text-slate-200">{m.bestStreak}д</strong> · Всего отметок:{' '}
                      <strong className="text-slate-200">{habit.totalCompletedAllTime}</strong>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Synergy Combos (Set Bonuses) */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3.5 border-[#d4af37]/40">
        <div>
          <h3 className="font-display text-xl font-bold text-[#f5d77f] flex items-center gap-2">
            <Layers className="w-5 h-5 text-[#d4af37]" />
            <span>Синергия комбинаций (сет-бонусы 7/7)</span>
          </h3>
          <p className="text-xs text-slate-400">
            Совместимые привычки усиливают друг друга: закройте неделю 7/7 по всем привычкам связки и заберите прозрачный сет-бонус в Хронику
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {combos.map((item) => {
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
                  item.readyToClaimWeekKey
                    ? 'bg-[#d4af37]/12 border-[#f5d77f]'
                    : item.allActive
                      ? 'bg-[#060a14]/90 border-emerald-500/40'
                      : 'bg-[#060a14]/80 border-slate-800'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-[#f5d77f]">{item.combo.name}</div>
                    <p className="text-[11px] text-slate-400 leading-snug mt-0.5">
                      {item.combo.subtitle}
                    </p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold shrink-0 ${
                      item.allActive
                        ? 'bg-emerald-950/65 border-emerald-400/50 text-emerald-200'
                        : 'bg-slate-900 border-slate-700 text-slate-300'
                    }`}
                  >
                    {item.activeCount}/{item.requiredCount}
                  </span>
                </div>

                <ul className="space-y-1 text-[11px]">
                  {item.habitsStatus.map((hs) => (
                    <li
                      key={hs.habitId}
                      className="flex items-center justify-between gap-1.5 rounded bg-[#0f172a]/75 border border-slate-800/80 px-2 py-1"
                    >
                      <span
                        className={`truncate ${
                          hs.isActive ? 'text-slate-100' : 'text-slate-500'
                        }`}
                      >
                        {hs.isActive ? '● ' : '○ '}
                        {hs.title}
                      </span>
                      <span
                        className={`font-mono text-[10px] shrink-0 ${
                          hs.ready7of7
                            ? 'text-emerald-300 font-bold'
                            : hs.isActive
                              ? 'text-[#f5d77f]'
                              : 'text-slate-500'
                        }`}
                      >
                        {hs.isActive ? `${hs.weekFilled}/7` : 'выкл'}
                      </span>
                    </li>
                  ))}
                </ul>

                <div className="rounded bg-[#04070f] border border-slate-800 px-2.5 py-1.5 text-[10.5px] font-mono text-emerald-200 leading-snug">
                  Бонус 7/7: {item.combo.bonusSummary}
                </div>

                <div className="mt-auto pt-1">
                  {item.readyToClaimWeekKey ? (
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
                      <span>Забрать сет-бонус (+{item.combo.bonusXp} XP)</span>
                    </button>
                  ) : item.alreadyClaimedCurrentWeek ? (
                    <div className="text-[11px] text-emerald-300 font-semibold flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Сет-бонус недели уже засчитан</span>
                    </div>
                  ) : missingTemplates.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        for (const tpl of missingTemplates) {
                          onActivateCatalogHabit(tpl);
                        }
                      }}
                      className="btn-3d-navy w-full min-h-[34px] rounded-lg text-[11px] text-[#f5d77f] flex items-center justify-center gap-1.5"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Активировать связку (+{missingTemplates.length})</span>
                    </button>
                  ) : (
                    <div className="text-[11px] text-slate-400">
                      Связка собрана — доведи все 3 привычки до 7/7.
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
            <h3 className="font-display text-xl font-bold text-[#f5d77f]">
              Каталог привычек по веткам целей
            </h3>
            <p className="text-xs text-slate-400">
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
                  ? 'bg-[#d4af37]/20 border-[#f5d77f] text-[#f5d77f]'
                  : 'bg-[#060a14] border-slate-800 text-slate-400 hover:text-slate-200'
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
                    ? 'bg-[#d4af37]/20 border-[#f5d77f] text-[#f5d77f]'
                    : 'bg-[#060a14] border-slate-800 text-slate-400 hover:text-slate-200'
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
                    : 'bg-[#060a14]/80 border-slate-800'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${branchMeta.badgeClass}`}
                    >
                      {branchMeta.shortLabel}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      {tpl.targetStats.map((s) => STAT_META[s].short).join(' · ')}
                    </span>
                  </div>
                  <div className="text-xs sm:text-sm font-bold text-slate-100">{tpl.title}</div>
                  <p className="text-[11px] text-slate-400 leading-snug">{tpl.description}</p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[10px] text-slate-500">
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
                        : 'btn-3d-navy text-[#f5d77f]'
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
          <h3 className="font-display text-lg font-bold text-slate-200 flex items-center gap-2">
            <Archive className="w-4 h-4 text-slate-400" />
            <span>Поддержка и архив ({maintenanceOrArchived.length})</span>
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {maintenanceOrArchived.map((habit) => {
              const m = habitMetricsMap.get(habit.id) ?? computeHabitCycleMetrics(habit, todayKey);
              return (
                <div
                  key={habit.id}
                  className="rounded-lg bg-[#060a14]/75 border border-slate-800 px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-200 truncate">{habit.title}</div>
                    <div className="text-[10px] font-mono text-slate-400">
                      {habit.status === 'maintenance' ? 'Поддержка' : 'Архив'} · Цикл #{habit.cycleNumber} ({m.totalCycleDays}/21) · Рекорд {m.bestStreak}д
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onSetHabitStatus(habit.id, 'active')}
                      className="btn-3d-navy min-h-[30px] px-2.5 rounded text-[11px] text-[#f5d77f]"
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
