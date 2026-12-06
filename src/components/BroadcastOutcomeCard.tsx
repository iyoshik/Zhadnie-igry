import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  Clapperboard,
  ExternalLink,
  ShieldCheck,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import type { ActionOutcomeCard, PlayerState, StatKey } from '../types/rpg';
import { getLevelInfo, STAT_META } from '../utils/engine';
import { extractArtifactUrlFromText, formatArtifactLabel } from '../utils/adaptiveSteps';

interface BroadcastOutcomeCardProps {
  card: ActionOutcomeCard;
  state: PlayerState;
  onDismiss: () => void;
}

export const BroadcastOutcomeCard: React.FC<BroadcastOutcomeCardProps> = ({
  card,
  state,
  onDismiss,
}) => {
  const [vertical916, setVertical916] = useState(false);

  const levelInfo = getLevelInfo(state.totalXp, state);
  const remainingDebt = state.finance.debts.reduce((s, d) => s + d.remaining, 0);

  // Global Point A → Current Before/After montage metrics
  const defaultBeforeAfter: { label: string; before: string; after: string }[] = [
    {
      label: 'Подтягивания',
      before: '0',
      after: `${state.benchmarks.pullups} / ${state.benchmarks.pullupsGoal}`,
    },
    {
      label: 'Вес тела',
      before: '75.3 кг',
      after: `${state.owner.weightKg.toFixed(1)} кг`,
    },
    {
      label: 'Босс долгов',
      before: '1 050 грн',
      after: `${remainingDebt} грн`,
    },
    {
      label: 'Уровень / XP',
      before: 'Ур. 1',
      after: `Ур. ${levelInfo.level} (${state.totalXp} XP)`,
    },
    {
      label: 'Чистых дней',
      before: '0',
      after: `${state.relapseControl.cleanDaysStreak}`,
    },
    {
      label: 'Доход AI/мес',
      before: '$0',
      after: `$${state.finance.monthlyIncomeUsd}`,
    },
  ];

  const comparisons = card.beforeAfter && card.beforeAfter.length > 0 ? card.beforeAfter : defaultBeforeAfter;

  const statEntries = card.statDeltas
    ? (Object.entries(card.statDeltas) as [StatKey, number][]).filter(
        ([, v]) => typeof v === 'number' && v !== 0
      )
    : [];

  const resourceParts: { label: string; positive: boolean }[] = [];
  if (card.resourceDeltas) {
    if (typeof card.resourceDeltas.hp === 'number' && card.resourceDeltas.hp !== 0) {
      resourceParts.push({
        label: `HP ${card.resourceDeltas.hp > 0 ? '+' : ''}${card.resourceDeltas.hp}`,
        positive: card.resourceDeltas.hp > 0,
      });
    }
    if (typeof card.resourceDeltas.mana === 'number' && card.resourceDeltas.mana !== 0) {
      resourceParts.push({
        label: `Mana ${card.resourceDeltas.mana > 0 ? '+' : ''}${card.resourceDeltas.mana}`,
        positive: card.resourceDeltas.mana > 0,
      });
    }
    if (typeof card.resourceDeltas.spirit === 'number' && card.resourceDeltas.spirit !== 0) {
      resourceParts.push({
        label: `Дух ${card.resourceDeltas.spirit > 0 ? '+' : ''}${card.resourceDeltas.spirit}`,
        positive: card.resourceDeltas.spirit > 0,
      });
    }
  }

  const isRelapse = card.kind === 'relapse';
  const isNegativeQuick =
    card.kind === 'quick_action' &&
    card.xpDelta <= 0 &&
    (statEntries.some(([, v]) => v < 0) || resourceParts.some((r) => !r.positive));
  const isRecovery = card.kind === 'recovery';

  const borderTone =
    isRelapse || isNegativeQuick
      ? 'border-rose-500/75 bg-rose-950/35'
      : isRecovery
        ? 'border-emerald-400/70 bg-emerald-950/30'
        : 'border-[#C88A3B] bg-[#0E291E]';

  return (
    <motion.section
      key={card.id}
      initial={{ opacity: 0, y: 12, scale: 0.975 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.24, ease: [0.2, 0, 0, 1] }}
      aria-label="Карточка результата для кадра"
      className={`rounded-xl border-2 p-4 sm:p-5 transition-all ${borderTone} ${
        vertical916 ? 'max-w-[380px] mx-auto' : 'w-full'
      }`}
    >
      {/* Card Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#5C4018]">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider">
          {isRelapse ? (
            <AlertTriangle className="w-4 h-4 text-rose-400" />
          ) : isRecovery ? (
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
          ) : (
            <Clapperboard className="w-4 h-4 text-[#E6B566]" />
          )}
          <span className={isRelapse ? 'text-rose-300' : isRecovery ? 'text-emerald-300' : 'text-[#E6B566]'}>
            Для кадра · Итог · {card.timestamp}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setVertical916((v) => !v)}
            className={`min-h-[32px] px-2.5 rounded-md border text-[11px] font-medium flex items-center gap-1 ${
              vertical916
                ? 'bg-[#C88A3B] text-[#081711] border-[#E6B566] font-bold'
                : 'bg-[#0B2017] text-[#CFE2D7] border-[#5C4018] hover:border-[#C88A3B]'
            }`}
            title="Переключить компактный формат 9:16 для Shorts"
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>{vertical916 ? '9:16 Shorts' : 'Формат 9:16'}</span>
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="min-w-[32px] min-h-[32px] rounded-md bg-[#0B2017] border border-[#5C4018] text-[#CFE2D7] hover:text-[#F4EFE6] hover:border-[#C88A3B] flex items-center justify-center"
            aria-label="Скрыть карточку результата"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main High-Contrast Result Metrics */}
      <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1.5 min-w-0">
          <h3 className="font-display text-2xl sm:text-3xl font-bold text-[#F4EFE6] leading-tight">
            {card.title}
          </h3>
          <div className="text-xs sm:text-sm font-mono text-[#CFE2D7]">{card.factSummary}</div>
          <div className="rounded-lg bg-[#0B2017] border border-[#5C4018] px-3 py-2 text-xs sm:text-sm text-[#F4EFE6] leading-relaxed space-y-1">
            <div>
              <span className="text-[#E6B566] font-semibold">Факт: </span>
              {card.proofText}
            </div>
            {card.proofTierLabel && (
              <div className="text-[11px] font-mono text-[#E6B566]">
                Уровень доказательства: {card.proofTierLabel}
              </div>
            )}
          </div>
          {(() => {
            const link = card.artifactUrl ?? extractArtifactUrlFromText(card.proofText);
            if (!link) return null;
            return (
              <div>
                <a
                  href={link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#143528] border border-[#C88A3B]/60 text-xs text-[#E6B566] hover:border-[#E6B566] hover:text-[#F4EFE6] transition-colors max-w-full"
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Артефакт: {formatArtifactLabel(link)}</span>
                </a>
              </div>
            );
          })()}
          {card.highlightText && (
            <div className="text-xs text-emerald-300 flex items-start gap-1.5 pt-0.5">
              <Sparkles className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{card.highlightText}</span>
            </div>
          )}
        </div>

        {/* Big Broadcast Number */}
        <div className="shrink-0 rounded-xl bg-[#0B2017] border border-[#C88A3B]/60 px-4 py-3 text-center font-mono tabular-nums min-w-[148px]">
          {isRelapse ? (
            <>
              <div className="text-[11px] uppercase text-rose-300 font-sans font-semibold">
                Статус контура
              </div>
              <div className="text-2xl sm:text-3xl font-extrabold text-rose-400">0.75×</div>
              <div className="text-[11px] text-[#CFE2D7]">XP и Хроника целы</div>
            </>
          ) : isNegativeQuick ? (
            <>
              <div className="text-[11px] uppercase text-rose-300 font-sans font-semibold">
                Вредная привычка
              </div>
              <div className="text-2xl sm:text-3xl font-extrabold text-rose-400">0 XP</div>
              <div className="text-[11px] text-[#CFE2D7]">Без наград · честный учёт</div>
            </>
          ) : (
            <>
              <div className="text-[11px] uppercase text-[#CFE2D7]/80 font-sans">Зачислено</div>
              <div className="text-3xl sm:text-4xl font-extrabold text-[#E6B566]">
                +{card.xpDelta} XP
              </div>
              {card.multiplierText && (
                <div className="text-[11px] text-emerald-300 mt-0.5">{card.multiplierText}</div>
              )}
            </>
          )}
        </div>
      </div>

      {(statEntries.length > 0 || resourceParts.length > 0) && (
        <div className="pb-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm font-mono font-bold tabular-nums">
          {statEntries.map(([k, v]) => (
            <span key={k} className={v > 0 ? 'text-[#E6B566]' : 'text-rose-300'}>
              {STAT_META[k].short} {v > 0 ? '+' : ''}
              {v.toFixed(2)}
            </span>
          ))}
          {resourceParts.map((r) => (
            <span key={r.label} className={r.positive ? 'text-emerald-300' : 'text-rose-200'}>
              {r.label}
            </span>
          ))}
        </div>
      )}

      {card.formulaText && (
        <div className="pb-3 font-mono text-[11px] text-[#CFE2D7]/80 leading-snug break-words">
          {card.formulaText}
        </div>
      )}

      {/* Before → After Montage Comparison Strip */}
      <div className="pt-3 border-t border-[#5C4018] space-y-2">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-[#CFE2D7]/80">
          Было (Точка А · 24.11) → Стало сейчас (для монтажа «Усатый.ЖиФ»)
        </div>
        <div
          className={`grid gap-2 font-mono tabular-nums ${
            vertical916 ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6'
          }`}
        >
          {comparisons.map((row) => (
            <div
              key={row.label}
              className="rounded-lg bg-[#0B2017] border border-[#5C4018] px-2.5 py-2 space-y-0.5"
            >
              <div className="text-[10px] font-sans text-[#CFE2D7]/75 truncate">{row.label}</div>
              <div className="flex items-center gap-1 text-xs font-bold">
                <span className="text-[#CFE2D7]/75">{row.before}</span>
                <ArrowRight className="w-3 h-3 text-[#C88A3B] shrink-0" />
                <span className="text-[#E6B566] truncate">{row.after}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </motion.section>
  );
};
