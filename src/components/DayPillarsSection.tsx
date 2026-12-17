import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  BatteryCharging,
  Check,
  Edit3,
  ExternalLink,
  Flame,
  Heart,
  Link2,
  Lock,
  RefreshCw,
  Shield,
  Sparkles,
  Zap,
} from 'lucide-react';
import type { PlayerState } from '../types/rpg';
import { evaluateSystemCascade, getLevelInfo } from '../utils/engine';
import {
  findVerifiedProofForTarget,
  getProofHintForTask,
  MAIN_STEP_PROOF_CONTRACT,
} from '../utils/proofContract';
import {
  DAILY_PILLARS,
  DEFAULT_MAIN_STEP_TEXT,
  getLocalDateKey,
} from '../utils/pillarsCalendar';
import {
  formatArtifactLabel,
  normalizeArtifactUrl,
  resolveAdaptiveMainStep,
  resolveAllAdaptivePillars,
} from '../utils/adaptiveSteps';
import { soundEngine } from '../utils/sound';

export interface DayPillarsSectionProps {
  state: PlayerState;
  onToggleBlackoutMode: () => void;
  onToggleMorale?: () => void;
  onLogPillarToggle?: (payload: {
    pillarId: string;
    time: string;
    title: string;
    task: string;
    reason?: string;
    artifactUrl?: string;
    completed: boolean;
    completedCount: number;
    totalCount: number;
    dateKey: string;
    coords?: { x: number; y: number };
  }) => void;
  onToggleMainStep?: (payload: {
    text: string;
    completed: boolean;
    artifactUrl?: string;
    dateKey: string;
    coords?: { x: number; y: number };
  }) => void;
  onCompleteBlackoutAction?: (payload: {
    title: string;
    category: 'road_3km' | 'youtube' | 'strength_workout';
    artifactUrl?: string;
    coords?: { x: number; y: number };
  }) => void;
  onUpdateCustomPillarTasks?: (tasks: Record<string, string>) => void;
  onSaveMainStepText?: (payload: {
    text: string;
    completed: boolean;
    artifactUrl?: string;
    dateKey: string;
  }) => void;
  onCyclePillarVariant?: (payload: {
    pillarId: string;
    dateKey: string;
    nextOffset: number;
  }) => void;
  onTogglePillarMicroMode?: (payload: {
    pillarId: string;
    dateKey: string;
    microMode: boolean;
  }) => void;
  onSavePillarArtifact?: (payload: {
    pillarId: string;
    dateKey: string;
    url: string | undefined;
    title: string;
    goalRef?: string;
  }) => void;
}

const BLACKOUT_ACTIONS: Array<{
  title: string;
  sub: string;
  category: 'road_3km' | 'youtube' | 'strength_workout';
}> = [
  {
    title: 'Автономный шаг 3 км / разминка без сети',
    sub: 'Удержание тонуса и серии · +25 XP',
    category: 'road_3km',
  },
  {
    title: 'Офлайн-набросок сценария / хука ЖИФ в заметках',
    sub: 'Контент без электричества · +25 XP',
    category: 'youtube',
  },
  {
    title: 'Домашний мини-сет (гантели 1.5 кг / резинка №4)',
    sub: 'Поддержание формы при блэкауте · +25 XP',
    category: 'strength_workout',
  },
];

const STITCH_EASE = [0.2, 0, 0, 1] as const;

export const DayPillarsSection: React.FC<DayPillarsSectionProps> = ({
  state,
  onToggleBlackoutMode,
  onToggleMorale,
  onLogPillarToggle,
  onToggleMainStep,
  onCompleteBlackoutAction,
  onUpdateCustomPillarTasks,
  onSaveMainStepText,
  onCyclePillarVariant,
  onTogglePillarMicroMode,
  onSavePillarArtifact,
}) => {
  const todayKey = getLocalDateKey();
  const cascade = useMemo(() => evaluateSystemCascade(state), [state]);
  const levelInfo = useMemo(() => getLevelInfo(state.totalXp, state), [state]);
  const adaptivePillars = useMemo(
    () =>
      resolveAllAdaptivePillars(state, DAILY_PILLARS, todayKey, {
        customTasks: state.customPillarTasks,
        variantOffsets: state.pillarVariantsByDate?.[todayKey],
        microModes: state.pillarMicroModeByDate?.[todayKey],
      }),
    [state, todayKey]
  );
  const adaptiveMainStep = useMemo(
    () => resolveAdaptiveMainStep(state, todayKey),
    [state, todayKey]
  );

  const savedMainStep = state.mainStepByDate?.[todayKey];
  const mainStepText = savedMainStep?.text?.trim()
    ? savedMainStep.text.trim()
    : adaptiveMainStep.text || DEFAULT_MAIN_STEP_TEXT;
  const mainStepCompleted = Boolean(savedMainStep?.completed);
  const mainStepArtifact = savedMainStep?.artifactUrl;

  const [editingMainStep, setEditingMainStep] = useState(false);
  const [mainStepDraft, setMainStepDraft] = useState(mainStepText);
  const [mainArtifactDraft, setMainArtifactDraft] = useState(mainStepArtifact ?? '');
  const [mainStepProofHint, setMainStepProofHint] = useState<string | null>(null);

  const [expandedPillarId, setExpandedPillarId] = useState<string | null>(null);
  const [pillarProofHint, setPillarProofHint] = useState<Record<string, string | null>>({});
  const [customTaskDrafts, setCustomTaskDrafts] = useState<Record<string, string>>({});
  const [artifactDrafts, setArtifactDrafts] = useState<Record<string, string>>({});
  const [selectedBlackoutIdx, setSelectedBlackoutIdx] = useState<number | null>(null);
  const [blackoutArtifactDraft, setBlackoutArtifactDraft] = useState('');
  const [blackoutProofHint, setBlackoutProofHint] = useState<string | null>(null);

  const completedMap = state.dailyPillarsByDate?.[todayKey] ?? {};
  const completedCount = DAILY_PILLARS.filter((p) => Boolean(completedMap[p.id])).length;
  const plannedXp = 50 + DAILY_PILLARS.length * 30;

  const isRelapseMode = cascade.contourMode === 'relapse_lock';
  const isSleepDebuff = cascade.contourMode === 'sleep_deprived' || state.owner.sleepHours < 6.5;

  const mainStepProofStatus = findVerifiedProofForTarget(state, {
    dateKey: todayKey,
    targetType: 'main_step',
    targetId: 'main_step',
    artifactUrl: mainStepArtifact,
  });

  const handleMainStepCheckbox = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!mainStepCompleted && !mainStepProofStatus.verified) {
      soundEngine.playError();
      setMainStepProofHint(MAIN_STEP_PROOF_CONTRACT.hintText);
      setMainStepDraft(mainStepText);
      setMainArtifactDraft(mainStepArtifact ?? '');
      setEditingMainStep(true);
      return;
    }
    setMainStepProofHint(null);
    soundEngine.playClick();
    const rect = e.currentTarget.getBoundingClientRect();
    onToggleMainStep?.({
      text: mainStepText,
      completed: !mainStepCompleted,
      artifactUrl: mainStepArtifact ?? mainStepProofStatus.proofRef,
      dateKey: todayKey,
      coords: { x: rect.left + rect.width / 2, y: rect.top },
    });
  };

  const handleSaveMainStepForm = () => {
    const cleanText = mainStepDraft.trim() || DEFAULT_MAIN_STEP_TEXT;
    const cleanUrl = normalizeArtifactUrl(mainArtifactDraft);
    onSaveMainStepText?.({
      text: cleanText,
      completed: mainStepCompleted,
      artifactUrl: cleanUrl,
      dateKey: todayKey,
    });
    soundEngine.playClick();
    setEditingMainStep(false);
  };

  return (
    <div className="space-y-4">
      {/* Explicit Level Gate XP Ceiling Banner inside Day Window */}
      {levelInfo.gateBlocked && levelInfo.nextLevelGate && (
        <section
          role="alert"
          className="rounded-xl bg-amber-950/60 border-2 border-amber-400/75 p-3.5 sm:p-4 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
              <span>
                Потолок XP на Воротах Ур. {levelInfo.level + 1} ({levelInfo.currentLevelXp}/
                {levelInfo.xpForNextLevel} XP)
              </span>
            </div>
            <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/60 text-[11px] font-mono font-bold text-amber-200 tabular-nums">
              XP остановлен
            </span>
          </div>
          <p className="text-xs text-amber-100/90 leading-relaxed">
            Опыт упёрся в потолок текущих Ворот и не накапливается выше {levelInfo.xpForNextLevel}{' '}
            XP, пока не пройдены обязательные условия перехода на Ур. {levelInfo.level + 1}:
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
            {levelInfo.nextLevelGate.missingRequirements.map((req) => (
              <div
                key={req.id}
                className="rounded-md bg-[#0B2017]/85 border border-amber-500/45 px-2.5 py-1.5 flex items-center justify-between gap-2 text-amber-100"
              >
                <span className="truncate">○ {req.label}</span>
                <span className="font-mono text-[10px] text-amber-300 shrink-0 tabular-nums">
                  {req.currentText} / {req.targetText}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Top Bar: System Cascade Status, Blackout Plan B Toggle & Compact HP/Mana/Spirit Gauges */}
      <section
        className="rounded-xl bg-[#0E291E] border border-[#C88A3B] hud-bevel p-3.5 sm:p-4 space-y-3"
        aria-label="Статус каскада и ресурсы"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span
              className={`px-2.5 py-1 rounded text-xs font-semibold border ${
                !isSleepDebuff && !isRelapseMode
                  ? 'bg-[#C88A3B] text-[#081711] border-[#E6B566] font-bold'
                  : 'bg-[#143528] text-[#CFE2D7]/70 border-[#5C4018]'
              }`}
            >
              Норма
            </span>
            <span
              className={`px-2.5 py-1 rounded text-xs font-semibold border tabular-nums ${
                isSleepDebuff && !isRelapseMode
                  ? 'bg-[#B85A1E] text-[#F4EFE6] border-[#E6B566] font-bold'
                  : 'bg-[#143528] text-[#CFE2D7]/70 border-[#5C4018]'
              }`}
            >
              Недосып {cascade.sleepMult.toFixed(2)}×
            </span>
            <span
              className={`px-2.5 py-1 rounded text-xs font-semibold border ${
                isRelapseMode
                  ? 'bg-[#EF4444]/25 text-[#F4EFE6] border-[#EF4444] font-bold'
                  : 'bg-[#143528] text-[#CFE2D7]/70 border-[#5C4018]'
              }`}
            >
              Блок срыва
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {onToggleMorale && (
              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onToggleMorale();
                }}
                aria-pressed={state.moraleBoostActive}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors ${
                  state.moraleBoostActive
                    ? 'bg-[#C88A3B] text-[#081711] border-[#E6B566] font-bold'
                    : 'bg-[#143528] text-[#CFE2D7] border-[#5C4018] hover:border-[#C88A3B]'
                }`}
                title="Мораль дня (усиливает эффективный множитель)"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Мораль {state.moraleBoostActive ? 'ВКЛ' : 'ВЫКЛ'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                soundEngine.playClick();
                onToggleBlackoutMode();
              }}
              aria-pressed={state.owner.blackoutMode}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors ${
                state.owner.blackoutMode
                  ? 'bg-[#B85A1E] text-[#F4EFE6] border-[#E6B566] font-bold'
                  : 'bg-[#1B3F30] text-[#E6B566] border-[#C88A3B] hover:border-[#E6B566]'
              }`}
            >
              <BatteryCharging className="w-3.5 h-3.5" />
              <span>Блэкаут / План Б</span>
            </button>
          </div>
        </div>

        {state.owner.blackoutMode && (
          <div className="rounded-lg bg-[#B85A1E]/20 border border-[#B85A1E] p-3 space-y-2.5">
            <p className="text-xs font-semibold text-[#F4EFE6]">
              План Б активен: автономные шаги без света и сети сохраняют серию и XP (требуется улика — ссылка или тег в Telegram).
            </p>
            {onCompleteBlackoutAction && (
              <div className="space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                  {BLACKOUT_ACTIONS.map((act, idx) => {
                    const isSelected = selectedBlackoutIdx === idx;
                    const hint = getProofHintForTask({
                      targetType: 'blackout',
                      category: act.category,
                      title: act.title,
                    });
                    return (
                      <button
                        key={act.title}
                        type="button"
                        onClick={() => {
                          soundEngine.playClick();
                          setSelectedBlackoutIdx(isSelected ? null : idx);
                          setBlackoutProofHint(hint.hintText);
                        }}
                        className={`rounded-md bg-[#0B2017] border p-2 text-left transition-colors ${
                          isSelected
                            ? 'border-[#E6B566]'
                            : 'border-[#C88A3B]/70 hover:border-[#E6B566]'
                        }`}
                      >
                        <div className="text-[11px] font-semibold text-[#F4EFE6] leading-snug">
                          {act.title}
                        </div>
                        <div className="text-[10px] text-[#E6B566] mt-0.5 tabular-nums">
                          {act.sub} · {hint.primaryHashtag}
                        </div>
                      </button>
                    );
                  })}
                </div>
                {selectedBlackoutIdx !== null && BLACKOUT_ACTIONS[selectedBlackoutIdx] && (
                  <div className="rounded-md bg-[#0B2017]/95 border border-amber-500/45 p-2.5 space-y-2 text-xs">
                    {(() => {
                      const act = BLACKOUT_ACTIONS[selectedBlackoutIdx];
                      const hint = getProofHintForTask({
                        targetType: 'blackout',
                        category: act.category,
                        title: act.title,
                      });
                      const verified = findVerifiedProofForTarget(state, {
                        dateKey: todayKey,
                        targetType: hint.targetType,
                        targetId: hint.targetType,
                        artifactUrl: blackoutArtifactDraft,
                      });
                      return (
                        <>
                          <div className="text-[11px] text-amber-200 leading-snug">
                            {blackoutProofHint ?? hint.hintText}
                          </div>
                          <div className="flex flex-col sm:flex-row gap-1.5">
                            <input
                              type="url"
                              value={blackoutArtifactDraft}
                              onChange={(e) => setBlackoutArtifactDraft(e.target.value)}
                              placeholder={`Ссылка-артефакт или подтверждение в Telegram (${hint.primaryHashtag})...`}
                              className="flex-1 min-w-0 rounded bg-[#143528] border border-[#5C4018] px-2.5 py-1.5 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#E6B566]"
                            />
                            <button
                              type="button"
                              onClick={(e) => {
                                if (!verified.verified) {
                                  soundEngine.playError();
                                  setBlackoutProofHint(hint.hintText);
                                  return;
                                }
                                const rect = e.currentTarget.getBoundingClientRect();
                                onCompleteBlackoutAction({
                                  title: act.title,
                                  category: act.category,
                                  artifactUrl: verified.proofRef,
                                  coords: { x: rect.left + rect.width / 2, y: rect.top },
                                });
                                setBlackoutArtifactDraft('');
                                setSelectedBlackoutIdx(null);
                                setBlackoutProofHint(null);
                              }}
                              className={`px-3 py-1.5 rounded text-xs font-bold shrink-0 ${
                                verified.verified
                                  ? 'bg-[#C88A3B] text-[#081711] hover:bg-[#E6B566]'
                                  : 'bg-[#143528] border border-amber-500/50 text-amber-200'
                              }`}
                            >
                              {verified.verified ? 'Зачесть с уликой' : `Нужен ${hint.primaryHashtag}`}
                            </button>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Compact Resource Gauges: HP, Мана, Дух */}
        <div className="grid grid-cols-3 gap-1.5">
          <div className="bg-[#143528] border border-[#5C4018] rounded-md p-2 space-y-1">
            <div className="flex items-center justify-between gap-1 text-[11px] tabular-nums">
              <span className="inline-flex items-center gap-0.5 font-semibold text-[#34D399]">
                <Heart className="w-3 h-3 shrink-0" />
                HP
              </span>
              <span className="font-bold text-[#F4EFE6]">{cascade.effectiveHp}/100</span>
            </div>
            <div className="h-1.5 w-full bg-[#0B2017] rounded-full overflow-hidden">
              <motion.div
                className="h-full bg-[#34D399] rounded-full"
                initial={false}
                animate={{ width: `${cascade.effectiveHp}%` }}
                transition={{ duration: 0.3, ease: STITCH_EASE }}
              />
            </div>
          </div>

          <div className="bg-[#143528] border border-[#5C4018] rounded-md p-2 space-y-1">
            <div className="flex items-center justify-between gap-1 text-[11px] tabular-nums">
              <span className="inline-flex items-center gap-0.5 font-semibold text-[#F4EFE6]">
                <Zap className="w-3 h-3 text-[#1E88E5] shrink-0" />
                Мана
              </span>
              <span className="font-bold text-[#F4EFE6]">{cascade.effectiveMana}/100</span>
            </div>
            <div className="h-1.5 w-full bg-[#0B2017] rounded-full overflow-hidden">
              <motion.div
                className="h-full bg-[#1E88E5] rounded-full"
                initial={false}
                animate={{ width: `${cascade.effectiveMana}%` }}
                transition={{ duration: 0.3, ease: STITCH_EASE }}
              />
            </div>
          </div>

          <div className="bg-[#143528] border border-[#5C4018] rounded-md p-2 space-y-1">
            <div className="flex items-center justify-between gap-1 text-[11px] tabular-nums">
              <span className="inline-flex items-center gap-0.5 font-semibold text-[#FBBF24]">
                <Flame className="w-3 h-3 shrink-0" />
                Дух
              </span>
              <span className="font-bold text-[#F4EFE6]">{cascade.effectiveSpirit}/100</span>
            </div>
            <div className="h-1.5 w-full bg-[#0B2017] rounded-full overflow-hidden">
              <motion.div
                className="h-full bg-[#FBBF24] rounded-full"
                initial={false}
                animate={{ width: `${cascade.effectiveSpirit}%` }}
                transition={{ duration: 0.3, ease: STITCH_EASE }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Block 1: 4 Столпа дня + Главный шаг дня (1-to-1 Stitch html 6.html) */}
      <section
        className="rounded-xl bg-[#0E291E] border border-[#C88A3B] hud-bevel p-3.5 sm:p-4 space-y-3"
        aria-label="4 Столпа дня и Главный шаг"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Shield className="w-4 h-4 text-[#E6B566] shrink-0" />
            <h2 className="font-display text-xl font-bold text-[#E6B566] truncate">
              4 Столпа дня
            </h2>
          </div>
          <span className="px-2.5 py-0.5 rounded bg-[#143528] border border-[#C88A3B] text-xs font-semibold text-[#E6B566] tabular-nums shrink-0">
            {completedCount}/{DAILY_PILLARS.length} · План +{plannedXp} XP
          </span>
        </div>

        {/* Главный шаг дня */}
        <div className="rounded-lg bg-[#1B3F30] border border-[#C88A3B] p-3 space-y-2">
          <div className="flex items-start gap-2.5">
            <button
              type="button"
              onClick={handleMainStepCheckbox}
              aria-pressed={mainStepCompleted}
              aria-label="Отметить Главный шаг дня"
              title={
                mainStepCompleted
                  ? 'Снять отметку Главного шага дня'
                  : mainStepProofStatus.verified
                    ? 'Подтверждение есть — можно зачесть Главный шаг дня'
                    : `Нужно подтверждение: ссылка-артефакт или Telegram ${MAIN_STEP_PROOF_CONTRACT.primaryHashtag}`
              }
              className={`mt-0.5 w-6 h-6 rounded border flex items-center justify-center shrink-0 transition-colors ${
                mainStepCompleted
                  ? 'bg-[#34D399] border-[#34D399] text-[#081711]'
                  : mainStepProofStatus.verified
                    ? 'bg-[#0B2017] border-[#34D399] text-emerald-300/60 hover:border-[#E6B566]'
                    : 'bg-[#0B2017] border-amber-500/70 text-amber-300/80 hover:border-[#E6B566]'
              }`}
            >
              {mainStepCompleted ? (
                <Check className="w-4 h-4" />
              ) : mainStepProofStatus.verified ? (
                <Check className="w-3.5 h-3.5 opacity-60" />
              ) : (
                <Lock className="w-3 h-3" />
              )}
            </button>
            <div className="flex-1 min-w-0 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="px-2 py-0.5 rounded bg-[#B85A1E] text-[#F4EFE6] text-[11px] font-bold">
                  Главный шаг дня
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="px-1.5 py-0.5 rounded bg-[#C88A3B] text-[#081711] text-[11px] font-bold tabular-nums">
                    +50 XP
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setMainStepDraft(mainStepText);
                      setMainArtifactDraft(mainStepArtifact ?? '');
                      setEditingMainStep((v) => !v);
                    }}
                    className="w-6 h-6 rounded bg-[#0B2017] border border-[#5C4018] hover:border-[#C88A3B] text-[#CFE2D7] flex items-center justify-center"
                    title="Изменить текст Главного шага дня или прикрепить ссылку"
                  >
                    <Edit3 className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <p
                className={`text-sm font-bold leading-snug ${
                  mainStepCompleted ? 'line-through text-[#CFE2D7]/70' : 'text-[#F4EFE6]'
                }`}
              >
                {mainStepText}
              </p>
              {mainStepArtifact ? (
                <a
                  href={mainStepArtifact}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] text-[#E6B566] hover:underline"
                >
                  <ExternalLink className="w-3 h-3 shrink-0" />
                  <span className="truncate">{formatArtifactLabel(mainStepArtifact)}</span>
                </a>
              ) : mainStepProofStatus.verified ? (
                <div className="text-[10.5px] text-emerald-300 font-mono">
                  ✓ Улика подтверждена ({mainStepProofStatus.hashtag ?? mainStepProofStatus.proofType})
                </div>
              ) : (
                <div className="text-[10.5px] text-amber-300/85">
                  Нужна улика: ссылка-артефакт или Telegram{' '}
                  <code className="font-mono text-[#E6B566]">{MAIN_STEP_PROOF_CONTRACT.primaryHashtag}</code>
                </div>
              )}
            </div>
          </div>

          {mainStepProofHint && !mainStepCompleted && (
            <div className="rounded-md bg-amber-950/60 border border-amber-500/50 px-2.5 py-1.5 text-[11px] text-amber-100 leading-snug">
              {mainStepProofHint}
            </div>
          )}

          {editingMainStep && (
            <div className="pt-2 border-t border-[#5C4018] space-y-2">
              <input
                type="text"
                value={mainStepDraft}
                onChange={(e) => setMainStepDraft(e.target.value)}
                placeholder="Главный шаг дня..."
                className="w-full rounded bg-[#0B2017] border border-[#C88A3B] px-2.5 py-1.5 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/60 focus:outline-none focus:border-[#E6B566]"
              />
              <div className="flex items-center gap-1.5">
                <input
                  type="url"
                  value={mainArtifactDraft}
                  onChange={(e) => setMainArtifactDraft(e.target.value)}
                  placeholder="Ссылка-артефакт (GitHub / YouTube / Drive)..."
                  className="flex-1 min-w-0 rounded bg-[#0B2017] border border-[#5C4018] px-2.5 py-1.5 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/60 focus:outline-none focus:border-[#E6B566]"
                />
                <button
                  type="button"
                  onClick={handleSaveMainStepForm}
                  className="px-3 py-1.5 rounded bg-[#C88A3B] text-[#081711] text-xs font-bold shrink-0 hover:bg-[#E6B566] transition-colors"
                >
                  Сохранить
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 4 Pillars List */}
        <div className="grid grid-cols-1 gap-2">
          {DAILY_PILLARS.map((pillar, index) => {
            const done = Boolean(completedMap[pillar.id]);
            const resolved = adaptivePillars[pillar.id];
            const customTask = state.customPillarTasks?.[pillar.id]?.trim();
            const activeTask = customTask || resolved?.text || pillar.task;
            const currentOffset = state.pillarVariantsByDate?.[todayKey]?.[pillar.id] ?? 0;
            const isMicro = Boolean(state.pillarMicroModeByDate?.[todayKey]?.[pillar.id]);
            const artifactUrl = state.pillarArtifactsByDate?.[todayKey]?.[pillar.id];
            const isExpanded = expandedPillarId === pillar.id;
            const pillarHint = getProofHintForTask({
              targetType: 'pillar',
              targetId: pillar.id,
              title: `${pillar.title} ${activeTask}`,
            });
            const pillarProof = findVerifiedProofForTarget(state, {
              dateKey: todayKey,
              targetType: 'pillar',
              targetId: pillar.id,
              artifactUrl,
            });

            return (
              <div
                key={pillar.id}
                className={`rounded-lg border p-2.5 transition-colors ${
                  done
                    ? 'bg-[#143528]/90 border-[#34D399]/60'
                    : 'bg-[#143528] border-[#5C4018] hover:border-[#C88A3B]/80'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        const nextDone = !done;
                        if (nextDone && !pillarProof.verified) {
                          soundEngine.playError();
                          setPillarProofHint((prev) => ({
                            ...prev,
                            [pillar.id]: pillarHint.hintText,
                          }));
                          setCustomTaskDrafts((prev) => ({
                            ...prev,
                            [pillar.id]: customTask ?? activeTask,
                          }));
                          setArtifactDrafts((prev) => ({
                            ...prev,
                            [pillar.id]: artifactUrl ?? '',
                          }));
                          setExpandedPillarId(pillar.id);
                          return;
                        }
                        setPillarProofHint((prev) => ({ ...prev, [pillar.id]: null }));
                        soundEngine.playClick();
                        const rect = e.currentTarget.getBoundingClientRect();
                        const nextCount = DAILY_PILLARS.filter((p) =>
                          p.id === pillar.id ? nextDone : Boolean(completedMap[p.id])
                        ).length;
                        onLogPillarToggle?.({
                          pillarId: pillar.id,
                          time: pillar.time,
                          title: pillar.title,
                          task: activeTask,
                          reason: resolved?.reason,
                          artifactUrl: artifactUrl ?? pillarProof.proofRef,
                          completed: nextDone,
                          completedCount: nextCount,
                          totalCount: DAILY_PILLARS.length,
                          dateKey: todayKey,
                          coords: { x: rect.left + rect.width / 2, y: rect.top },
                        });
                      }}
                      aria-pressed={done}
                      aria-label={`Отметить столп ${pillar.title}`}
                      title={
                        done
                          ? `Снять отметку: ${pillar.title}`
                          : pillarProof.verified
                            ? `Подтверждение есть — можно зачесть ${pillar.title}`
                            : `Нужна улика: ${pillarHint.requiredFormat} (${pillarHint.primaryHashtag})`
                      }
                      className={`mt-0.5 w-5 h-5 rounded border flex items-center justify-center shrink-0 transition-colors ${
                        done
                          ? 'bg-[#34D399] border-[#34D399] text-[#081711]'
                          : pillarProof.verified
                            ? 'bg-[#0B2017] border-[#34D399] text-emerald-300/60 hover:border-[#E6B566]'
                            : 'bg-[#0B2017] border-amber-500/70 text-amber-300/80 hover:border-[#E6B566]'
                      }`}
                    >
                      {done ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : pillarProof.verified ? (
                        <Check className="w-3 h-3 opacity-60" />
                      ) : (
                        <Lock className="w-2.5 h-2.5" />
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10.5px] font-bold text-[#E6B566] tabular-nums">
                          {index + 1}. {pillar.time}
                        </span>
                        <span className="text-xs font-bold text-[#F4EFE6]">{pillar.title}</span>
                        {isMicro && (
                          <span className="px-1.5 py-0.5 rounded bg-[#B85A1E]/30 border border-[#B85A1E] text-[10px] font-semibold text-[#F4EFE6]">
                            Мини-версия
                          </span>
                        )}
                      </div>
                      <p
                        className={`text-xs leading-snug mt-0.5 ${
                          done ? 'line-through text-[#CFE2D7]/65' : 'text-[#CFE2D7]'
                        }`}
                      >
                        {activeTask}
                      </p>
                      {artifactUrl ? (
                        <a
                          href={artifactUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[10.5px] text-[#E6B566] hover:underline mt-0.5"
                        >
                          <ExternalLink className="w-3 h-3 shrink-0" />
                          <span className="truncate">{formatArtifactLabel(artifactUrl)}</span>
                        </a>
                      ) : pillarProof.verified ? (
                        <div className="text-[10px] text-emerald-300 font-mono mt-0.5">
                          ✓ Улика ({pillarProof.hashtag ?? pillarProof.proofType})
                        </div>
                      ) : (
                        <div className="text-[10px] text-amber-300/80 mt-0.5">
                          Улика: <code className="font-mono text-[#E6B566]">{pillarHint.primaryHashtag}</code> или ссылка
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <span
                      className={`text-xs font-bold tabular-nums ${
                        done ? 'text-[#34D399]' : 'text-[#E6B566]'
                      }`}
                    >
                      +30 XP
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomTaskDrafts((prev) => ({
                          ...prev,
                          [pillar.id]: customTask ?? activeTask,
                        }));
                        setArtifactDrafts((prev) => ({
                          ...prev,
                          [pillar.id]: artifactUrl ?? '',
                        }));
                        setExpandedPillarId(isExpanded ? null : pillar.id);
                      }}
                      className="w-6 h-6 rounded bg-[#0B2017] border border-[#5C4018] hover:border-[#C88A3B] text-[#CFE2D7] flex items-center justify-center"
                      title="Настроить вариант, мини-режим или ссылку-улику"
                    >
                      <Link2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {pillarProofHint[pillar.id] && !done && (
                  <div className="mt-2 rounded-md bg-amber-950/60 border border-amber-500/50 px-2.5 py-1.5 text-[11px] text-amber-100 leading-snug">
                    {pillarProofHint[pillar.id]}
                  </div>
                )}

                {isExpanded && (
                  <div className="mt-2.5 pt-2.5 border-t border-[#5C4018] space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {onCyclePillarVariant && (
                        <button
                          type="button"
                          onClick={() => {
                            soundEngine.playClick();
                            onCyclePillarVariant({
                              pillarId: pillar.id,
                              dateKey: todayKey,
                              nextOffset: currentOffset + 1,
                            });
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#0B2017] border border-[#C88A3B]/60 text-[11px] font-semibold text-[#E6B566] hover:border-[#E6B566]"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Другой вариант</span>
                        </button>
                      )}
                      {onTogglePillarMicroMode && (
                        <button
                          type="button"
                          onClick={() => {
                            soundEngine.playClick();
                            onTogglePillarMicroMode({
                              pillarId: pillar.id,
                              dateKey: todayKey,
                              microMode: !isMicro,
                            });
                          }}
                          className={`px-2 py-1 rounded border text-[11px] font-semibold ${
                            isMicro
                              ? 'bg-[#B85A1E] border-[#E6B566] text-[#F4EFE6]'
                              : 'bg-[#0B2017] border-[#5C4018] text-[#CFE2D7] hover:border-[#C88A3B]'
                          }`}
                        >
                          {isMicro ? 'Обычный режим' : 'Мини-шаг (5-15м)'}
                        </button>
                      )}
                    </div>

                    {onUpdateCustomPillarTasks && (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={customTaskDrafts[pillar.id] ?? ''}
                          onChange={(e) =>
                            setCustomTaskDrafts((prev) => ({
                              ...prev,
                              [pillar.id]: e.target.value,
                            }))
                          }
                          placeholder="Свой текст задачи для столпа..."
                          className="flex-1 min-w-0 rounded bg-[#0B2017] border border-[#5C4018] px-2 py-1 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/60 focus:outline-none focus:border-[#E6B566]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const next = { ...(state.customPillarTasks ?? {}) };
                            const val = (customTaskDrafts[pillar.id] ?? '').trim();
                            if (val) next[pillar.id] = val;
                            else delete next[pillar.id];
                            onUpdateCustomPillarTasks(next);
                            soundEngine.playClick();
                          }}
                          className="px-2.5 py-1 rounded bg-[#1B3F30] border border-[#C88A3B] text-[11px] font-semibold text-[#E6B566] shrink-0"
                        >
                          Задать
                        </button>
                      </div>
                    )}

                    {onSavePillarArtifact && (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="url"
                          value={artifactDrafts[pillar.id] ?? ''}
                          onChange={(e) =>
                            setArtifactDrafts((prev) => ({
                              ...prev,
                              [pillar.id]: e.target.value,
                            }))
                          }
                          placeholder="Ссылка-улика (GitHub / YouTube / Drive)..."
                          className="flex-1 min-w-0 rounded bg-[#0B2017] border border-[#5C4018] px-2 py-1 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/60 focus:outline-none focus:border-[#E6B566]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const url = normalizeArtifactUrl(artifactDrafts[pillar.id]);
                            onSavePillarArtifact({
                              pillarId: pillar.id,
                              dateKey: todayKey,
                              url,
                              title: `${pillar.title}: ${activeTask}`,
                              goalRef: pillar.title,
                            });
                            soundEngine.playClick();
                            setExpandedPillarId(null);
                          }}
                          className="px-2.5 py-1 rounded bg-[#C88A3B] text-[#081711] text-[11px] font-bold shrink-0"
                        >
                          Улика
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
