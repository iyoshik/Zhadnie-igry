import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Flame,
  Info,
  Link2,
  MinusCircle,
  PenLine,
  PlusCircle,
  RotateCcw,
  Search,
  Sparkles,
  Zap,
} from 'lucide-react';
import type {
  PlayerState,
  QuickActionDomain,
  QuickActionPolarity,
  StatKey,
} from '../types/rpg';
import { STAT_META } from '../utils/engine';
import { getLocalDateKey } from '../utils/pillarsCalendar';
import {
  extractArtifactUrlFromText,
  formatArtifactLabel,
  normalizeArtifactUrl,
} from '../utils/adaptiveSteps';
import {
  applyManualClassificationOverride,
  classifyQuickAction,
  evaluateQuickActionOutcome,
  formatResourceDeltasSummary,
  QUICK_ACTION_CATALOG,
  QUICK_ACTION_DOMAIN_LIST,
  QUICK_ACTION_DOMAINS,
  type QuickActionClassification,
  type QuickActionPreset,
} from '../utils/quickActions';

export interface QuickActionSubmitPayload {
  title: string;
  note?: string;
  artifactUrl?: string;
  classification: QuickActionClassification;
  manualOverride: boolean;
}

interface QuickActionsPanelProps {
  state: PlayerState;
  onLogQuickAction: (payload: QuickActionSubmitPayload, coords: { x: number; y: number }) => void;
}

type FilterDomain = 'all' | QuickActionDomain | 'custom';

const DOMAIN_FILTER_TABS: { id: FilterDomain; label: string }[] = [
  { id: 'all', label: `Все (${QUICK_ACTION_CATALOG.length})` },
  { id: 'home_order', label: 'Быт' },
  { id: 'recovery_body', label: 'Тело / отдых' },
  { id: 'work_study_content', label: 'Работа / контент' },
  { id: 'proof_artifacts', label: 'Подтверждения' },
  { id: 'distractions_habits', label: 'Привычки (−)' },
  { id: 'custom', label: 'Своё действие' },
];

export const QuickActionsPanel: React.FC<QuickActionsPanelProps> = ({
  state,
  onLogQuickAction,
}) => {
  const [filterDomain, setFilterDomain] = useState<FilterDomain>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(
    QUICK_ACTION_CATALOG[0]?.id ?? null
  );
  const [customText, setCustomText] = useState('');
  const [factNote, setFactNote] = useState('');
  const [artifactUrlInput, setArtifactUrlInput] = useState('');
  const [artifactUrlError, setArtifactUrlError] = useState<string | null>(null);

  // Manual override states (null = use automatic classifier)
  const [overrideDomain, setOverrideDomain] = useState<QuickActionDomain | null>(null);
  const [overridePolarity, setOverridePolarity] = useState<QuickActionPolarity | null>(null);
  const [lastLoggedBanner, setLastLoggedBanner] = useState<string | null>(null);
  const [duplicateGuardNotice, setDuplicateGuardNotice] = useState<string | null>(null);
  const lastSubmitRef = useRef<{ sig: string; at: number } | null>(null);

  const todayKey = getLocalDateKey();

  const selectedPreset: QuickActionPreset | null = useMemo(() => {
    if (!selectedPresetId) return null;
    return QUICK_ACTION_CATALOG.find((p) => p.id === selectedPresetId) ?? null;
  }, [selectedPresetId]);

  const filteredPresets = useMemo(() => {
    if (filterDomain === 'custom') return [];
    const q = searchQuery.trim().toLowerCase().replace(/ё/g, 'е');
    return QUICK_ACTION_CATALOG.filter((p) => {
      if (filterDomain !== 'all' && p.domain !== filterDomain) return false;
      if (!q) return true;
      const hay = `${p.title} ${p.shortHint} ${p.keywords.join(' ')}`.toLowerCase().replace(/ё/g, 'е');
      return hay.includes(q);
    });
  }, [filterDomain, searchQuery]);

  const isCustomMode = filterDomain === 'custom' || selectedPreset === null;
  const effectiveTitle = isCustomMode ? customText.trim() : selectedPreset.title;

  const autoClassification = useMemo(
    () => classifyQuickAction(effectiveTitle, isCustomMode ? null : selectedPreset),
    [effectiveTitle, isCustomMode, selectedPreset]
  );

  const { classification, manualOverride } = useMemo(
    () => applyManualClassificationOverride(autoClassification, overrideDomain, overridePolarity),
    [autoClassification, overrideDomain, overridePolarity]
  );

  const preview = useMemo(
    () =>
      evaluateQuickActionOutcome(state, {
        title: effectiveTitle || 'Действие',
        note: factNote.trim() || undefined,
        artifactUrl: artifactUrlInput.trim() || undefined,
        classification,
        manualOverride,
        todayDateKey: todayKey,
      }),
    [state, effectiveTitle, factNote, artifactUrlInput, classification, manualOverride, todayKey]
  );

  const canSubmit = effectiveTitle.length >= 2;

  const handleSelectPreset = (preset: QuickActionPreset) => {
    setSelectedPresetId(preset.id);
    setOverrideDomain(null);
    setOverridePolarity(null);
    setLastLoggedBanner(null);
  };

  const handleSwitchToCustom = () => {
    setFilterDomain('custom');
    setSelectedPresetId(null);
    setOverrideDomain(null);
    setOverridePolarity(null);
    setLastLoggedBanner(null);
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canSubmit) return;

    const cleanNote = factNote.trim();
    const rawArtifact = artifactUrlInput.trim();
    const parsedArtifactUrl = rawArtifact
      ? normalizeArtifactUrl(rawArtifact)
      : extractArtifactUrlFromText(cleanNote);
    if (rawArtifact && !parsedArtifactUrl) {
      setArtifactUrlError('Некорректная ссылка — укажите URL вида https://github.com/... или docs.google.com/...');
      return;
    }
    setArtifactUrlError(null);

    const submitSig = `${classification.actionKey}|${classification.polarity}|${effectiveTitle}|${cleanNote}|${parsedArtifactUrl ?? ''}`;
    const nowMs = Date.now();
    if (
      lastSubmitRef.current &&
      lastSubmitRef.current.sig === submitSig &&
      nowMs - lastSubmitRef.current.at < 1200
    ) {
      setDuplicateGuardNotice(
        'Защита от двойного нажатия: это действие только что записано (подождите секунду для повторного факта).'
      );
      window.setTimeout(() => {
        setDuplicateGuardNotice(null);
      }, 2200);
      return;
    }
    lastSubmitRef.current = { sig: submitSig, at: nowMs };
    setDuplicateGuardNotice(null);

    const btn = e.currentTarget.querySelector<HTMLButtonElement>('button[type="submit"]');
    const rect = btn?.getBoundingClientRect();
    const coords = rect
      ? { x: rect.left + rect.width / 2, y: rect.top }
      : { x: window.innerWidth / 2, y: window.innerHeight * 0.45 };

    onLogQuickAction(
      {
        title: effectiveTitle,
        note: cleanNote || undefined,
        artifactUrl: parsedArtifactUrl,
        classification,
        manualOverride,
      },
      coords
    );

    setLastLoggedBanner(
      `${effectiveTitle}: ${preview.shortEffectSummary}`
    );
    setFactNote('');
    setArtifactUrlInput('');
    if (isCustomMode) {
      setCustomText('');
      setOverrideDomain(null);
      setOverridePolarity(null);
    }
  };

  const recentQuickActions = (state.quickActionLog ?? []).slice(0, 6);
  const statEntries = (Object.entries(preview.statDeltas) as [StatKey, number][]).filter(
    ([, val]) => typeof val === 'number' && val !== 0
  );
  const resSummary = formatResourceDeltasSummary(preview.resourceDeltas);
  const isNegative = preview.polarity === 'negative';

  return (
    <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4 border-[#C88A3B]/40">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
            <Zap className="w-5 h-5 text-[#C88A3B] shrink-0" />
            <span>Быстрые действия и факты (авто-классификатор)</span>
          </h3>
          <p className="text-xs text-[#CFE2D7]/75 mt-0.5">
            {QUICK_ACTION_CATALOG.length} типовых действий + «Своё действие» · автоматический разбор + / −, статов, ресурсов, серий и анти-накрутки
          </p>
        </div>
        <button
          type="button"
          onClick={handleSwitchToCustom}
          className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 border transition-colors ${
            isCustomMode
              ? 'bg-[#C88A3B] text-[#0B2017] border-[#E6B566]'
              : 'bg-[#0B2017]/80 text-[#E6B566] border-[#C88A3B]/45 hover:border-[#E6B566]'
          }`}
        >
          <PenLine className="w-3.5 h-3.5" />
          <span>Своё действие</span>
        </button>
      </div>

      {/* Domain Filter Strip */}
      <div className="flex flex-wrap gap-1.5">
        {DOMAIN_FILTER_TABS.map((tab) => {
          const active = filterDomain === tab.id;
          const isNegTab = tab.id === 'distractions_habits';
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setFilterDomain(tab.id);
                if (tab.id === 'custom') {
                  setSelectedPresetId(null);
                  setOverrideDomain(null);
                  setOverridePolarity(null);
                } else if (selectedPresetId === null) {
                  const firstMatch =
                    tab.id === 'all'
                      ? QUICK_ACTION_CATALOG[0]
                      : QUICK_ACTION_CATALOG.find((p) => p.domain === tab.id);
                  if (firstMatch) {
                    setSelectedPresetId(firstMatch.id);
                    setOverrideDomain(null);
                    setOverridePolarity(null);
                  }
                }
              }}
              className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                active
                  ? isNegTab
                    ? 'bg-rose-600/85 border-rose-400 text-white'
                    : 'bg-[#C88A3B]/20 border-[#E6B566] text-[#E6B566]'
                  : isNegTab
                    ? 'bg-rose-950/30 border-rose-500/35 text-rose-200 hover:border-rose-400/70'
                    : 'bg-[#0B2017]/75 border-[#5C4018] text-[#CFE2D7] hover:border-[#C88A3B]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Catalog Grid OR Free-text Custom Action Input */}
      {filterDomain !== 'custom' ? (
        <div className="space-y-2.5">
          {/* Quick filter input */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#CFE2D7]/60 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Найти действие (постель, посуда, сон, английский, курение, видео...)"
              className="w-full min-h-[38px] rounded-lg bg-[#0B2017]/90 border border-[#5C4018] pl-8 pr-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
              aria-label="Поиск по каталогу быстрых действий"
            />
          </div>

          {/* Preset cards grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[250px] overflow-y-auto pr-1">
            {filteredPresets.map((preset) => {
              const isSelected = selectedPresetId === preset.id;
              const isNeg = preset.polarity === 'negative';
              const todayEntry = state.quickActionTodayCounts?.[preset.id];
              const countToday = todayEntry && todayEntry.date === todayKey ? todayEntry.count : 0;
              const streakInfo = state.quickActionStreaks?.[preset.id];

              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset)}
                  className={`text-left rounded-lg p-2.5 border transition-all space-y-1 ${
                    isSelected
                      ? isNeg
                        ? 'bg-rose-950/55 border-rose-400 ring-1 ring-rose-400/50'
                        : 'bg-[#C88A3B]/15 border-[#E6B566] ring-1 ring-[#E6B566]/40'
                      : isNeg
                        ? 'bg-rose-950/20 border-rose-500/30 hover:border-rose-400/60'
                        : 'bg-[#0B2017]/75 border-[#5C4018] hover:border-[#C88A3B]/50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className={`text-xs font-semibold leading-snug ${
                        isNeg ? 'text-rose-200' : 'text-[#F4EFE6]'
                      }`}
                    >
                      {isNeg ? '− ' : '+ '}
                      {preset.title}
                    </span>
                    <span
                      className={`shrink-0 font-mono text-[10px] font-bold px-1.5 py-0.5 rounded ${
                        isNeg
                          ? 'bg-rose-900/60 text-rose-200'
                          : 'bg-emerald-950/70 text-emerald-300'
                      }`}
                    >
                      {isNeg ? '0 XP' : `~${preset.baseXp} XP`}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-[#CFE2D7]/75">
                    <span>{preset.shortHint}</span>
                    <span className="font-mono tabular-nums flex items-center gap-1.5">
                      {!isNeg && streakInfo && streakInfo.count >= 2 && (
                        <span className="text-amber-300">🔥{streakInfo.count}д</span>
                      )}
                      {countToday > 0 && (
                        <span className={isNeg ? 'text-rose-300' : 'text-[#E6B566]'}>
                          сегодня ×{countToday}
                        </span>
                      )}
                    </span>
                  </div>
                </button>
              );
            })}
            {filteredPresets.length === 0 && (
              <div className="sm:col-span-2 rounded-lg bg-[#0B2017]/70 border border-[#5C4018] p-3 text-xs text-[#CFE2D7]/75 flex flex-wrap items-center justify-between gap-2">
                <span>В каталоге нет точного совпадения — запишите как «Своё действие».</span>
                <button
                  type="button"
                  onClick={() => {
                    setCustomText(searchQuery.trim());
                    handleSwitchToCustom();
                  }}
                  className="btn-3d-gold min-h-[32px] px-2.5 rounded-md text-[11px]"
                >
                  Ввести «{searchQuery.trim() || 'Своё действие'}»
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-[#E6B566]">
            Своё действие / факт (произвольный текст — классификатор разберёт автоматически)
          </label>
          <input
            type="text"
            value={customText}
            onChange={(e) => {
              setCustomText(e.target.value);
              setLastLoggedBanner(null);
            }}
            placeholder="Напр.: Помыл посуду и убрал стол / Сделал 20 мин английского / Залип в ленту на 40 мин..."
            className="w-full min-h-[42px] rounded-lg bg-[#0B2017]/95 border border-[#C88A3B]/50 px-3 text-xs sm:text-sm text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#E6B566]"
            aria-label="Своё быстрое действие"
          />
        </div>
      )}

      {/* Live Auto-Classification, Manual Override & Transparent Calculation Preview */}
      <form
        onSubmit={handleSubmit}
        className={`rounded-xl border p-3.5 space-y-3 ${
          isNegative
            ? 'bg-rose-950/25 border-rose-500/45'
            : 'bg-[#0B2017]/85 border-[#C88A3B]/35'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-bold text-white flex items-center gap-1.5 min-w-0">
            {isNegative ? (
              <MinusCircle className="w-4 h-4 text-rose-400 shrink-0" />
            ) : (
              <PlusCircle className="w-4 h-4 text-emerald-400 shrink-0" />
            )}
            <span className="truncate">
              {effectiveTitle || 'Выберите действие из каталога или введите своё'}
            </span>
          </div>
          <span
            className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded border ${
              isNegative
                ? 'bg-rose-950/80 border-rose-500/50 text-rose-200'
                : 'bg-emerald-950/70 border-emerald-500/40 text-emerald-200'
            }`}
          >
            {preview.domainLabel} · {isNegative ? 'Минус (−)' : 'Плюс (+)'}
          </span>
        </div>

        {/* Auto-classifier reason + manual override controls */}
        <div className="rounded-lg bg-[#143528]/85 border border-[#5C4018] p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
            <span className="text-[#CFE2D7] flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 text-[#C88A3B] shrink-0" />
              <span>{preview.classificationReason}</span>
            </span>
            {manualOverride && (
              <button
                type="button"
                onClick={() => {
                  setOverrideDomain(null);
                  setOverridePolarity(null);
                }}
                className="text-[10px] text-amber-300 hover:text-amber-200 flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Сбросить к авто</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {/* Manual Sign Override */}
            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#0B2017] border border-[#5C4018]">
              <button
                type="button"
                onClick={() => setOverridePolarity('positive')}
                className={`min-h-[34px] rounded-md text-[11px] font-semibold transition-colors ${
                  !isNegative
                    ? 'bg-emerald-600/85 text-white'
                    : 'text-[#CFE2D7]/75 hover:text-[#F4EFE6]'
                }`}
              >
                + Полезное
              </button>
              <button
                type="button"
                onClick={() => setOverridePolarity('negative')}
                className={`min-h-[34px] rounded-md text-[11px] font-semibold transition-colors ${
                  isNegative
                    ? 'bg-rose-600 text-white'
                    : 'text-[#CFE2D7]/75 hover:text-rose-200'
                }`}
              >
                − Привычка / срыв
              </button>
            </div>

            {/* Manual Domain Override */}
            <select
              value={classification.domain}
              onChange={(e) => {
                const nextDomain = e.target.value as QuickActionDomain;
                const prevDomain = classification.domain;
                setOverrideDomain(nextDomain);
                if (nextDomain === 'distractions_habits') {
                  setOverridePolarity('negative');
                } else if (prevDomain === 'distractions_habits') {
                  setOverridePolarity('positive');
                }
              }}
              className="w-full min-h-[36px] rounded-lg bg-[#0B2017] border border-[#5C4018] px-2.5 text-xs text-[#F4EFE6] focus:outline-none focus:border-[#C88A3B]"
              aria-label="Домен / категория быстрого действия"
            >
              {QUICK_ACTION_DOMAIN_LIST.map((d) => (
                <option key={d} value={d}>
                  {QUICK_ACTION_DOMAINS[d].label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Optional concrete fact / comment + optional artifact URL */}
        <div className="space-y-2">
          <input
            type="text"
            value={factNote}
            onChange={(e) => setFactNote(e.target.value)}
            placeholder={
              isNegative
                ? 'Комментарий / триггер (опционально): почему произошло и сколько времени/денег ушло'
                : 'Уточнение факта (опционально): сколько минут, что именно сделано или снято'
            }
            className="w-full min-h-[38px] rounded-lg bg-[#143528]/90 border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
            aria-label="Уточнение факта к быстрому действию"
          />
          {!isNegative && (
            <div className="space-y-1">
              <div className="relative">
                <Link2 className="w-3.5 h-3.5 text-[#E6B566] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="url"
                  value={artifactUrlInput}
                  onChange={(e) => {
                    setArtifactUrlInput(e.target.value);
                    setArtifactUrlError(null);
                  }}
                  placeholder="Ссылка-артефакт (опционально): https://github.com/... или документ"
                  className="w-full min-h-[36px] rounded-lg bg-[#143528]/80 border border-[#5C4018] pl-8 pr-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#E6B566]"
                  aria-label="Ссылка-артефакт к быстрому действию"
                />
              </div>
              {artifactUrlError && (
                <div className="text-[11px] text-rose-300">{artifactUrlError}</div>
              )}
            </div>
          )}
        </div>

        {/* Transparent Causal Preview (No Magic!) */}
        <div className="rounded-lg bg-[#081711] border border-[#5C4018] p-3 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#CFE2D7]">
              Прозрачный расчёт влияния (единый движок):
            </span>
            <span
              className={`font-mono font-bold tabular-nums ${
                isNegative
                  ? 'text-rose-300'
                  : preview.xpDelta > 0
                    ? 'text-[#E6B566]'
                    : 'text-amber-300'
              }`}
            >
              {isNegative
                ? '0 XP (вредные привычки без наград)'
                : `+${preview.xpDelta} XP`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums">
            {statEntries.map(([k, val]) => (
              <span
                key={k}
                className={val > 0 ? 'text-[#E6B566] font-semibold' : 'text-rose-300 font-semibold'}
              >
                {STAT_META[k].short} {val > 0 ? '+' : ''}
                {val.toFixed(2)}
              </span>
            ))}
            {resSummary && (
              <span className={isNegative ? 'text-rose-200' : 'text-emerald-300'}>
                {resSummary}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#CFE2D7]">
            {!isNegative && (
              <span className="flex items-center gap-1 text-amber-200">
                <Flame className="w-3.5 h-3.5 text-[#C88A3B] shrink-0" />
                <span>
                  Серия действия: {preview.actionStreak} дн.
                  {preview.actionStreakBonusMult > 1
                    ? ` (${preview.actionStreakBonusMult.toFixed(2)}×)`
                    : ''}
                </span>
              </span>
            )}
            <span className={preview.repeatTodayCount > 1 ? 'text-amber-300' : 'text-[#CFE2D7]/75'}>
              {isNegative
                ? `Фиксация за сегодня: #${preview.repeatTodayCount}`
                : preview.repeatTodayCount > 1
                  ? `Анти-накрутка: повтор #${preview.repeatTodayCount} сегодня`
                  : 'Повтор сегодня: #1 (полный эффект)'}
            </span>
          </div>

          <div
            className={`text-[11px] leading-snug ${
              isNegative ? 'text-rose-200/90' : 'text-emerald-200/90'
            }`}
          >
            {preview.buffDebuffLabel}
          </div>

          <div className="font-mono text-[10px] text-[#CFE2D7]/75 leading-relaxed pt-1.5 border-t border-[#5C4018] break-words">
            {preview.causalFormula}
          </div>
        </div>

        {/* Submit row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="text-[11px] text-[#CFE2D7]/75">
            {!canSubmit
              ? 'Введите название действия (минимум 2 символа).'
              : isNegative
                ? 'Запишется в Хронику честно: без наград XP, с прозрачным списанием.'
                : 'Запишется в Хронику и обновит статы/ресурсы с сохранением в IndexedDB.'}
          </div>
          <button
            type="submit"
            disabled={!canSubmit}
            className={`min-h-[42px] px-4 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed ${
              isNegative
                ? 'bg-rose-700 hover:bg-rose-600 text-white transition-colors'
                : 'btn-3d-gold'
            }`}
          >
            {isNegative ? (
              <>
                <AlertTriangle className="w-4 h-4" />
                <span>Зафиксировать минус (−)</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>Зафиксировать факт ({preview.xpDelta > 0 ? `+${preview.xpDelta} XP` : '0 XP'})</span>
              </>
            )}
          </button>
        </div>

        {duplicateGuardNotice && (
          <div className="rounded-lg bg-amber-950/50 border border-amber-500/45 px-3 py-2 text-xs text-amber-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{duplicateGuardNotice}</span>
          </div>
        )}

        {lastLoggedBanner && (
          <div className="rounded-lg bg-emerald-950/45 border border-emerald-500/40 px-3 py-2 text-xs text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Записано в Хронику: {lastLoggedBanner}</span>
          </div>
        )}
      </form>

      {/* Recent Quick Actions Log (transparent causal cards) */}
      {recentQuickActions.length > 0 && (
        <div className="space-y-2 pt-1 border-t border-[#5C4018]">
          <div className="flex items-center justify-between text-[11px] text-[#CFE2D7]/75">
            <span className="font-semibold text-[#CFE2D7]">
              Последние быстрые действия ({state.quickActionLog?.length ?? 0})
            </span>
            <span>Полная история сохраняется в Хронике</span>
          </div>
          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
            {recentQuickActions.map((rec) => {
              const neg = rec.polarity === 'negative';
              const recStats = (Object.entries(rec.statDeltas) as [StatKey, number][])
                .filter(([, v]) => typeof v === 'number' && v !== 0)
                .map(([k, v]) => `${STAT_META[k].short} ${v > 0 ? '+' : ''}${v.toFixed(2)}`);
              const recRes = formatResourceDeltasSummary(rec.resourceDeltas);

              return (
                <div
                  key={rec.id}
                  className={`rounded-lg px-3 py-2 text-xs border space-y-1 ${
                    neg
                      ? 'bg-rose-950/25 border-rose-500/35'
                      : 'bg-[#0B2017]/75 border-[#5C4018]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                    <div className="flex items-center gap-1.5 text-[#CFE2D7]/75">
                      <span>{rec.timestamp}</span>
                      <span>·</span>
                      <span className={neg ? 'text-rose-300 font-sans font-semibold' : 'text-[#E6B566] font-sans font-semibold'}>
                        {rec.domainLabel} ({neg ? '−' : '+'})
                      </span>
                    </div>
                    <span className={neg ? 'text-rose-300 font-bold' : 'text-[#E6B566] font-bold'}>
                      {neg ? '0 XP' : `+${rec.xpDelta} XP`}
                    </span>
                  </div>

                  <div className="font-semibold text-[#F4EFE6]">
                    {rec.title}
                    {rec.note ? <span className="font-normal text-[#CFE2D7]"> — {rec.note}</span> : null}
                  </div>

                  {rec.artifactUrl && (
                    <div>
                      <a
                        href={rec.artifactUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#143528] border border-[#C88A3B]/55 text-[10px] text-[#E6B566] hover:border-[#E6B566] hover:text-white transition-colors max-w-full"
                      >
                        <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                        <span className="truncate">{formatArtifactLabel(rec.artifactUrl)}</span>
                      </a>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 font-mono text-[10px] tabular-nums">
                    {recStats.map((s) => (
                      <span key={s} className={neg ? 'text-rose-300' : 'text-[#E6B566]'}>
                        {s}
                      </span>
                    ))}
                    {recRes && (
                      <span className={neg ? 'text-rose-200' : 'text-emerald-300'}>{recRes}</span>
                    )}
                  </div>

                  <div className="font-mono text-[10px] text-[#CFE2D7]/75 leading-snug break-words">
                    {rec.causalFormula}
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
