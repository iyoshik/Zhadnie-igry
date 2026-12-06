import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Eye, GitBranch, ShieldCheck, Table2, TrendingUp } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ActionCategory, EventLogEntry, PlayerState, StatKey } from '../../types/rpg';
import {
  computeEffectiveStats,
  CROSS_INFLUENCE,
  evaluateSystemCascade,
  getLevelInfo,
  getStatRankLabel,
  STAT_KEYS,
  STAT_META,
} from '../../utils/engine';
import { SkillTreeGraph } from '../SkillTreeGraph';

interface StatsTreeTabProps {
  state: PlayerState;
  onToggleGoalPreview: () => void;
}

interface StatHistoryPoint {
  isoDate: string;
  label: string;
  value: number;
  dailyDelta: number;
  dailyXp: number;
  eventsCount: number;
}

function extractEventDayKey(ev: EventLogEntry, fallbackYear: number): string | null {
  if (ev.isoDate && /^\d{4}-\d{2}-\d{2}$/.test(ev.isoDate)) {
    return ev.isoDate;
  }
  const match = ev.timestamp.match(/(\d{2})\.(\d{2})(?:\.(\d{4}))?/);
  if (!match) return null;
  const dd = match[1];
  const mm = match[2];
  const yyyy = match[3] ? Number(match[3]) : fallbackYear;
  return `${yyyy}-${mm}-${dd}`;
}

function extractStatDeltaFromEvent(ev: EventLogEntry, stat: StatKey): number {
  if (ev.statDeltas && typeof ev.statDeltas[stat] === 'number') {
    return ev.statDeltas[stat] as number;
  }
  const shortCode = STAT_META[stat].short;
  const re = new RegExp(`${shortCode}\\s*\\+([0-9]+(?:\\.[0-9]+)?)`, 'i');
  const m = ev.detail.match(re);
  if (m) {
    const parsed = Number(m[1]);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function buildLast30DaysStatSeries(
  eventLog: EventLogEntry[],
  selectedStat: StatKey,
  confirmedEffectiveValue: number,
  totalXp: number
): {
  series: StatHistoryPoint[];
  total30dDelta: number;
  total30dXp: number;
  matchingEventsCount: number;
} {
  const now = new Date();
  const currentYear = now.getFullYear();

  const days: { iso: string; label: string }[] = [];
  for (let offset = 29; offset >= 0; offset--) {
    const d = new Date(now);
    d.setDate(now.getDate() - offset);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    days.push({ iso: `${yyyy}-${mm}-${dd}`, label: `${dd}.${mm}` });
  }

  const dayDeltaMap = new Map<string, number>();
  const dayXpMap = new Map<string, number>();
  const dayCountMap = new Map<string, number>();
  const validDaySet = new Set(days.map((d) => d.iso));

  let matchingEventsCount = 0;

  for (const ev of eventLog) {
    const dayKey = extractEventDayKey(ev, currentYear);
    if (!dayKey || !validDaySet.has(dayKey)) continue;

    const delta = extractStatDeltaFromEvent(ev, selectedStat);
    const xp = typeof ev.xpDelta === 'number' ? ev.xpDelta : 0;

    if (delta !== 0) {
      dayDeltaMap.set(dayKey, Number(((dayDeltaMap.get(dayKey) ?? 0) + delta).toFixed(2)));
      dayXpMap.set(dayKey, (dayXpMap.get(dayKey) ?? 0) + xp);
      if (delta > 0) {
        dayCountMap.set(dayKey, (dayCountMap.get(dayKey) ?? 0) + 1);
        matchingEventsCount += 1;
      }
    } else if (xp !== 0 && (ev.type === 'quest' || ev.type === 'recovery' || ev.type === 'adjustment')) {
      dayXpMap.set(dayKey, (dayXpMap.get(dayKey) ?? 0) + xp);
    }
  }

  const valuesEndOfDay: number[] = new Array(days.length).fill(confirmedEffectiveValue);
  let cursor = confirmedEffectiveValue;

  for (let i = days.length - 1; i >= 0; i--) {
    valuesEndOfDay[i] = Number(Math.max(1, Math.min(100, cursor)).toFixed(2));
    const deltaOnDay = dayDeltaMap.get(days[i].iso) ?? 0;
    cursor -= deltaOnDay;
  }

  const series: StatHistoryPoint[] = days.map((d, idx) => ({
    isoDate: d.iso,
    label: d.label,
    value: valuesEndOfDay[idx],
    dailyDelta: dayDeltaMap.get(d.iso) ?? 0,
    dailyXp: dayXpMap.get(d.iso) ?? 0,
    eventsCount: dayCountMap.get(d.iso) ?? 0,
  }));

  const total30dDelta = Number((series[series.length - 1].value - series[0].value).toFixed(2));
  const logged30dXp = series.reduce((sum, pt) => sum + pt.dailyXp, 0);
  const total30dXp = logged30dXp > 0 ? logged30dXp : Math.max(0, totalXp - 120);

  return {
    series,
    total30dDelta,
    total30dXp,
    matchingEventsCount,
  };
}

export const StatsTreeTab: React.FC<StatsTreeTabProps> = ({ state, onToggleGoalPreview }) => {
  const [viewMode, setViewMode] = useState<'tree' | 'matrix'>('tree');
  const [selectedStat, setSelectedStat] = useState<StatKey>('strength');

  const effective = computeEffectiveStats(state);
  const systemCascade = useMemo(() => evaluateSystemCascade(state), [state]);
  const levelInfo = useMemo(() => getLevelInfo(state.totalXp, state), [state]);
  const selectedMeta = STAT_META[selectedStat];
  const selectedConfirmed = effective.confirmedTotal[selectedStat];
  const selectedPreview = effective.previewTotal[selectedStat];
  const selectedHasPreviewDiff = state.goalPreviewStr75 && selectedPreview > selectedConfirmed;
  const selectedBase = effective.base[selectedStat];
  const selectedGear = effective.gearBonus[selectedStat];
  const selectedBook = effective.bookBonus[selectedStat];

  const branchLiveEffects = useMemo(() => {
    const bodyEff = systemCascade.getCategoryEffect('strength_workout', 1.5);
    const mindEff = systemCascade.getCategoryEffect('english', 1.5);
    const influenceEff = systemCascade.getCategoryEffect('sales_finance', 1.5);
    return {
      body: bodyEff,
      mind: mindEff,
      influence: influenceEff,
    };
  }, [systemCascade]);

  const branchStrokeColor =
    selectedMeta.branch === 'body'
      ? '#34D399'
      : selectedMeta.branch === 'mind'
        ? '#1E88E5'
        : '#E6B566';

  const feedingActions = (Object.entries(CROSS_INFLUENCE) as [ActionCategory, (typeof CROSS_INFLUENCE)[ActionCategory]][])
    .filter(([, cfg]) => (cfg.weights[selectedStat] ?? 0) > 0)
    .map(([cat, cfg]) => {
      const catEffect = systemCascade.getCategoryEffect(cat, 1.5);
      return {
        category: cat,
        label: cfg.label,
        pct: Math.round((cfg.weights[selectedStat] ?? 0) * 100),
        cascadeMult: catEffect.multiplier,
        highStrainRestricted: catEffect.highStrainRestricted,
        reason: catEffect.reason,
      };
    });

  // 30-day chart ALWAYS uses confirmed factual values, never distorted by goal preview
  const history30d = useMemo(
    () => buildLast30DaysStatSeries(state.eventLog, selectedStat, selectedConfirmed, state.totalXp),
    [state.eventLog, selectedStat, selectedConfirmed, state.totalXp]
  );

  const yDomain = useMemo(() => {
    const vals = history30d.series.map((p) => p.value);
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const low = Math.max(0, Math.floor((minV - 1.5) * 2) / 2);
    const high = Math.min(100, Math.ceil((maxV + 2.0) * 2) / 2);
    return [low, Math.max(low + 3, high)] as [number, number];
  }, [history30d]);

  return (
    <div className="space-y-4">
      {/* Compact Top Switcher so Interactive 2D Skill Tree Appears Immediately Above the Fold on 375px */}
      <div className="deco-panel rounded-xl p-3 sm:p-4 space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-baseline justify-between sm:block gap-2">
            <h2 className="font-display text-xl sm:text-2xl font-bold text-[#E6B566] leading-tight">
              Дерево и Статы
            </h2>
            <p className="text-xs text-[#CFE2D7]/80 tabular-nums">
              Индекс:{' '}
              <span className="font-mono text-[#E6B566] font-bold">
                {effective.confirmedAverageRating}/100
              </span>
              {' · '}Ур.{levelInfo.level}
              {state.goalPreviewStr75 && (
                <>
                  {' · '}Превью:{' '}
                  <span className="font-mono text-emerald-300 font-semibold">
                    {effective.previewAverageRating}/100
                  </span>
                </>
              )}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#0B2017] border border-[#C88A3B]/50 shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('tree')}
              className={`relative min-h-[38px] px-3 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                viewMode === 'tree'
                  ? 'text-[#081711] font-bold'
                  : 'text-[#CFE2D7] hover:text-[#E6B566]'
              }`}
            >
              {viewMode === 'tree' && (
                <motion.span
                  layoutId="stats-tree-mode-pill"
                  className="absolute inset-0 rounded-md bg-[#C88A3B]"
                  transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
                  aria-hidden="true"
                />
              )}
              <GitBranch className="relative z-10 w-3.5 h-3.5" />
              <span className="relative z-10">Дерево Навыков</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('matrix')}
              className={`relative min-h-[38px] px-3 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                viewMode === 'matrix'
                  ? 'text-[#081711] font-bold'
                  : 'text-[#CFE2D7] hover:text-[#E6B566]'
              }`}
            >
              {viewMode === 'matrix' && (
                <motion.span
                  layoutId="stats-tree-mode-pill"
                  className="absolute inset-0 rounded-md bg-[#C88A3B]"
                  transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
                  aria-hidden="true"
                />
              )}
              <Table2 className="relative z-10 w-3.5 h-3.5" />
              <span className="relative z-10">Матрица Данных</span>
            </button>
          </div>
        </div>

        {/* Explicit Separation Banner when Goal Preview is ON */}
        {state.goalPreviewStr75 && (
          <div className="rounded-lg bg-emerald-950/45 border border-emerald-400/45 px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="flex items-start gap-2 text-emerald-100">
              <Eye className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
              <div>
                <strong>Активен предпросмотр цели (Сила 75).</strong> В дереве и таблице показаны{' '}
                <strong>фактические значения</strong>, предпросмотр выделен отдельно.
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleGoalPreview}
              className="btn-3d-navy min-h-[34px] px-3 rounded-md text-xs text-emerald-200 whitespace-nowrap shrink-0"
            >
              Выключить превью
            </button>
          </div>
        )}
      </div>

      {viewMode === 'tree' ? (
        <div className="space-y-4">
          {/* Interactive 2D Stitch RPG Skill Tree (@xyflow/react) */}
          <SkillTreeGraph state={state} onSelectStatKey={(sk) => setSelectedStat(sk)} />

          {/* Live Engine Contour & Level Gate Binding for Tree & Branches */}
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs space-y-1.5 ${
              systemCascade.contourMode === 'relapse_lock'
                ? 'bg-rose-950/35 border-rose-500/45 text-rose-100'
                : systemCascade.contourMode === 'plan_b_blackout'
                  ? 'bg-amber-950/35 border-amber-500/45 text-amber-100'
                  : systemCascade.contourMode === 'sleep_deprived'
                    ? 'bg-[#143528] border-[#C88A3B]/55 text-[#F4EFE6]'
                    : 'bg-[#0E291E]/90 border-[#5C4018] text-[#CFE2D7]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                Живой контур: {systemCascade.contourLabel} · Ур. {levelInfo.level}
                {levelInfo.gateBlocked
                  ? ` (Ворота Ур.${levelInfo.level + 1} закрыты · +${levelInfo.overflowXp} XP)`
                  : ''}
              </span>
              <span className="font-mono tabular-nums text-[11px]">
                HP {systemCascade.effectiveHp} · Mana {systemCascade.effectiveMana} · Дух{' '}
                {systemCascade.effectiveSpirit} · Срыв ×{systemCascade.relapseMult.toFixed(2)}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
              <span className="rounded bg-black/30 px-2 py-0.5 border border-emerald-500/35 text-emerald-200">
                Ветка Тело: ×{branchLiveEffects.body.multiplier.toFixed(2)}
                {branchLiveEffects.body.highStrainRestricted ? ' (тяж. статы ×0.85)' : ''}
              </span>
              <span className="rounded bg-black/30 px-2 py-0.5 border border-[#C88A3B]/50 text-[#E6B566]">
                Ветка Разум: ×{branchLiveEffects.mind.multiplier.toFixed(2)}
                {branchLiveEffects.mind.highStrainRestricted ? ' (перегруз Mana)' : ''}
              </span>
              <span className="rounded bg-black/30 px-2 py-0.5 border border-[#C88A3B]/35 text-[#E6B566]">
                Ветка Влияние: ×{branchLiveEffects.influence.multiplier.toFixed(2)}
              </span>
              {levelInfo.nextLevelGate && (
                <span className="text-[#CFE2D7]">
                  Порог ворот Ур.{levelInfo.level + 1}: статы ≥{' '}
                  {Math.min(72, 34 + levelInfo.level * 4)} (сейчас {effective.confirmedAverageRating})
                </span>
              )}
            </div>
          </div>

          {/* Selected Stat Deep Breakdown */}
          <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <div className="text-xs text-[#CFE2D7]/75">
                  Ветка «{selectedMeta.branchLabel}» · Ранг (факт): {getStatRankLabel(selectedConfirmed)}
                </div>
                <h3 className="font-display text-2xl font-bold text-[#E6B566]">
                  {selectedMeta.label}:{' '}
                  <span className="font-mono tabular-nums">{selectedConfirmed.toFixed(1)}</span> / 100
                  {selectedHasPreviewDiff && (
                    <span className="text-base font-mono text-emerald-300 ml-2">
                      (Превью цели: {selectedPreview.toFixed(1)})
                    </span>
                  )}
                </h3>
              </div>
              <div className="text-xs font-mono text-[#CFE2D7] tabular-nums">
                Цель: {selectedMeta.targetGoal}/100
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center font-mono text-xs tabular-nums">
              <div className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-2.5">
                <div className="text-[11px] text-[#CFE2D7]/75 font-sans">База (Точка А+)</div>
                <div className="text-base font-bold text-[#F4EFE6]">{selectedBase.toFixed(1)}</div>
              </div>
              <div className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-2.5">
                <div className="text-[11px] text-[#CFE2D7]/75 font-sans">Экипировка</div>
                <div className="text-base font-bold text-emerald-300">
                  {selectedGear >= 0 ? `+${selectedGear}` : selectedGear}
                </div>
              </div>
              <div className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-2.5">
                <div className="text-[11px] text-[#CFE2D7]/75 font-sans">Книги / Статьи</div>
                <div className="text-base font-bold text-[#E6B566]">+{selectedBook}</div>
              </div>
            </div>

            <div className="rounded-lg bg-[#0B2017]/75 border border-[#C88A3B]/25 p-3 text-xs sm:text-sm text-[#F4EFE6]/90 leading-relaxed">
              <strong className="text-[#E6B566]">Фактическая расшифровка ({Math.round(selectedConfirmed)}):</strong>{' '}
              {selectedMeta.benchmarkText(selectedConfirmed)}
            </div>

            <div>
              <div className="text-xs text-[#CFE2D7]/75 mb-1.5">
                Какие действия качают «{selectedMeta.label}» (кросс-влияние):
              </div>
              <div className="flex flex-wrap gap-2 text-xs font-mono tabular-nums">
                {feedingActions.map((act) => (
                  <span
                    key={act.label}
                    title={act.reason}
                    className={`rounded bg-[#0B2017] border px-2.5 py-1 text-[#F4EFE6]/90 ${
                      act.highStrainRestricted
                        ? 'border-rose-500/50 text-rose-100'
                        : act.cascadeMult > 1
                          ? 'border-emerald-500/40'
                          : 'border-[#5C4018]'
                    }`}
                  >
                    {act.label} · <strong className="text-[#E6B566]">{act.pct}%</strong>{' '}
                    <span
                      className={
                        act.cascadeMult < 1
                          ? 'text-rose-300'
                          : act.cascadeMult > 1
                            ? 'text-emerald-300'
                            : 'text-[#CFE2D7]/75'
                      }
                    >
                      (×{act.cascadeMult.toFixed(2)})
                    </span>
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* Data Matrix View */
        <div className="space-y-5">
          <div className="deco-panel rounded-xl p-4 sm:p-5 overflow-x-auto">
            <h3 className="font-display text-xl font-bold text-[#E6B566] mb-3">
              Матрица 9 атрибутов (подтверждённый факт{state.goalPreviewStr75 ? ' vs превью цели' : ''})
            </h3>
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-[#C88A3B]/30 text-[11px] text-[#CFE2D7]/75">
                  <th className="py-2 pr-3 font-semibold">Атрибут</th>
                  <th className="py-2 px-2 font-semibold text-right">База</th>
                  <th className="py-2 px-2 font-semibold text-right">Вещи</th>
                  <th className="py-2 px-2 font-semibold text-right">Книги</th>
                  <th className="py-2 px-2 font-semibold text-right">Факт</th>
                  {state.goalPreviewStr75 && (
                    <th className="py-2 px-2 font-semibold text-right text-emerald-300">Превью</th>
                  )}
                  <th className="py-2 pl-3 font-semibold min-w-[110px]">До цели (факт)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#5C4018] font-mono tabular-nums">
                {STAT_KEYS.map((key) => {
                  const meta = STAT_META[key];
                  const confirmed = effective.confirmedTotal[key];
                  const preview = effective.previewTotal[key];
                  const pctGoal = Math.min(100, Math.round((confirmed / meta.targetGoal) * 100));
                  const isSel = selectedStat === key;
                  return (
                    <tr
                      key={key}
                      onClick={() => setSelectedStat(key)}
                      className={`cursor-pointer transition-colors ${
                        isSel ? 'bg-[#C88A3B]/12' : 'hover:bg-[#C88A3B]/5'
                      }`}
                    >
                      <td className="py-2.5 pr-3 font-sans">
                        <div className={`font-semibold ${isSel ? 'text-[#E6B566]' : 'text-[#F4EFE6]'}`}>
                          {meta.label}
                        </div>
                        <div className="text-[11px] text-[#CFE2D7]/75">
                          {meta.branchLabel} · {getStatRankLabel(confirmed)}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-right text-[#CFE2D7]">
                        {effective.base[key].toFixed(1)}
                      </td>
                      <td className="py-2.5 px-2 text-right text-emerald-300">
                        {effective.gearBonus[key] > 0 ? `+${effective.gearBonus[key]}` : effective.gearBonus[key]}
                      </td>
                      <td className="py-2.5 px-2 text-right text-[#E6B566]">
                        +{effective.bookBonus[key]}
                      </td>
                      <td className="py-2.5 px-2 text-right font-bold text-[#E6B566]">
                        {confirmed.toFixed(1)}
                      </td>
                      {state.goalPreviewStr75 && (
                        <td className="py-2.5 px-2 text-right font-semibold text-emerald-300">
                          {preview > confirmed ? `→ ${preview.toFixed(1)}` : '—'}
                        </td>
                      )}
                      <td className="py-2.5 pl-3">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-2 rounded-sm bg-[#0B2017] border border-[#5C4018] overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-[#5C4018] to-[#E6B566]"
                              style={{ width: `${pctGoal}%` }}
                            />
                          </div>
                          <span className="text-[11px] text-[#CFE2D7]/75 w-9 text-right">
                            /{meta.targetGoal}
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Cross-Influence Matrix Reference */}
          <div className="deco-panel rounded-xl p-4 sm:p-5">
            <h3 className="font-display text-xl font-bold text-[#E6B566] mb-1">
              Таблица кросс-влияния действий
            </h3>
            <p className="text-xs text-[#CFE2D7]/75 mb-3">
              Каждое подтверждённое действие распределяет опыт сразу на 3 характеристики
            </p>
            <div className="divide-y divide-[#5C4018] text-xs">
              {(Object.entries(CROSS_INFLUENCE) as [ActionCategory, (typeof CROSS_INFLUENCE)[ActionCategory]][]).map(
                ([cat, cfg]) => {
                  const eff = systemCascade.getCategoryEffect(cat, 1.5);
                  return (
                    <div key={cat} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#F4EFE6]">{cfg.label}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono border ${
                            eff.multiplier < 1
                              ? 'bg-rose-950/50 border-rose-500/40 text-rose-200'
                              : eff.multiplier > 1
                                ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                                : 'bg-[#0B2017] border-[#5C4018] text-[#CFE2D7]'
                          }`}
                          title={eff.reason}
                        >
                          каскад ×{eff.multiplier.toFixed(2)}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono tabular-nums text-[#CFE2D7]">
                        {(Object.entries(cfg.weights) as [StatKey, number][]).map(([st, w]) => (
                          <span key={st}>
                            {STAT_META[st].label}{' '}
                            <strong className="text-[#E6B566]">{Math.round(w * 100)}%</strong>
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                }
              )}
            </div>
          </div>
        </div>
      )}

      {/* 30-Day Recharts Stat Progression Line Chart (strictly Confirmed Factual Stats) */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div>
            <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-[#C88A3B]" />
              Динамика «{selectedMeta.label}» за 30 дней (только факт)
            </h3>
            <p className="text-xs text-[#CFE2D7]/75">
              Построено по подтверждённым событиям из Хроники и накопленному XP (режим предпросмотра не влияет на график)
            </p>
          </div>
          <div className="font-mono text-xs tabular-nums text-right">
            <span className="text-[#CFE2D7]/75">Прирост 30д: </span>
            <strong className={history30d.total30dDelta > 0 ? 'text-emerald-300' : 'text-[#E6B566]'}>
              +{history30d.total30dDelta.toFixed(2)}
            </strong>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Выбор атрибута для графика 30 дней">
          {STAT_KEYS.map((key) => {
            const isSel = selectedStat === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setSelectedStat(key)}
                className={`min-h-[34px] px-2.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                  isSel
                    ? 'bg-[#C88A3B] text-[#0B2017] border-[#E6B566] font-bold'
                    : 'bg-[#0B2017]/75 text-[#CFE2D7] border-[#5C4018] hover:border-[#C88A3B]/60'
                }`}
              >
                {STAT_META[key].label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-[#CFE2D7]">
          <span>
            Факт: <strong className="text-[#E6B566]">{selectedConfirmed.toFixed(1)}/100</strong>
          </span>
          <span className="text-[#CFE2D7]/50">·</span>
          <span>
            Событий по стату (30д): <strong className="text-white">{history30d.matchingEventsCount}</strong>
          </span>
          <span className="text-[#CFE2D7]/50">·</span>
          <span>
            Накоплено XP (лог/всего):{' '}
            <strong className="text-emerald-300">
              {history30d.total30dXp} / {state.totalXp} XP
            </strong>
          </span>
          <span className="text-[#CFE2D7]/50">·</span>
          <span>
            Цель: <strong className="text-[#E6B566]">{selectedMeta.targetGoal}/100</strong>
          </span>
        </div>

        <div className="w-full h-56 sm:h-64 rounded-lg bg-[#081711] border border-[#C88A3B]/25 p-2 sm:p-3">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={history30d.series} margin={{ top: 10, right: 16, left: -14, bottom: 2 }}>
              <CartesianGrid strokeDasharray="3 4" stroke="rgba(148,163,184,0.14)" vertical={false} />
              <XAxis
                dataKey="label"
                interval={4}
                stroke="#CFE2D7"
                tick={{ fill: '#CFE2D7', fontSize: 11, fontFamily: 'Manrope, sans-serif' }}
                tickLine={false}
                axisLine={{ stroke: 'rgba(212,175,55,0.25)' }}
              />
              <YAxis
                domain={yDomain}
                stroke="#CFE2D7"
                tick={{ fill: '#CFE2D7', fontSize: 11, fontFamily: 'Manrope, sans-serif' }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v: number) => v.toFixed(1)}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0B2017',
                  borderColor: 'rgba(212,175,55,0.55)',
                  borderRadius: '8px',
                  fontSize: '12px',
                  fontFamily: 'Manrope, sans-serif',
                  color: '#F4EFE6',
                }}
                formatter={(value: unknown) => {
                  const num = typeof value === 'number' ? value : Number(value);
                  return [`${num.toFixed(2)} / 100`, `${selectedMeta.label} (факт)`];
                }}
                labelFormatter={(label, payload) => {
                  const pt = payload?.[0]?.payload as StatHistoryPoint | undefined;
                  if (!pt) return String(label);
                  const deltaPart = pt.dailyDelta > 0 ? ` · +${pt.dailyDelta.toFixed(2)} за день` : '';
                  const xpPart = pt.dailyXp > 0 ? ` · +${pt.dailyXp} XP` : '';
                  return `${label}${deltaPart}${xpPart}`;
                }}
              />
              <ReferenceLine
                y={effective.base[selectedStat]}
                stroke="rgba(212,175,55,0.28)"
                strokeDasharray="3 4"
              />
              <Line
                type="monotone"
                dataKey="value"
                name={selectedMeta.label}
                stroke={branchStrokeColor}
                strokeWidth={2.5}
                dot={(props) => {
                  const { cx, cy, payload } = props as {
                    cx?: number;
                    cy?: number;
                    payload?: StatHistoryPoint;
                  };
                  if (typeof cx !== 'number' || typeof cy !== 'number') return null;
                  if (payload && payload.dailyDelta > 0) {
                    return (
                      <circle
                        key={`dot-${payload.isoDate}`}
                        cx={cx}
                        cy={cy}
                        r={4.5}
                        fill="#E6B566"
                        stroke="#0B2017"
                        strokeWidth={1.5}
                      />
                    );
                  }
                  return null;
                }}
                activeDot={{ r: 6, fill: '#E6B566', stroke: '#ffffff', strokeWidth: 1.5 }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#CFE2D7]/75">
          <span>Золотые точки отмечают дни с реальными подтверждёнными событиями по стату «{selectedMeta.label}»</span>
          <span className="font-mono tabular-nums">Окно: последние 30 дней</span>
        </div>
      </div>
    </div>
  );
};
