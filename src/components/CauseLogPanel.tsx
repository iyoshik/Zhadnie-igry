import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, GitCommitHorizontal, ShieldAlert, Sparkles } from 'lucide-react';
import type { PlayerState, TabId } from '../types/rpg';
import { buildCauseLog, evaluateActiveStatusEffects } from '../utils/statusEffects';

interface CauseLogPanelProps {
  state: PlayerState;
  onNavigateTab?: (tab: TabId) => void;
}

export const CauseLogPanel: React.FC<CauseLogPanelProps> = ({ state, onNavigateTab }) => {
  const [filter, setFilter] = useState<'all' | 'xp' | 'reversals' | 'telegram'>('all');
  const [limit, setLimit] = useState(30);

  const statusEffects = useMemo(() => evaluateActiveStatusEffects(state), [state]);
  const causeEntries = useMemo(() => buildCauseLog(state, 300), [state]);

  const filtered = useMemo(() => {
    return causeEntries.filter((entry) => {
      if (filter === 'xp') return entry.xpDelta !== 0 || entry.statChanges.length > 0;
      if (filter === 'reversals') return entry.isReversal;
      if (filter === 'telegram') return entry.sourceTag === 'Telegram / Полевой мост';
      return true;
    });
  }, [causeEntries, filter]);

  return (
    <div className="space-y-4">
      {/* Active Buffs & Debuffs Breakdown */}
      <div className="deco-panel rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#C88A3B] shrink-0" />
              <span>Активные баффы и дебаффы (движок)</span>
            </h3>
            <p className="text-xs text-[#CFE2D7]/80">
              Единый расчёт: причина → влияние на XP/статы/сеты → условие снятия
            </p>
          </div>
          <span className="font-mono text-xs text-[#CFE2D7] tabular-nums">
            Баффы: <strong className="text-emerald-300">{statusEffects.buffs.length}</strong> · Дебаффы:{' '}
            <strong className="text-rose-300">{statusEffects.debuffs.length}</strong>
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {statusEffects.effects.map((eff) => (
            <div
              key={eff.id}
              className={`rounded-lg border p-3 space-y-1.5 text-xs ${
                eff.kind === 'debuff'
                  ? eff.severity === 'high'
                    ? 'bg-rose-950/35 border-rose-500/45 text-rose-100'
                    : 'bg-amber-950/35 border-amber-500/45 text-amber-100'
                  : 'bg-[#0B2017]/90 border-[#C88A3B]/45 text-[#F4EFE6]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold flex items-center gap-1.5">
                  {eff.kind === 'debuff' ? (
                    <ShieldAlert className="w-3.5 h-3.5 text-rose-300 shrink-0" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-[#E6B566] shrink-0" />
                  )}
                  <span>{eff.title}</span>
                </span>
                {eff.multiplierText && (
                  <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-black/35 border border-white/15 shrink-0">
                    {eff.multiplierText}
                  </span>
                )}
              </div>
              <div className="text-[11px] opacity-90">
                <strong>Причина:</strong> {eff.cause}
              </div>
              <div className="text-[11px] opacity-90">
                <strong>Влияние:</strong> {eff.impact}
              </div>
              <div className="text-[11px] opacity-95 flex flex-wrap items-center justify-between gap-2 pt-0.5 border-t border-white/10">
                <span>
                  <strong>Снятие / удержание:</strong> {eff.removalCondition}
                </span>
                {onNavigateTab && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab(eff.targetTab)}
                    className="text-[10.5px] font-semibold text-[#E6B566] hover:underline whitespace-nowrap shrink-0"
                  >
                    Открыть →
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* CauseLog: What Happened -> Effects -> Why */}
      <div className="deco-panel rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
              <GitCommitHorizontal className="w-4 h-4 text-[#C88A3B] shrink-0" />
              <span>Журнал причин (CauseLog)</span>
            </h3>
            <p className="text-xs text-[#CFE2D7]/80">
              Цепочка: что произошло → какие эффекты/статы/ресурсы/XP изменились → почему
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'all', label: 'Все' },
                { id: 'xp', label: 'XP / Статы' },
                { id: 'telegram', label: 'Telegram' },
                { id: 'reversals', label: 'Откаты' },
              ] as const
            ).map((btn) => {
              const active = filter === btn.id;
              return (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => setFilter(btn.id)}
                  className={`relative min-h-[30px] px-2.5 rounded-md text-[11px] font-semibold border transition-colors ${
                    active
                      ? 'border-[#E6B566] text-[#081711] font-bold'
                      : 'bg-[#143528] text-[#CFE2D7] border-[#5C4018] hover:border-[#C88A3B]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="causelog-filter-pill"
                      className="absolute inset-0 rounded-[5px] bg-[#C88A3B]"
                      transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{btn.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-lg bg-[#081711]/80 border border-[#5C4018]/60 p-3 text-xs text-[#CFE2D7]/75">
            По выбранному фильтру пока нет записей в журнале причин.
          </div>
        ) : (
          <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
            {filtered.slice(0, limit).map((entry) => (
              <div
                key={entry.id}
                className={`rounded-lg border p-3 space-y-1.5 text-xs ${
                  entry.isReversal
                    ? 'bg-amber-950/30 border-amber-500/40'
                    : 'bg-[#081711]/85 border-[#5C4018]/75'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#F4EFE6]">{entry.whatHappened}</span>
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                    {entry.proofTierBadge && (
                      <span className="px-1.5 py-0.5 rounded bg-[#143528] border border-[#C88A3B]/45 text-[#E6B566]">
                        {entry.proofTierBadge}
                      </span>
                    )}
                    {entry.sourceTag && (
                      <span className="px-1.5 py-0.5 rounded bg-[#143528] border border-[#C88A3B]/55 text-[#E6B566]">
                        {entry.sourceTag}
                      </span>
                    )}
                    <span className="text-[#CFE2D7]/70">{entry.timestamp}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-emerald-300 font-mono">
                  <ArrowRight className="w-3 h-3 text-[#C88A3B] shrink-0" />
                  <span>{entry.effectsSummary}</span>
                </div>

                <div className="text-[11px] text-[#CFE2D7]/85 leading-relaxed">
                  <strong className="text-[#E6B566]">Почему:</strong> {entry.whyFormula}
                </div>

                {entry.proofText && (
                  <div className="text-[10.5px] text-[#CFE2D7]/70 italic truncate">
                    Улика: «{entry.proofText}»
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {filtered.length > limit && (
          <button
            type="button"
            onClick={() => setLimit((n) => n + 40)}
            className="btn-3d-navy w-full min-h-[36px] rounded-lg text-xs text-[#E6B566]"
          >
            Показать ещё ({filtered.length - limit} осталось)
          </button>
        )}
      </div>
    </div>
  );
};
