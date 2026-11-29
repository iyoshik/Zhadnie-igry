import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Clapperboard, Cloud, Download, Volume2, VolumeX, X } from 'lucide-react';
import type {
  ActionCategory,
  ActionOutcomeCard,
  AutoDifficultyResult,
  AvatarMode,
  AvatarViewMode,
  BookItem,
  EventLogEntry,
  FoodEntry,
  InventoryItem,
  MoodState,
  PersonalProfile,
  PlayerState,
  ProfessionSkill,
  Quest,
  RelapseCategory,
  RelapseRecord,
  StatKey,
  TabId,
  WorkoutProgramDay,
  WorkoutSessionRecord,
  XpParticle,
} from './types/rpg';
import {
  createInitialState,
  QUEST_GENERATOR_POOL,
  RELAPSE_CATEGORY_META,
  STORAGE_KEY,
} from './data/initialState';
import {
  calculateActionScore,
  calculateFocusAutoC,
  calculateWalkingAutoC,
  getLevelInfo,
  STAT_META,
  validateProofText,
} from './utils/engine';
import { buildCoachRecommendation } from './utils/advisors';
import { getTomorrowLocalDateKey, saveMainStep } from './utils/pillarsCalendar';
import { soundEngine } from './utils/sound';
import { AvatarPedestal } from './components/AvatarPedestal';
import { BroadcastOutcomeCard } from './components/BroadcastOutcomeCard';
import { StartupDriveSyncBanner } from './components/StartupDriveSyncBanner';
import { XpParticles } from './components/XpParticles';
import { DaySeasonTab, type QuestExecutionPayload } from './components/tabs/DaySeasonTab';
import { StatsTreeTab } from './components/tabs/StatsTreeTab';
import { InventoryTab } from './components/tabs/InventoryTab';
import { ProfessionBooksTab } from './components/tabs/ProfessionBooksTab';
import { TrainerFoodTab, type StructuredWorkoutPayload } from './components/tabs/TrainerFoodTab';
import { FinanceTab } from './components/tabs/FinanceTab';
import { GoalsLoreTab } from './components/tabs/GoalsLoreTab';

function formatNow(): string {
  const d = new Date();
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatShortDate(): string {
  const d = new Date();
  return d.toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
  });
}

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Backward-compatible hydration for v1 localStorage and JSON backups.
 * Guarantees new fields (personalProfile, relapseControl, formulaText, etc.) always exist.
 */
function mergeWithBaseState(parsed: Partial<PlayerState>, resetDailyIfNewDay: boolean): PlayerState {
  const base = createInitialState();

  const mergedPersonalProfile: PersonalProfile = {
    pointASummary:
      typeof parsed.personalProfile?.pointASummary === 'string' &&
      parsed.personalProfile.pointASummary.trim().length > 0
        ? parsed.personalProfile.pointASummary
        : base.personalProfile.pointASummary,
    focusMission:
      typeof parsed.personalProfile?.focusMission === 'string' &&
      parsed.personalProfile.focusMission.trim().length > 0
        ? parsed.personalProfile.focusMission
        : base.personalProfile.focusMission,
    constraints:
      Array.isArray(parsed.personalProfile?.constraints) &&
      parsed.personalProfile.constraints.length > 0
        ? parsed.personalProfile.constraints
        : base.personalProfile.constraints,
    priorities:
      Array.isArray(parsed.personalProfile?.priorities) &&
      parsed.personalProfile.priorities.length > 0
        ? parsed.personalProfile.priorities
        : base.personalProfile.priorities,
    interests:
      Array.isArray(parsed.personalProfile?.interests) &&
      parsed.personalProfile.interests.length > 0
        ? parsed.personalProfile.interests
        : base.personalProfile.interests,
    beacons:
      Array.isArray(parsed.personalProfile?.beacons) &&
      parsed.personalProfile.beacons.length > 0
        ? parsed.personalProfile.beacons
        : base.personalProfile.beacons,
  };

  const mergedRelapseControl = {
    ...base.relapseControl,
    ...(parsed.relapseControl ?? {}),
    penaltyMultiplier:
      typeof parsed.relapseControl?.penaltyMultiplier === 'number' &&
      parsed.relapseControl.penaltyMultiplier > 0 &&
      parsed.relapseControl.penaltyMultiplier < 1
        ? parsed.relapseControl.penaltyMultiplier
        : base.relapseControl.penaltyMultiplier,
    history: Array.isArray(parsed.relapseControl?.history)
      ? parsed.relapseControl.history
      : base.relapseControl.history,
  };

  const merged: PlayerState = {
    ...base,
    ...parsed,
    version: Math.max(base.version, typeof parsed.version === 'number' ? parsed.version : 1),
    owner: { ...base.owner, ...parsed.owner },
    personalProfile: mergedPersonalProfile,
    relapseControl: mergedRelapseControl,
    baseStats: { ...base.baseStats, ...parsed.baseStats },
    resources: { ...base.resources, ...parsed.resources },
    benchmarks: { ...base.benchmarks, ...parsed.benchmarks },
    todayCategoryCounts: { ...base.todayCategoryCounts, ...parsed.todayCategoryCounts },
    finance: {
      ...base.finance,
      ...parsed.finance,
      debts: Array.isArray(parsed.finance?.debts) ? parsed.finance.debts : base.finance.debts,
      funds: Array.isArray(parsed.finance?.funds) ? parsed.finance.funds : base.finance.funds,
      quests: Array.isArray(parsed.finance?.quests) ? parsed.finance.quests : base.finance.quests,
    },
    youtube: { ...base.youtube, ...parsed.youtube },
    profession: {
      ...base.profession,
      ...parsed.profession,
      skills: Array.isArray(parsed.profession?.skills)
        ? parsed.profession.skills
        : base.profession.skills,
    },
    quests: Array.isArray(parsed.quests) ? parsed.quests : base.quests,
    thoughts: Array.isArray(parsed.thoughts) ? parsed.thoughts : base.thoughts,
    inventory: Array.isArray(parsed.inventory) ? parsed.inventory : base.inventory,
    books: Array.isArray(parsed.books) ? parsed.books : base.books,
    foodLog: Array.isArray(parsed.foodLog) ? parsed.foodLog : base.foodLog,
    eventLog: Array.isArray(parsed.eventLog) ? parsed.eventLog : base.eventLog,
    lastAutoDifficulty: {
      ...base.lastAutoDifficulty,
      ...(parsed.lastAutoDifficulty ?? {}),
    },
    todayWalkingMinutes:
      typeof parsed.todayWalkingMinutes === 'number' ? parsed.todayWalkingMinutes : 0,
    weightHistory:
      Array.isArray(parsed.weightHistory) && parsed.weightHistory.length > 0
        ? parsed.weightHistory
        : base.weightHistory,
    avatarViewMode:
      parsed.avatarViewMode === 'progress_photo' || parsed.avatarViewMode === 'equipped_photo'
        ? parsed.avatarViewMode
        : 'classic_avatar',
    activeEquippedItemId: parsed.activeEquippedItemId ?? null,
    recordingMode: Boolean(parsed.recordingMode),
    workoutProgram:
      Array.isArray(parsed.workoutProgram) && parsed.workoutProgram.length > 0
        ? parsed.workoutProgram
        : base.workoutProgram,
    workoutHistory: Array.isArray(parsed.workoutHistory) ? parsed.workoutHistory : [],
    lastOutcomeCard: parsed.lastOutcomeCard ?? null,
  };

  if (resetDailyIfNewDay) {
    const today = getTodayIso();
    if (merged.lastActiveDate !== today) {
      merged.lastActiveDate = today;
      merged.todayCategoryCounts = base.todayCategoryCounts;
      merged.todayWalkingMinutes = 0;
      merged.quests = merged.quests.map((q) => ({ ...q, completedToday: false }));
    }
  }

  return merged;
}

function loadInitialStateSafe(): { state: PlayerState; warning: string | null } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { state: createInitialState(), warning: null };
    const parsed = JSON.parse(raw) as Partial<PlayerState>;
    if (!parsed || typeof parsed !== 'object' || !parsed.baseStats || !parsed.owner) {
      return {
        state: createInitialState(),
        warning:
          'Сохранённые данные в localStorage повреждены или неполные. Загружена базовая Точка А — при наличии импортируйте JSON-бэкап.',
      };
    }
    return { state: mergeWithBaseState(parsed, true), warning: null };
  } catch {
    return {
      state: createInitialState(),
      warning:
        'Не удалось прочитать localStorage (возможно, режим инкогнито или ошибка памяти браузера). Сессия работает в оперативной памяти — регулярно сохраняйте JSON-бэкап.',
    };
  }
}

export default function App() {
  const [initialBoot] = useState(loadInitialStateSafe);
  const [state, setState] = useState<PlayerState>(initialBoot.state);
  const [storageWarning, setStorageWarning] = useState<string | null>(initialBoot.warning);
  const [activeTab, setActiveTab] = useState<TabId>('day_season');
  const [particles, setParticles] = useState<XpParticle[]>([]);

  // Sync Web Audio enabled state
  useEffect(() => {
    soundEngine.setEnabled(state.soundEnabled);
  }, [state.soundEnabled]);

  // Autosave to localStorage with explicit user-visible warning on write failure
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      setStorageWarning(
        'Ошибка записи в localStorage (закончилось место или хранилище заблокировано браузером). Прогресс сохранён в памяти текущей вкладки — скачайте JSON-бэкап прямо сейчас.'
      );
    }
  }, [state]);

  const spawnParticle = useCallback(
    (x: number, y: number, text: string, subtext?: string, tone: XpParticle['tone'] = 'gold') => {
      const id = `pt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const clampedX = Math.max(70, Math.min(window.innerWidth - 70, x));
      const clampedY = Math.max(80, Math.min(window.innerHeight - 60, y));
      setParticles((prev) => [...prev, { id, x: clampedX, y: clampedY, text, subtext, tone }]);
      window.setTimeout(() => {
        setParticles((prev) => prev.filter((p) => p.id !== id));
      }, 1200);
    },
    []
  );

  // Core 7-layer action reward applicator (strict Proof-of-Action + factual Auto-C + relapse multiplier)
  const applyScoredAction = useCallback(
    (
      title: string,
      category: ActionCategory,
      baseXp: number,
      coords: { x: number; y: number },
      autoResult: AutoDifficultyResult,
      proofText: string,
      options?: {
        eventType?: EventLogEntry['type'];
        outcomeKind?: ActionOutcomeCard['kind'];
        highlightText?: string;
        beforeAfter?: ActionOutcomeCard['beforeAfter'];
        extraUpdater?: (draft: PlayerState, earnedXp: number) => PlayerState;
      }
    ) => {
      const proofCheck = validateProofText(proofText);
      if (!proofCheck.valid || autoResult.c <= 0 || baseXp <= 0) {
        soundEngine.playError();
        return;
      }

      setState((prev) => {
        const prevLevel = getLevelInfo(prev.totalXp).level;
        const score = calculateActionScore(prev, baseXp, category, autoResult.c);
        if (score.finalXp <= 0) {
          return prev;
        }

        const nextBaseStats = { ...prev.baseStats };
        const statSummaryParts: string[] = [];

        for (const [k, delta] of Object.entries(score.statDeltas) as [StatKey, number][]) {
          nextBaseStats[k] = Math.min(100, Number((nextBaseStats[k] + delta).toFixed(2)));
          statSummaryParts.push(`${STAT_META[k].short} +${delta.toFixed(1)}`);
        }

        const nextTotalXp = prev.totalXp + score.finalXp;
        const nextLevel = getLevelInfo(nextTotalXp).level;

        if (nextLevel > prevLevel) {
          soundEngine.playLevelUp();
          spawnParticle(
            coords.x,
            coords.y - 24,
            `УРОВЕНЬ ${nextLevel}!`,
            `+${score.finalXp} XP`,
            'emerald'
          );
        } else {
          soundEngine.playXpGain();
          spawnParticle(
            coords.x,
            coords.y,
            `+${score.finalXp} XP`,
            statSummaryParts.join(' · '),
            options?.eventType === 'recovery' ? 'emerald' : 'gold'
          );
        }

        const nowLabel = formatNow();
        const outcomeKind: ActionOutcomeCard['kind'] =
          options?.outcomeKind ??
          (options?.eventType === 'recovery'
            ? 'recovery'
            : options?.eventType === 'finance'
              ? 'finance'
              : options?.eventType === 'stat'
                ? 'stat'
                : 'quest');

        const outcomeCard: ActionOutcomeCard = {
          id: `out_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          timestamp: nowLabel,
          kind: outcomeKind,
          title,
          factSummary: `${autoResult.factSummary} · Авто-C ${autoResult.c.toFixed(1)}× (${autoResult.tierLabel})`,
          proofText: proofCheck.trimmed,
          xpDelta: score.finalXp,
          multiplierText: `Множитель ×${score.totalMultiplier}`,
          statDeltas: score.statDeltas,
          highlightText:
            options?.highlightText ??
            (nextLevel > prevLevel
              ? `Новый уровень: Ур. ${prevLevel} → Ур. ${nextLevel}!`
              : undefined),
          beforeAfter: options?.beforeAfter,
        };

        let next: PlayerState = {
          ...prev,
          totalXp: nextTotalXp,
          baseStats: nextBaseStats,
          lastOutcomeCard: outcomeCard,
          lastAutoDifficulty: {
            factSummary: autoResult.factSummary,
            c: autoResult.c,
            tierLabel: autoResult.tierLabel,
            category,
            formulaText: score.formulaText,
          },
          todayCategoryCounts: {
            ...prev.todayCategoryCounts,
            [category]: (prev.todayCategoryCounts[category] ?? 0) + 1,
          },
          resources: {
            hp: Math.min(100, prev.resources.hp + (category === 'yoga_stretch' ? 4 : 1)),
            mana: Math.min(100, prev.resources.mana + (category === 'meditation_thoughts' ? 6 : 1)),
            spirit: Math.min(100, prev.resources.spirit + 2),
          },
          eventLog: [
            {
              id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
              timestamp: nowLabel,
              isoDate: getTodayIso(),
              title,
              detail: `Факт: ${autoResult.factSummary} → Авто-C ${autoResult.c.toFixed(1)}× (${autoResult.tierLabel}) · Множитель ×${score.totalMultiplier}`,
              proofText: proofCheck.trimmed,
              formula: score.formulaText,
              xpDelta: score.finalXp,
              statDeltas: score.statDeltas,
              type: options?.eventType ?? 'quest',
            },
            ...prev.eventLog.slice(0, 249),
          ],
          lastSavedAt: new Date().toISOString(),
        };

        if (options?.extraUpdater) {
          next = options.extraUpdater(next, score.finalXp);
        }
        return next;
      });
    },
    [spawnParticle]
  );

  // Navigation & Global Toggles
  const handleSelectTab = (tab: TabId) => {
    soundEngine.playClick();
    setActiveTab(tab);
  };

  const handleToggleSound = () => {
    setState((prev) => {
      const nextEnabled = !prev.soundEnabled;
      soundEngine.setEnabled(nextEnabled);
      if (nextEnabled) soundEngine.playClick();
      return { ...prev, soundEnabled: nextEnabled, lastSavedAt: new Date().toISOString() };
    });
  };

  const handleSetAvatarMode = (mode: AvatarMode) => {
    soundEngine.playEquip();
    setState((prev) => ({ ...prev, avatarMode: mode, lastSavedAt: new Date().toISOString() }));
  };

  const handleSetAvatarViewMode = (viewMode: AvatarViewMode) => {
    soundEngine.playClick();
    setState((prev) => ({ ...prev, avatarViewMode: viewMode, lastSavedAt: new Date().toISOString() }));
  };

  const handleSelectActiveEquippedItem = (itemId: string) => {
    soundEngine.playClick();
    setState((prev) => ({
      ...prev,
      activeEquippedItemId: itemId,
      avatarMode: 'equipped',
      avatarViewMode: 'equipped_photo',
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleToggleRecordingMode = () => {
    soundEngine.playClick();
    setState((prev) => ({
      ...prev,
      recordingMode: !prev.recordingMode,
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleDismissOutcomeCard = () => {
    soundEngine.playClick();
    setState((prev) => ({ ...prev, lastOutcomeCard: null, lastSavedAt: new Date().toISOString() }));
  };

  const handleToggleGoalPreview = () => {
    soundEngine.playEquip();
    setState((prev) => ({
      ...prev,
      goalPreviewStr75: !prev.goalPreviewStr75,
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleToggleMorale = () => {
    soundEngine.playClick();
    setState((prev) => ({
      ...prev,
      moraleBoostActive: !prev.moraleBoostActive,
      lastSavedAt: new Date().toISOString(),
    }));
  };

  // Day & Season Handlers
  const handleCompleteQuest = (payload: QuestExecutionPayload, coords: { x: number; y: number }) => {
    const { quest, autoResult, proofText, walkingMinutesAdded, strengthExercise, strengthReps } =
      payload;

    if (autoResult.c <= 0 || !validateProofText(proofText).valid) {
      soundEngine.playError();
      return;
    }

    applyScoredAction(quest.title, quest.category, quest.baseXp, coords, autoResult, proofText, {
      eventType: 'quest',
      extraUpdater: (draft) => {
        const nextBenchmarks = { ...draft.benchmarks };
        // Update personal baseline only when strictly positive and above previous baseline
        if (strengthExercise && typeof strengthReps === 'number' && strengthReps > 0) {
          if (strengthExercise === 'pushups' && strengthReps > nextBenchmarks.pushups) {
            nextBenchmarks.pushups = strengthReps;
          } else if (strengthExercise === 'squats' && strengthReps > nextBenchmarks.squats60s) {
            nextBenchmarks.squats60s = strengthReps;
          } else if (strengthExercise === 'pullups' && strengthReps > nextBenchmarks.pullups) {
            nextBenchmarks.pullups = strengthReps;
          }
        }

        return {
          ...draft,
          benchmarks: nextBenchmarks,
          todayWalkingMinutes:
            typeof walkingMinutesAdded === 'number' && walkingMinutesAdded > 0
              ? draft.todayWalkingMinutes + walkingMinutesAdded
              : draft.todayWalkingMinutes,
          quests: draft.quests.map((q) =>
            q.id === quest.id
              ? { ...q, completedCount: q.completedCount + 1, completedToday: true }
              : q
          ),
        };
      },
    });
  };

  const handleLogWalkingSession = (
    minutes: number,
    proofText: string,
    coords: { x: number; y: number }
  ) => {
    const safeMin = Math.round(minutes);
    if (safeMin <= 0 || !validateProofText(proofText).valid) {
      soundEngine.playError();
      return;
    }
    const nextTotal = state.todayWalkingMinutes + safeMin;
    const autoResult = calculateWalkingAutoC(nextTotal);
    applyScoredAction(
      `Ходьба +${safeMin} мин (DEC-8 сумма: ${nextTotal} мин)`,
      'road_3km',
      45,
      coords,
      autoResult,
      proofText,
      {
        eventType: 'quest',
        extraUpdater: (draft) => ({
          ...draft,
          todayWalkingMinutes: draft.todayWalkingMinutes + safeMin,
        }),
      }
    );
  };

  const handleCompleteMeditation = useCallback(
    (durationMinutes: number, proofText: string, coords: { x: number; y: number }) => {
      const safeMin = Math.round(durationMinutes);
      const proofCheck = validateProofText(proofText);
      if (safeMin <= 0 || !proofCheck.valid) {
        soundEngine.playError();
        return;
      }
      const autoResult = calculateFocusAutoC(safeMin);
      const baseXp = safeMin >= 20 ? 60 : safeMin >= 10 ? 40 : 25;
      applyScoredAction(
        `Медитация (${safeMin} мин)`,
        'meditation_thoughts',
        baseXp,
        coords,
        autoResult,
        proofCheck.trimmed,
        {
          eventType: 'thought',
          extraUpdater: (draft, earnedXp) => ({
            ...draft,
            moraleBoostActive: true,
            thoughts: [
              {
                id: `th_med_${Date.now()}`,
                timestamp: formatNow(),
                mood: 'focused',
                text: `[Медитация ${safeMin} мин] ${proofCheck.trimmed}`,
                xpEarned: earnedXp,
              },
              ...draft.thoughts.slice(0, 29),
            ],
          }),
        }
      );
    },
    [applyScoredAction]
  );

  // Anti-Relapse & Focus Control Handlers (NEVER wipes accumulated XP or Chronicle!)
  const handleLogRelapse = (payload: {
    category: RelapseCategory;
    whatHappened: string;
    whatLost: string;
    recoveryQuest: string;
  }) => {
    const happened = validateProofText(payload.whatHappened, 12);
    const lost = validateProofText(payload.whatLost, 6);
    const quest = validateProofText(payload.recoveryQuest, 12);
    if (!happened.valid || !lost.valid || !quest.valid) {
      soundEngine.playError();
      return;
    }

    soundEngine.playError();
    const categoryLabel = RELAPSE_CATEGORY_META[payload.category].label;
    const record: RelapseRecord = {
      id: `rel_${Date.now()}`,
      timestamp: formatNow(),
      isoDate: getTodayIso(),
      category: payload.category,
      categoryLabel,
      whatHappened: happened.trimmed,
      whatLost: lost.trimmed,
      recoveryQuest: quest.trimmed,
      resolved: false,
    };

    setState((prev) => ({
      ...prev,
      // Honest penalty: reset active streak & morale boost, activate 0.75x debuff, KEEP ALL totalXp & history!
      streakDays: 0,
      moraleBoostActive: false,
      resources: {
        ...prev.resources,
        mana: Math.max(15, prev.resources.mana - 15),
        spirit: Math.max(20, prev.resources.spirit - 12),
      },
      relapseControl: {
        ...prev.relapseControl,
        debuffActive: true,
        penaltyMultiplier: 0.75,
        activeRelapseId: record.id,
        cleanDaysStreak: 0,
        totalRelapsesCount: prev.relapseControl.totalRelapsesCount + 1,
        history: [record, ...prev.relapseControl.history.slice(0, 49)],
      },
      lastOutcomeCard: {
        id: `out_rel_${Date.now()}`,
        timestamp: record.timestamp,
        kind: 'relapse',
        title: `Честная фиксация срыва: ${categoryLabel}`,
        factSummary: `Потери: ${lost.trimmed} · Накопленный XP (${prev.totalXp}) и Хроника сохранены`,
        proofText: happened.trimmed,
        xpDelta: 0,
        multiplierText: 'Дебафф 0.75× до закрытия Квеста возврата',
        highlightText: `Квест возврата: ${quest.trimmed}`,
      },
      eventLog: [
        {
          id: `ev_rel_${Date.now()}`,
          timestamp: record.timestamp,
          isoDate: record.isoDate,
          title: `Срыв зафиксирован: ${categoryLabel}`,
          detail: `Потеряно: ${lost.trimmed} · Серия сброшена до 0, активен дебафф 0.75× (накопленный XP и история сохранены). Квест возврата: ${quest.trimmed}`,
          proofText: happened.trimmed,
          type: 'relapse',
        },
        ...prev.eventLog.slice(0, 249),
      ],
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleResolveRecoveryQuest = (recoveryProof: string, coords: { x: number; y: number }) => {
    const proofCheck = validateProofText(recoveryProof);
    if (!proofCheck.valid || !state.relapseControl.debuffActive) {
      soundEngine.playError();
      return;
    }

    const activeRelapse = state.relapseControl.history.find(
      (r) => r.id === state.relapseControl.activeRelapseId
    );
    const title = activeRelapse
      ? `Квест возврата закрыт (${activeRelapse.categoryLabel})`
      : 'Квест возврата закрыт · Дебафф снят';

    applyScoredAction(
      title,
      'meditation_thoughts',
      45,
      coords,
      { c: 1.0, tierLabel: 'Возврат в строй', factSummary: 'Выполнен Квест возврата' },
      proofCheck.trimmed,
      {
        eventType: 'recovery',
        extraUpdater: (draft) => {
          const nowStr = formatNow();
          return {
            ...draft,
            streakDays: Math.max(1, draft.streakDays),
            resources: {
              ...draft.resources,
              mana: Math.min(100, draft.resources.mana + 12),
              spirit: Math.min(100, draft.resources.spirit + 12),
            },
            relapseControl: {
              ...draft.relapseControl,
              debuffActive: false,
              activeRelapseId: null,
              cleanDaysStreak: draft.relapseControl.cleanDaysStreak + 1,
              lastCleanDayDate: getTodayIso(),
              history: draft.relapseControl.history.map((item) =>
                item.id === draft.relapseControl.activeRelapseId
                  ? {
                      ...item,
                      resolved: true,
                      resolvedAt: nowStr,
                      recoveryProof: proofCheck.trimmed,
                    }
                  : item
              ),
            },
          };
        },
      }
    );
  };

  const handleLogCleanDay = (cleanDayProof: string, coords: { x: number; y: number }) => {
    const proofCheck = validateProofText(cleanDayProof);
    const todayIso = getTodayIso();
    if (
      !proofCheck.valid ||
      state.relapseControl.debuffActive ||
      state.relapseControl.lastCleanDayDate === todayIso
    ) {
      soundEngine.playError();
      return;
    }

    applyScoredAction(
      `Чистый день без срывов (#${state.relapseControl.cleanDaysStreak + 1})`,
      'meditation_thoughts',
      40,
      coords,
      { c: 1.0, tierLabel: 'Чистый контур', factSummary: 'День без срывов и залипания' },
      proofCheck.trimmed,
      {
        eventType: 'recovery',
        extraUpdater: (draft) => ({
          ...draft,
          relapseControl: {
            ...draft.relapseControl,
            cleanDaysStreak: draft.relapseControl.cleanDaysStreak + 1,
            lastCleanDayDate: todayIso,
          },
        }),
      }
    );
  };

  const handleGenerateQuest = () => {
    soundEngine.playClick();
    setState((prev) => {
      const existingTitles = new Set(prev.quests.map((q) => q.title));
      const candidates = QUEST_GENERATOR_POOL.filter((t) => !existingTitles.has(t.title));
      const pool = candidates.length > 0 ? candidates : QUEST_GENERATOR_POOL;
      const picked = pool[Math.floor(Math.random() * pool.length)];
      const newQuest: Quest = {
        id: `q_gen_${Date.now()}`,
        title: picked.title,
        subtitle: picked.subtitle,
        category: picked.category,
        baseXp: picked.baseXp,
        completedCount: 0,
        completedToday: false,
        isDaily: false,
        tag: picked.tag,
      };
      return {
        ...prev,
        quests: [newQuest, ...prev.quests],
        eventLog: [
          {
            id: `ev_${Date.now()}`,
            timestamp: formatNow(),
            isoDate: getTodayIso(),
            title: 'Сгенерирован новый квест',
            detail: picked.title,
            type: 'system',
          },
          ...prev.eventLog.slice(0, 249),
        ],
        lastSavedAt: new Date().toISOString(),
      };
    });
  };

  const handleAddCustomQuest = (title: string, category: ActionCategory, baseXp: number) => {
    soundEngine.playClick();
    const q: Quest = {
      id: `q_custom_${Date.now()}`,
      title,
      subtitle: 'Пользовательский квест · Авто-C по факту',
      category,
      baseXp,
      completedCount: 0,
      completedToday: false,
      isDaily: false,
      tag: 'Свой квест',
    };
    setState((prev) => ({
      ...prev,
      quests: [q, ...prev.quests],
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleAddThought = (mood: MoodState, text: string, coords: { x: number; y: number }) => {
    const proofCheck = validateProofText(text);
    if (!proofCheck.valid) {
      soundEngine.playError();
      return;
    }
    const autoResult = calculateFocusAutoC(20);
    applyScoredAction(
      'Лог мысли и состояния',
      'meditation_thoughts',
      35,
      coords,
      autoResult,
      proofCheck.trimmed,
      {
        eventType: 'thought',
        extraUpdater: (draft, earnedXp) => ({
          ...draft,
          moraleBoostActive:
            mood === 'elevated' || mood === 'focused' ? true : draft.moraleBoostActive,
          thoughts: [
            {
              id: `th_${Date.now()}`,
              timestamp: formatNow(),
              mood,
              text: proofCheck.trimmed,
              xpEarned: earnedXp,
            },
            ...draft.thoughts.slice(0, 29),
          ],
        }),
      }
    );
  };

  const handleAdvanceDay = () => {
    soundEngine.playLevelUp();
    setState((prev) => {
      const nextStreak = prev.relapseControl.debuffActive ? 0 : prev.streakDays + 1;
      return {
        ...prev,
        streakDays: nextStreak,
        todayWalkingMinutes: 0,
        todayCategoryCounts: createInitialState().todayCategoryCounts,
        quests: prev.quests.map((q) => ({ ...q, completedToday: false })),
        eventLog: [
          {
            id: `ev_${Date.now()}`,
            timestamp: formatNow(),
            isoDate: getTodayIso(),
            title: prev.relapseControl.debuffActive
              ? 'Новый день (активен дебафф срыва)'
              : `Новый игровой день · Серия ${nextStreak}`,
            detail: prev.relapseControl.debuffActive
              ? 'Дневные счётчики сброшены, но серия не растёт, пока не закрыт активный Квест возврата.'
              : 'Дневные счётчики анти-накрутки и ходьбы (DEC-8) сброшены, бонус серийности увеличен.',
            type: 'system',
          },
          ...prev.eventLog.slice(0, 249),
        ],
        lastSavedAt: new Date().toISOString(),
      };
    });
  };

  // Inventory Handlers
  const handleToggleEquip = (itemId: string) => {
    soundEngine.playEquip();
    setState((prev) => {
      const target = prev.inventory.find((it) => it.id === itemId);
      const willEquip = target ? !target.equipped : false;
      const nextInventory = prev.inventory.map((it) =>
        it.id === itemId ? { ...it, equipped: !it.equipped } : it
      );
      const nextEquipped = nextInventory.filter((it) => it.owned && it.equipped);
      const nextActiveEquippedId = willEquip
        ? itemId
        : prev.activeEquippedItemId === itemId
          ? (nextEquipped[0]?.id ?? null)
          : (prev.activeEquippedItemId ?? nextEquipped[0]?.id ?? null);

      return {
        ...prev,
        inventory: nextInventory,
        activeEquippedItemId: nextActiveEquippedId,
        avatarMode: willEquip ? 'equipped' : nextEquipped.length > 0 ? prev.avatarMode : 'starter',
        avatarViewMode:
          willEquip && target?.photoDataUrl
            ? 'equipped_photo'
            : willEquip
              ? 'classic_avatar'
              : prev.avatarViewMode,
        lastSavedAt: new Date().toISOString(),
      };
    });
  };

  const handleUnlockItem = (itemId: string) => {
    soundEngine.playLevelUp();
    setState((prev) => {
      const target = prev.inventory.find((i) => i.id === itemId);
      return {
        ...prev,
        inventory: prev.inventory.map((it) =>
          it.id === itemId ? { ...it, owned: true, equipped: true } : it
        ),
        activeEquippedItemId: itemId,
        avatarViewMode: 'equipped_photo',
        eventLog: [
          {
            id: `ev_${Date.now()}`,
            timestamp: formatNow(),
            isoDate: getTodayIso(),
            title: `Получена экипировка: ${target?.name ?? 'Предмет'}`,
            detail: 'Предмет добавлен в арсенал и автоматически экипирован.',
            type: 'item',
          },
          ...prev.eventLog.slice(0, 249),
        ],
        lastSavedAt: new Date().toISOString(),
      };
    });
  };

  const handleAddScannedItem = (item: InventoryItem, coords: { x: number; y: number }) => {
    soundEngine.playLevelUp();
    spawnParticle(coords.x, coords.y, 'ВЕЩЬ ДОБАВЛЕНА', item.name, 'sky');
    setState((prev) => ({
      ...prev,
      inventory: [item, ...prev.inventory],
      activeEquippedItemId: item.equipped ? item.id : prev.activeEquippedItemId,
      avatarViewMode: item.equipped ? 'equipped_photo' : prev.avatarViewMode,
      eventLog: [
        {
          id: `ev_${Date.now()}`,
          timestamp: formatNow(),
          isoDate: getTodayIso(),
          title: `Gemini Vision: ${item.name}`,
          detail: `Цвет: ${item.colorName} · Предмет надет, статы пересчитаны.`,
          type: 'item',
        },
        ...prev.eventLog.slice(0, 249),
      ],
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleSetItemPhoto = (itemId: string, photoDataUrl: string | undefined) => {
    soundEngine.playEquip();
    setState((prev) => {
      const target = prev.inventory.find((it) => it.id === itemId);
      return {
        ...prev,
        inventory: prev.inventory.map((it) =>
          it.id === itemId ? { ...it, photoDataUrl } : it
        ),
        activeEquippedItemId:
          photoDataUrl && target?.equipped ? itemId : prev.activeEquippedItemId,
        eventLog: target
          ? [
              {
                id: `ev_photo_${Date.now()}`,
                timestamp: formatNow(),
                isoDate: getTodayIso(),
                title: photoDataUrl
                  ? `Фото вещи добавлено: ${target.name}`
                  : `Фото вещи удалено: ${target.name}`,
                detail: photoDataUrl
                  ? 'Реальное фото привязано к предмету и отображается в центральном блоке при надевании.'
                  : 'Фото удалено; центральный блок честно покажет отсутствие фото.',
                type: 'item',
              },
              ...prev.eventLog.slice(0, 249),
            ]
          : prev.eventLog,
        lastSavedAt: new Date().toISOString(),
      };
    });
  };

  const handleQuickAddProgressPhoto = (photoDataUrl: string) => {
    soundEngine.playXpGain();
    const todayLabel = formatShortDate();
    const nowLabel = formatNow();
    setState((prev) => {
      const existingIdx = prev.weightHistory.findIndex((w) => w.date === todayLabel);
      const nextHistory = [...prev.weightHistory];
      if (existingIdx >= 0) {
        nextHistory[existingIdx] = {
          ...nextHistory[existingIdx],
          weightKg: Number(prev.owner.weightKg.toFixed(1)),
          photoDataUrl,
        };
      } else {
        nextHistory.push({
          id: `wh_${Date.now()}`,
          date: todayLabel,
          weightKg: Number(prev.owner.weightKg.toFixed(1)),
          note: 'Фото прогресса из центрального блока',
          photoDataUrl,
        });
      }
      return {
        ...prev,
        avatarViewMode: 'progress_photo',
        weightHistory: nextHistory.slice(-30),
        eventLog: [
          {
            id: `ev_prog_${Date.now()}`,
            timestamp: nowLabel,
            isoDate: getTodayIso(),
            title: `Фото прогресса добавлено (${todayLabel} · ${prev.owner.weightKg.toFixed(1)} кг)`,
            detail: 'Реальное фото формы сохранено в историю замеров и отображается в блоке «Реальная форма и замеры».',
            type: 'stat',
          },
          ...prev.eventLog.slice(0, 249),
        ],
        lastSavedAt: new Date().toISOString(),
      };
    });
  };

  // Profession & Books Handlers (Proof-of-Action enforced)
  const handleTrainSkill = (
    skill: ProfessionSkill,
    minutes: number,
    proofText: string,
    coords: { x: number; y: number }
  ) => {
    const safeMin = Math.round(minutes);
    const proofCheck = validateProofText(proofText);
    if (safeMin <= 0 || !proofCheck.valid) {
      soundEngine.playError();
      return;
    }

    const autoResult = calculateFocusAutoC(safeMin);
    applyScoredAction(
      `Навык профессии: ${skill.name} (${safeMin} мин)`,
      skill.category,
      45,
      coords,
      autoResult,
      proofCheck.trimmed,
      {
        eventType: 'quest',
        extraUpdater: (draft, earnedXp) => ({
          ...draft,
          profession: {
            ...draft.profession,
            skills: draft.profession.skills.map((s) => {
              if (s.id !== skill.id) return s;
              let xp = s.xp + Math.max(12, Math.round(earnedXp * 0.65));
              let level = s.level;
              let maxXp = s.maxXp;
              while (xp >= maxXp) {
                xp -= maxXp;
                level += 1;
                maxXp = Math.round(maxXp * 1.25);
              }
              return { ...s, xp, level, maxXp };
            }),
          },
        }),
      }
    );
  };

  const handleUpdateBookProgress = (
    bookId: string,
    progress: number,
    proofText: string,
    coords: { x: number; y: number }
  ) => {
    const target = state.books.find((b) => b.id === bookId);
    const proofCheck = validateProofText(proofText);
    if (!target || !proofCheck.valid || progress <= 0) {
      soundEngine.playError();
      return;
    }

    const delta = Math.max(5, progress - target.progress);
    const autoResult = calculateFocusAutoC(Math.min(90, delta * 2));
    applyScoredAction(
      `Чтение: ${target.title} (${target.progress}% → ${progress}%)`,
      'english',
      25,
      coords,
      autoResult,
      proofCheck.trimmed,
      {
        eventType: 'quest',
        extraUpdater: (draft) => ({
          ...draft,
          books: draft.books.map((b) =>
            b.id === bookId
              ? { ...b, progress, completed: progress >= 100 ? true : b.completed, takeaway: proofCheck.trimmed }
              : b
          ),
        }),
      }
    );
  };

  const handleToggleBookCompleted = (
    bookId: string,
    proofText: string,
    coords: { x: number; y: number }
  ) => {
    const target = state.books.find((b) => b.id === bookId);
    if (!target) return;
    if (!target.completed) {
      const proofCheck = validateProofText(proofText);
      if (!proofCheck.valid) {
        soundEngine.playError();
        return;
      }
      const autoResult = calculateFocusAutoC(60);
      applyScoredAction(
        `Изучено: ${target.title}`,
        'english',
        70,
        coords,
        autoResult,
        proofCheck.trimmed,
        {
          eventType: 'quest',
          extraUpdater: (draft) => ({
            ...draft,
            books: draft.books.map((b) =>
              b.id === bookId
                ? { ...b, completed: true, progress: 100, takeaway: proofCheck.trimmed }
                : b
            ),
          }),
        }
      );
    } else {
      soundEngine.playClick();
      setState((prev) => ({
        ...prev,
        books: prev.books.map((b) =>
          b.id === bookId ? { ...b, completed: false, progress: 80 } : b
        ),
        lastSavedAt: new Date().toISOString(),
      }));
    }
  };

  const handleAddBook = (book: Omit<BookItem, 'id' | 'progress' | 'completed'>) => {
    soundEngine.playClick();
    setState((prev) => ({
      ...prev,
      books: [
        {
          ...book,
          id: `bk_${Date.now()}`,
          progress: 0,
          completed: false,
        },
        ...prev.books,
      ],
      lastSavedAt: new Date().toISOString(),
    }));
  };

  // Trainer & Food Handlers (Proof-of-Action enforced)
  const handleRecordWeightMeasurement = (
    weightKg: number,
    caloriesToday: number,
    note: string,
    photoDataUrl: string | undefined,
    coords: { x: number; y: number }
  ) => {
    const noteCheck = validateProofText(note);
    if (!noteCheck.valid) {
      soundEngine.playError();
      return;
    }

    soundEngine.playXpGain();
    spawnParticle(
      coords.x,
      coords.y,
      `${weightKg.toFixed(1)} кг`,
      photoDataUrl ? 'Замер + фото прогресса сохранены' : 'Замер сохранён в график',
      'emerald'
    );
    const todayLabel = formatShortDate();
    const nowLabel = formatNow();
    setState((prev) => {
      const existingIdx = prev.weightHistory.findIndex((w) => w.date === todayLabel);
      const prevEntry = existingIdx >= 0 ? prev.weightHistory[existingIdx] : undefined;
      const nextHistory = [...prev.weightHistory];
      const entry = {
        id: `wh_${Date.now()}`,
        date: todayLabel,
        weightKg: Number(weightKg.toFixed(1)),
        caloriesLogged: caloriesToday > 0 ? caloriesToday : undefined,
        note: noteCheck.trimmed,
        photoDataUrl: photoDataUrl ?? prevEntry?.photoDataUrl,
      };
      if (existingIdx >= 0) {
        nextHistory[existingIdx] = entry;
      } else {
        nextHistory.push(entry);
      }

      const deltaFromStart = Number((weightKg - 75.3).toFixed(1));
      const sign = deltaFromStart > 0 ? '+' : '';

      return {
        ...prev,
        owner: {
          ...prev.owner,
          weightKg: Number(weightKg.toFixed(1)),
        },
        weightHistory: nextHistory.slice(-30),
        lastOutcomeCard: {
          id: `out_w_${Date.now()}`,
          timestamp: nowLabel,
          kind: 'stat',
          title: `Замер тела: ${weightKg.toFixed(1)} кг`,
          factSummary: `От Точки А (75.3 кг): ${sign}${deltaFromStart} кг${
            caloriesToday > 0 ? ` · КБЖУ ${caloriesToday} ккал` : ''
          }${entry.photoDataUrl ? ' · Фото прогресса прикреплено' : ''}`,
          proofText: noteCheck.trimmed,
          xpDelta: 0,
          highlightText: entry.photoDataUrl
            ? 'Фото прогресса добавлено в галерею и отображается в блоке «Реальная форма и замеры».'
            : 'Реальные замеры и график веса обновлены.',
        },
        eventLog: [
          {
            id: `ev_${Date.now()}`,
            timestamp: nowLabel,
            isoDate: getTodayIso(),
            title: `Замер веса: ${weightKg.toFixed(1)} кг`,
            detail:
              caloriesToday > 0
                ? `Зафиксировано с КБЖУ ${caloriesToday} ккал${entry.photoDataUrl ? ' и фото прогресса.' : '.'}`
                : entry.photoDataUrl
                  ? 'Добавлено в график веса и галерею фото прогресса.'
                  : 'Добавлено в историю графика веса.',
            proofText: noteCheck.trimmed,
            type: 'stat',
          },
          ...prev.eventLog.slice(0, 249),
        ],
        lastSavedAt: new Date().toISOString(),
      };
    });
  };

  const handleDeleteWeightPhoto = (measurementId: string) => {
    soundEngine.playClick();
    setState((prev) => ({
      ...prev,
      weightHistory: prev.weightHistory.map((m) =>
        m.id === measurementId ? { ...m, photoDataUrl: undefined } : m
      ),
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleUpdateWorkoutProgram = (program: WorkoutProgramDay[]) => {
    soundEngine.playClick();
    setState((prev) => ({
      ...prev,
      workoutProgram: program,
      eventLog: [
        {
          id: `ev_wp_${Date.now()}`,
          timestamp: formatNow(),
          isoDate: getTodayIso(),
          title: 'Личный тренер: обновлена программа тренировок',
          detail: `Дней в программе: ${program.length}. Изменения сохранены локально.`,
          type: 'system',
        },
        ...prev.eventLog.slice(0, 249),
      ],
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleUpdateBenchmark = (
    field: 'pullups' | 'pushups' | 'squats60s',
    delta: number,
    proofText: string,
    coords: { x: number; y: number }
  ) => {
    if (delta > 0) {
      const proofCheck = validateProofText(proofText);
      if (!proofCheck.valid) {
        soundEngine.playError();
        return;
      }
      const nextVal = state.benchmarks[field] + delta;
      applyScoredAction(
        field === 'pullups'
          ? `Рекорд в подтягиваниях (→ ${nextVal})`
          : field === 'pushups'
            ? `Рекорд в отжиманиях (→ ${nextVal})`
            : `Рекорд в приседаниях за 60с (→ ${nextVal})`,
        'strength_workout',
        field === 'pullups' ? 50 : 25,
        coords,
        {
          c: 2.0,
          tierLabel: 'Предел · Личный рекорд',
          factSummary: `Новый личный рекорд базы: ${nextVal}`,
          isRecord: true,
        },
        proofCheck.trimmed,
        {
          eventType: 'stat',
          outcomeKind: 'workout',
          extraUpdater: (draft) => ({
            ...draft,
            benchmarks: {
              ...draft.benchmarks,
              [field]: Math.max(0, draft.benchmarks[field] + delta),
            },
          }),
        }
      );
    } else {
      soundEngine.playClick();
      setState((prev) => ({
        ...prev,
        benchmarks: {
          ...prev.benchmarks,
          [field]: Math.max(0, prev.benchmarks[field] + delta),
        },
        lastSavedAt: new Date().toISOString(),
      }));
    }
  };

  const handleLogStructuredWorkout = (
    payload: StructuredWorkoutPayload,
    coords: { x: number; y: number }
  ) => {
    const safeMin = Math.round(payload.actualMinutes);
    const actualCheck = validateProofText(payload.actualSummary, 8);
    const proofCheck = validateProofText(payload.proofText);
    if (safeMin <= 0 || !actualCheck.valid || !proofCheck.valid) {
      soundEngine.playError();
      return;
    }

    const { programDay, missedDetails, feeling } = payload;
    const autoResult =
      programDay.category === 'road_3km'
        ? calculateWalkingAutoC(state.todayWalkingMinutes + safeMin)
        : calculateFocusAutoC(safeMin);

    const coachRec = buildCoachRecommendation({
      programDay,
      actualMinutes: safeMin,
      missedDetails,
      feeling,
      sleepHours: state.owner.sleepHours,
      relapseDebuff: state.relapseControl.debuffActive,
      pullupsBenchmark: state.benchmarks.pullups,
    });

    const plannedSummary = programDay.exercises
      .map((ex) => `${ex.name}: ${ex.targetSets}×${ex.targetReps}`)
      .join('; ');

    const fullProof = missedDetails.trim()
      ? `${proofCheck.trimmed} | Факт: ${actualCheck.trimmed} | Недоделка: ${missedDetails.trim()}`
      : `${proofCheck.trimmed} | Факт: ${actualCheck.trimmed}`;

    applyScoredAction(
      `Тренировка: ${programDay.title} (${safeMin} мин)`,
      programDay.category,
      programDay.baseXp,
      coords,
      autoResult,
      fullProof,
      {
        eventType: 'quest',
        outcomeKind: 'workout',
        highlightText: `Тренер: ${coachRec.headline} — ${coachRec.nextStep}`,
        extraUpdater: (draft, earnedXp) => {
          const record: WorkoutSessionRecord = {
            id: `ws_${Date.now()}`,
            timestamp: formatNow(),
            isoDate: getTodayIso(),
            programId: programDay.id,
            programTitle: programDay.title,
            plannedSummary,
            actualMinutes: safeMin,
            actualSummary: actualCheck.trimmed,
            missedDetails: missedDetails.trim(),
            feeling,
            proofText: proofCheck.trimmed,
            xpEarned: earnedXp,
            coachRecommendation: `${coachRec.headline}. ${coachRec.nextStep}`,
          };

          return {
            ...draft,
            todayWalkingMinutes:
              programDay.category === 'road_3km'
                ? draft.todayWalkingMinutes + safeMin
                : draft.todayWalkingMinutes,
            workoutHistory: [record, ...draft.workoutHistory.slice(0, 49)],
          };
        },
      }
    );
  };

  const handleAddFood = (
    entry: Omit<FoodEntry, 'id' | 'timestamp'>,
    coords: { x: number; y: number }
  ) => {
    soundEngine.playXpGain();
    spawnParticle(
      coords.x,
      coords.y,
      `+${entry.calories} ккал`,
      `Белок +${entry.protein} г`,
      'emerald'
    );
    setState((prev) => ({
      ...prev,
      foodLog: [
        {
          ...entry,
          id: `fd_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          timestamp: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }),
        },
        ...prev.foodLog,
      ],
      eventLog: [
        {
          id: `ev_${Date.now()}`,
          timestamp: formatNow(),
          isoDate: getTodayIso(),
          title: `Питание: ${entry.name}`,
          detail: `${entry.calories} ккал · Б ${entry.protein}г · Ж ${entry.fat}г · У ${entry.carbs}г`,
          type: 'food',
        },
        ...prev.eventLog.slice(0, 249),
      ],
      lastSavedAt: new Date().toISOString(),
    }));
  };

  // Finance Handlers (Proof-of-Action enforced)
  const handleAdjustCash = (deltaUah: number, note: string, proofText: string) => {
    const proofCheck = validateProofText(proofText);
    if (deltaUah === 0 || !proofCheck.valid) {
      soundEngine.playError();
      return;
    }
    soundEngine.playClick();
    setState((prev) => ({
      ...prev,
      finance: {
        ...prev.finance,
        cashUah: Math.max(0, prev.finance.cashUah + deltaUah),
      },
      eventLog: [
        {
          id: `ev_${Date.now()}`,
          timestamp: formatNow(),
          isoDate: getTodayIso(),
          title: note,
          detail: `Баланс на руках обновлён (${Math.max(0, prev.finance.cashUah + deltaUah)} грн).`,
          proofText: proofCheck.trimmed,
          type: 'finance',
        },
        ...prev.eventLog.slice(0, 249),
      ],
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handlePayDebt = (
    debtId: string,
    amountUah: number,
    proofText: string,
    coords: { x: number; y: number }
  ) => {
    const target = state.finance.debts.find((d) => d.id === debtId);
    const proofCheck = validateProofText(proofText);
    if (!target || target.remaining <= 0 || amountUah <= 0 || !proofCheck.valid) {
      soundEngine.playError();
      return;
    }
    const paid = Math.min(Math.round(amountUah), target.remaining);
    applyScoredAction(
      `Урон Боссу «Чистый ноль»: ${target.creditor} (−${paid} грн)`,
      'sales_finance',
      Math.max(25, Math.round(paid / 8)),
      coords,
      {
        c: paid >= target.remaining ? 1.5 : 1.0,
        tierLabel: paid >= target.remaining ? 'Вызов' : 'База',
        factSummary: `Погашено ${paid} грн`,
      },
      proofCheck.trimmed,
      {
        eventType: 'finance',
        extraUpdater: (draft) => {
          const nextDebts = draft.finance.debts.map((d) =>
            d.id === debtId ? { ...d, remaining: Math.max(0, d.remaining - paid) } : d
          );
          const allPaid = nextDebts.every((d) => d.remaining === 0);
          return {
            ...draft,
            finance: {
              ...draft.finance,
              debts: nextDebts,
              quests: draft.finance.quests.map((q) =>
                q.id === 'fq_zero_boss' && allPaid ? { ...q, completed: true } : q
              ),
            },
          };
        },
      }
    );
  };

  const handleAddIncomeUsd = (
    amountUsd: number,
    proofText: string,
    coords: { x: number; y: number }
  ) => {
    const safeUsd = Math.round(amountUsd);
    const proofCheck = validateProofText(proofText);
    if (safeUsd <= 0 || !proofCheck.valid) {
      soundEngine.playError();
      return;
    }
    applyScoredAction(
      `Доход AI-разработчика: +$${safeUsd}`,
      'sales_finance',
      Math.min(120, Math.max(30, Math.round(safeUsd * 0.6))),
      coords,
      {
        c: safeUsd >= 200 ? 1.5 : 1.0,
        tierLabel: safeUsd >= 200 ? 'Вызов' : 'База',
        factSummary: `Доход +$${safeUsd}`,
      },
      proofCheck.trimmed,
      {
        eventType: 'finance',
        extraUpdater: (draft) => ({
          ...draft,
          finance: {
            ...draft.finance,
            monthlyIncomeUsd: draft.finance.monthlyIncomeUsd + safeUsd,
          },
        }),
      }
    );
  };

  const handleDepositFund = (
    fundId: string,
    amountUah: number,
    proofText: string,
    coords: { x: number; y: number }
  ) => {
    const safeAmt = Math.round(amountUah);
    const proofCheck = validateProofText(proofText);
    if (safeAmt <= 0 || !proofCheck.valid) {
      soundEngine.playError();
      return;
    }
    const fund = state.finance.funds.find((f) => f.id === fundId);
    applyScoredAction(
      `Пополнение фонда: ${fund?.name ?? 'Фонд'} (+${safeAmt} грн)`,
      'sales_finance',
      35,
      coords,
      { c: 1.0, tierLabel: 'База', factSummary: `Взнос ${safeAmt} грн` },
      proofCheck.trimmed,
      {
        eventType: 'finance',
        extraUpdater: (draft) => ({
          ...draft,
          finance: {
            ...draft.finance,
            funds: draft.finance.funds.map((f) =>
              f.id === fundId ? { ...f, saved: f.saved + safeAmt } : f
            ),
          },
        }),
      }
    );
  };

  const handleCompleteFinanceQuest = (
    questId: string,
    proofText: string,
    coords: { x: number; y: number }
  ) => {
    const fq = state.finance.quests.find((q) => q.id === questId);
    const proofCheck = validateProofText(proofText);
    if (!fq || fq.completed || !proofCheck.valid) {
      soundEngine.playError();
      return;
    }
    applyScoredAction(
      fq.title,
      'sales_finance',
      fq.baseXp,
      coords,
      { c: 1.5, tierLabel: 'Вызов', factSummary: 'Финансовый квест' },
      proofCheck.trimmed,
      {
        eventType: 'finance',
        extraUpdater: (draft) => ({
          ...draft,
          finance: {
            ...draft.finance,
            quests: draft.finance.quests.map((q) =>
              q.id === questId ? { ...q, completed: true } : q
            ),
          },
        }),
      }
    );
  };

  // Goals, Personal Profile & Backup Handlers
  const handleUpdatePersonalProfile = (profile: PersonalProfile) => {
    soundEngine.playClick();
    setState((prev) => ({
      ...prev,
      personalProfile: profile,
      eventLog: [
        {
          id: `ev_${Date.now()}`,
          timestamp: formatNow(),
          isoDate: getTodayIso(),
          title: 'Обновлён личный профиль и маяки 2027–2028',
          detail: `Приоритетов: ${profile.priorities.length} · Ограничений: ${profile.constraints.length} · Маяков: ${profile.beacons.length}`,
          type: 'system',
        },
        ...prev.eventLog.slice(0, 249),
      ],
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleToggleBlackoutMode = () => {
    soundEngine.playClick();
    setState((prev) => ({
      ...prev,
      owner: { ...prev.owner, blackoutMode: !prev.owner.blackoutMode },
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleToggleMainStep = (payload: {
    text: string;
    completed: boolean;
    dateKey: string;
    coords?: { x: number; y: number };
  }) => {
    if (payload.completed) {
      const coords = payload.coords ?? {
        x: typeof window !== 'undefined' ? window.innerWidth / 2 : 240,
        y: typeof window !== 'undefined' ? window.innerHeight / 3 : 240,
      };
      const proofText = `Выполнен главный шаг дня (${payload.dateKey}): ${payload.text}`;

      applyScoredAction(
        `Главный шаг дня закрыт: ${payload.text}`,
        'sales_finance',
        50,
        coords,
        {
          c: 1.2,
          tierLabel: 'Приоритет',
          factSummary: payload.text,
        },
        proofText,
        {
          eventType: 'pillar_completion',
          outcomeKind: 'quest',
          highlightText: 'Главный шаг дня (Деньги / Продукт) выполнен · Приоритет 1.2×',
        }
      );
      return;
    }

    setState((prev) => ({
      ...prev,
      eventLog: [
        {
          id: `ev_main_step_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          timestamp: formatNow(),
          isoDate: payload.dateKey || getTodayIso(),
          title: 'Снята отметка Главного шага дня',
          detail: payload.text,
          type: 'pillar_completion',
        },
        ...prev.eventLog.slice(0, 249),
      ],
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleCompleteBlackoutAction = (payload: {
    title: string;
    category: 'road_3km' | 'youtube' | 'strength_workout';
    coords?: { x: number; y: number };
  }) => {
    const coords = payload.coords ?? {
      x: typeof window !== 'undefined' ? window.innerWidth / 2 : 240,
      y: typeof window !== 'undefined' ? window.innerHeight / 3 : 240,
    };
    const proofText = `[Блэкаут-режим] Автономное действие без света и сети: ${payload.title}`;

    applyScoredAction(
      `[Блэкаут-режим] ${payload.title}`,
      payload.category,
      25,
      coords,
      {
        c: 1.0,
        tierLabel: 'Блэкаут-автоном',
        factSummary: `[Блэкаут-режим] ${payload.title}`,
      },
      proofText,
      {
        eventType: 'quest',
        outcomeKind: 'quest',
        highlightText: '[Блэкаут-режим] Автономный контур удержан',
      }
    );
  };

  const handleLogOutreachTouch = (payload: {
    targetText: string;
    weekCount: number;
    weekGoal: number;
    coords: { x: number; y: number };
  }) => {
    const cleanTarget = payload.targetText.trim();
    if (cleanTarget.length < 2) {
      soundEngine.playError();
      return;
    }
    const proofText = `Текстовое касание без звонков (${payload.weekCount}/${payload.weekGoal} за неделю): ${cleanTarget}`;

    applyScoredAction(
      `Текстовый отклик / касание (${payload.weekCount}/${payload.weekGoal})`,
      'sales_finance',
      20,
      payload.coords,
      {
        c: 1.0,
        tierLabel: 'Касание',
        factSummary: cleanTarget,
      },
      proofText,
      {
        eventType: 'finance',
        outcomeKind: 'finance',
        highlightText: `Воронка недели: ${payload.weekCount}/${payload.weekGoal} текстовых касаний`,
      }
    );
  };

  const handleLogAiMiniDemo = (payload: {
    demoText: string;
    weekCount: number;
    weekGoal: number;
    coords: { x: number; y: number };
  }) => {
    const cleanDemo = payload.demoText.trim();
    if (cleanDemo.length < 2) {
      soundEngine.playError();
      return;
    }
    const proofText = `Мини-демо / AI-прототип без звонков (${payload.weekCount}/${payload.weekGoal} за неделю): ${cleanDemo}`;

    applyScoredAction(
      `Мини-демо / AI-прототип (${payload.weekCount}/${payload.weekGoal})`,
      'youtube',
      45,
      payload.coords,
      {
        c: 1.0,
        tierLabel: 'Мини-демо',
        factSummary: cleanDemo,
      },
      proofText,
      {
        eventType: 'finance',
        outcomeKind: 'quest',
        highlightText: `Воронка недели: ${payload.weekCount}/${payload.weekGoal} мини-демо на AI`,
      }
    );
  };

  const handleCloseDayEveningReview = (payload: {
    movedForward: string;
    triggerFatigue: string;
    tomorrowMainStep: string;
    coords: { x: number; y: number };
  }) => {
    const moved = payload.movedForward.trim();
    const trigger = payload.triggerFatigue.trim();
    const tomorrowStep = payload.tomorrowMainStep.trim();

    if (moved.length < 3 || tomorrowStep.length < 3) {
      soundEngine.playError();
      return;
    }

    const tomorrowKey = getTomorrowLocalDateKey();
    saveMainStep(tomorrowKey, {
      text: tomorrowStep,
      completed: false,
    });

    const proofParts = [
      `Сдвинулось: ${moved}`,
      trigger ? `Триггер/усталость: ${trigger}` : null,
      `Главный шаг на ${tomorrowKey}: ${tomorrowStep}`,
    ].filter(Boolean);

    applyScoredAction(
      'Вечерний разбор дня (18:30–23:00)',
      'meditation_thoughts',
      30,
      payload.coords,
      {
        c: 1.0,
        tierLabel: 'Итог дня',
        factSummary: `Закрыт день · Главный шаг на завтра: ${tomorrowStep}`,
      },
      proofParts.join(' · '),
      {
        eventType: 'thought',
        outcomeKind: 'quest',
        highlightText: `День закрыт · Главный шаг на завтра (${tomorrowKey}) установлен`,
      }
    );
  };

  const handleLogPillarToggle = (payload: {
    pillarId: string;
    time: string;
    title: string;
    task: string;
    completed: boolean;
    completedCount: number;
    totalCount: number;
    dateKey: string;
    coords?: { x: number; y: number };
  }) => {
    const pillarCategoryMap: Record<string, ActionCategory> = {
      body: 'strength_workout',
      body_discipline: 'strength_workout',
      english: 'english',
      english_it: 'english',
      vibecoding: 'youtube',
      vibe_coding: 'youtube',
      finance: 'sales_finance',
      finance_income: 'sales_finance',
    };

    if (payload.completed) {
      const category: ActionCategory = pillarCategoryMap[payload.pillarId] ?? 'strength_workout';
      const coords = payload.coords ?? {
        x: typeof window !== 'undefined' ? window.innerWidth / 2 : 240,
        y: typeof window !== 'undefined' ? window.innerHeight / 3 : 240,
      };
      const proofText = `Выполнен столп «${payload.title}» (${payload.time}): ${payload.task}`;

      applyScoredAction(
        `Столп дня выполнен: ${payload.time} · ${payload.title}`,
        category,
        35,
        coords,
        {
          c: 1.0,
          tierLabel: 'База',
          factSummary: payload.task,
        },
        proofText,
        {
          eventType: 'pillar_completion',
          outcomeKind: 'quest',
          highlightText: `4 Столпа дня: ${payload.completedCount}/${payload.totalCount}`,
        }
      );
      return;
    }

    setState((prev) => ({
      ...prev,
      eventLog: [
        {
          id: `ev_pillar_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          timestamp: formatNow(),
          isoDate: payload.dateKey || getTodayIso(),
          title: `Снята отметка Столпа: ${payload.time} · ${payload.title}`,
          detail: `${payload.task} · Прогресс дня: ${payload.completedCount}/${payload.totalCount}`,
          type: 'pillar_completion',
        },
        ...prev.eventLog.slice(0, 249),
      ],
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleUpdateYoutube = (
    subsDelta: number,
    hoursDelta: number,
    proofText: string,
    coords: { x: number; y: number }
  ) => {
    const safeSubs = Math.max(0, Math.round(subsDelta));
    const safeHours = Math.max(0, Math.round(hoursDelta));
    const proofCheck = validateProofText(proofText);
    if ((safeSubs <= 0 && safeHours <= 0) || !proofCheck.valid) {
      soundEngine.playError();
      return;
    }

    const parts: string[] = [];
    if (safeSubs > 0) parts.push(`+${safeSubs} подп.`);
    if (safeHours > 0) parts.push(`+${safeHours} ч`);
    const isChallenge = safeSubs >= 20 || safeHours >= 50;

    applyScoredAction(
      `Рост YouTube «${state.youtube.channelName}» (${parts.join(', ')})`,
      'youtube',
      40,
      coords,
      {
        c: isChallenge ? 1.5 : 1.0,
        tierLabel: isChallenge ? 'Вызов' : 'База',
        factSummary: parts.join(' · '),
      },
      proofCheck.trimmed,
      {
        eventType: 'quest',
        extraUpdater: (draft) => ({
          ...draft,
          youtube: {
            ...draft.youtube,
            subscribers: draft.youtube.subscribers + safeSubs,
            watchHours: draft.youtube.watchHours + safeHours,
          },
        }),
      }
    );
  };

  const handleExportBackup = () => {
    soundEngine.playClick();
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `greedy-games-rpg-backup-${getTodayIso()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportBackup = (jsonText: string): { ok: boolean; error?: string } => {
    try {
      const parsed = JSON.parse(jsonText) as Partial<PlayerState>;
      if (!parsed || typeof parsed !== 'object' || !parsed.baseStats || !parsed.owner) {
        soundEngine.playError();
        return { ok: false, error: 'Файл не похож на бэкап «Жадные Игры — RPG OS».' };
      }
      const restored = mergeWithBaseState(parsed, false);
      restored.lastSavedAt = new Date().toISOString();
      soundEngine.playLevelUp();
      setState(restored);
      setStorageWarning(null);
      return { ok: true };
    } catch {
      soundEngine.playError();
      return { ok: false, error: 'Ошибка чтения JSON. Проверьте целостность файла.' };
    }
  };

  const handleResetToPointA = () => {
    soundEngine.playClick();
    const fresh = createInitialState();
    setState(fresh);
  };

  return (
    <div
      className={`min-h-screen bg-[#060a14] text-slate-100 relative overflow-x-hidden ${
        state.recordingMode ? 'recording-mode' : ''
      }`}
    >
      {/* Subtle Art Deco Radial Ambient Background */}
      <div
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(212,175,55,0.09),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(15,23,42,0.85),#060a14_70%)] recording-hide"
        aria-hidden="true"
      />

      {/* Global +XP Particle Layer */}
      <XpParticles particles={particles} />

      {/* Compact Sticky Top HUD Bar (<= 52px mobile sticky height) */}
      <header className="sticky top-0 z-30 h-[52px] border-b border-[#d4af37]/30 bg-[#060a14]/92 backdrop-blur-md">
        <div className="max-w-[1440px] mx-auto h-full px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
          <div className="font-display text-base sm:text-xl font-bold tracking-wide text-[#f5d77f] whitespace-nowrap shrink-0">
            Жадные Игры — RPG OS
          </div>

          <div className="hidden lg:flex items-center gap-3.5 text-xs text-slate-300 font-mono tabular-nums whitespace-nowrap">
            <span>Старт: {state.owner.startDate}</span>
            <span className="text-slate-600">·</span>
            <span>Сон: {state.owner.sleepHours.toFixed(1)} ч</span>
            <span className="text-slate-600">·</span>
            <span>Ходьба DEC-8: {state.todayWalkingMinutes} мин</span>
            <span className="text-slate-600">·</span>
            <span>Долги: {state.finance.debts.reduce((s, d) => s + d.remaining, 0)} грн</span>
            <span className="text-slate-600">·</span>
            {state.relapseControl.debuffActive ? (
              <span className="text-rose-300 font-semibold">
                Срыв ({state.relapseControl.penaltyMultiplier.toFixed(2)}×)
              </span>
            ) : (
              <span className="text-emerald-300">
                Чистых дней: {state.relapseControl.cleanDaysStreak}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                soundEngine.playClick();
                setActiveTab('goals_lore');
                window.setTimeout(() => {
                  document
                    .getElementById('google-drive-panel')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }, 60);
              }}
              className="btn-3d-navy min-h-[38px] px-2.5 sm:px-3 rounded-lg text-xs text-slate-200 hover:text-[#f5d77f] flex items-center gap-1.5 whitespace-nowrap shrink-0"
              title="Открыть Google Drive (облачные бэкапы и файлы)"
            >
              <Cloud className="w-4 h-4 text-[#d4af37]" />
              <span className="hidden sm:inline">Drive</span>
            </button>

            <button
              type="button"
              onClick={handleToggleRecordingMode}
              className={`min-h-[38px] px-2.5 sm:px-3 rounded-lg text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                state.recordingMode
                  ? 'btn-3d-gold font-bold'
                  : 'btn-3d-navy text-slate-200'
              }`}
              aria-pressed={state.recordingMode}
              title="Режим съёмки для YouTube 16:9 / Shorts 9:16: крупный шрифт, высокий контраст, минимум шума"
            >
              <Clapperboard
                className={`w-4 h-4 ${state.recordingMode ? 'text-[#060a14]' : 'text-rose-400'}`}
              />
              <span className="hidden sm:inline">
                {state.recordingMode ? 'Съёмка ВКЛ' : 'Режим съёмки'}
              </span>
              <span className="sm:hidden">{state.recordingMode ? 'REC' : 'Съёмка'}</span>
            </button>

            <button
              type="button"
              onClick={handleToggleSound}
              className="btn-3d-navy min-h-[38px] px-2.5 sm:px-3 rounded-lg text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
              aria-pressed={state.soundEnabled}
            >
              {state.soundEnabled ? (
                <>
                  <Volume2 className="w-4 h-4 text-[#f5d77f]" />
                  <span className="hidden sm:inline">Звук ВКЛ</span>
                </>
              ) : (
                <>
                  <VolumeX className="w-4 h-4 text-slate-400" />
                  <span className="hidden sm:inline text-slate-400">Звук ВЫКЛ</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Prominent LocalStorage Error / Fallback Banner */}
      {storageWarning && (
        <div
          role="alert"
          className="relative z-20 border-b border-amber-500/50 bg-amber-950/90 text-amber-100"
        >
          <div className="max-w-[1440px] mx-auto px-3 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <span className="leading-snug">{storageWarning}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleExportBackup}
                className="btn-3d-gold min-h-[36px] px-3 rounded-md text-xs flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Скачать JSON-бэкап</span>
              </button>
              <button
                type="button"
                onClick={() => setStorageWarning(null)}
                className="min-w-[36px] min-h-[36px] rounded-md bg-amber-900/60 hover:bg-amber-900 text-amber-200 flex items-center justify-center"
                aria-label="Скрыть предупреждение"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Optional Startup Google Drive Backup Fetch Banner */}
      <StartupDriveSyncBanner
        localLastSavedAt={state.lastSavedAt}
        onImportBackup={handleImportBackup}
        onOpenDriveSettings={() => {
          setActiveTab('goals_lore');
          window.setTimeout(() => {
            document
              .getElementById('google-drive-panel')
              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 60);
        }}
      />

      {/* Main Adaptive Workspace: Mobile-First (iPhone SE 2020) & Full 1440px Desktop */}
      <main className="relative z-10 max-w-[1440px] mx-auto px-3 sm:px-6 py-4 sm:py-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Classic Art Deco Illustrated Avatar Pedestal & 7-Tab Navigation */}
          <div className="lg:col-span-5 xl:col-span-5 lg:sticky lg:top-[68px]">
            <AvatarPedestal
              state={state}
              activeTab={activeTab}
              onSelectTab={handleSelectTab}
              onSetAvatarMode={handleSetAvatarMode}
              onSetAvatarViewMode={handleSetAvatarViewMode}
              onSelectActiveEquippedItem={handleSelectActiveEquippedItem}
              onSetItemPhoto={handleSetItemPhoto}
              onQuickAddProgressPhoto={handleQuickAddProgressPhoto}
              onDeleteWeightPhoto={handleDeleteWeightPhoto}
              onToggleGoalPreview={handleToggleGoalPreview}
              onToggleMorale={handleToggleMorale}
              onToggleBlackoutMode={handleToggleBlackoutMode}
              onLogPillarToggle={handleLogPillarToggle}
              onToggleMainStep={handleToggleMainStep}
              onCompleteBlackoutAction={handleCompleteBlackoutAction}
            />
          </div>

          {/* Active RPG OS Module Workspace */}
          <div className="lg:col-span-7 xl:col-span-7 min-w-0 space-y-5">
            {state.lastOutcomeCard && (
              <BroadcastOutcomeCard
                card={state.lastOutcomeCard}
                state={state}
                onDismiss={handleDismissOutcomeCard}
              />
            )}

            {activeTab === 'day_season' && (
              <DaySeasonTab
                state={state}
                onCompleteQuest={handleCompleteQuest}
                onLogWalkingSession={handleLogWalkingSession}
                onCompleteMeditation={handleCompleteMeditation}
                onGenerateQuest={handleGenerateQuest}
                onAddCustomQuest={handleAddCustomQuest}
                onAddThought={handleAddThought}
                onToggleBlackoutMode={handleToggleBlackoutMode}
                onAdvanceDay={handleAdvanceDay}
                onLogRelapse={handleLogRelapse}
                onResolveRecoveryQuest={handleResolveRecoveryQuest}
                onLogCleanDay={handleLogCleanDay}
                onCloseDayEveningReview={handleCloseDayEveningReview}
              />
            )}

            {activeTab === 'tree_stats' && (
              <StatsTreeTab state={state} onToggleGoalPreview={handleToggleGoalPreview} />
            )}

            {activeTab === 'inventory' && (
              <InventoryTab
                state={state}
                onToggleEquip={handleToggleEquip}
                onUnlockItem={handleUnlockItem}
                onAddScannedItem={handleAddScannedItem}
                onSetItemPhoto={handleSetItemPhoto}
                onPlayScanSound={() => soundEngine.playScan()}
                onPlayErrorSound={() => soundEngine.playError()}
              />
            )}

            {activeTab === 'profession_books' && (
              <ProfessionBooksTab
                state={state}
                onTrainSkill={handleTrainSkill}
                onUpdateBookProgress={handleUpdateBookProgress}
                onToggleBookCompleted={handleToggleBookCompleted}
                onAddBook={handleAddBook}
              />
            )}

            {activeTab === 'trainer_food' && (
              <TrainerFoodTab
                state={state}
                onSetSleepHours={(hours) =>
                  setState((prev) => ({
                    ...prev,
                    owner: { ...prev.owner, sleepHours: hours },
                    lastSavedAt: new Date().toISOString(),
                  }))
                }
                onSetWeightKg={(weight) =>
                  setState((prev) => ({
                    ...prev,
                    owner: { ...prev.owner, weightKg: Math.max(45, Math.min(140, weight)) },
                    lastSavedAt: new Date().toISOString(),
                  }))
                }
                onRecordWeightMeasurement={handleRecordWeightMeasurement}
                onDeleteWeightPhoto={handleDeleteWeightPhoto}
                onUpdateBenchmark={handleUpdateBenchmark}
                onUpdateWorkoutProgram={handleUpdateWorkoutProgram}
                onLogStructuredWorkout={handleLogStructuredWorkout}
                onAddFood={handleAddFood}
                onRemoveFood={(id) => {
                  soundEngine.playClick();
                  setState((prev) => ({
                    ...prev,
                    foodLog: prev.foodLog.filter((f) => f.id !== id),
                    lastSavedAt: new Date().toISOString(),
                  }));
                }}
                onClearTodayFood={() => {
                  soundEngine.playClick();
                  setState((prev) => ({
                    ...prev,
                    foodLog: [],
                    lastSavedAt: new Date().toISOString(),
                  }));
                }}
                onPlayScanSound={() => soundEngine.playScan()}
                onPlayErrorSound={() => soundEngine.playError()}
              />
            )}

            {activeTab === 'finance' && (
              <FinanceTab
                state={state}
                onAdjustCash={handleAdjustCash}
                onPayDebt={handlePayDebt}
                onAddIncomeUsd={handleAddIncomeUsd}
                onDepositFund={handleDepositFund}
                onCompleteFinanceQuest={handleCompleteFinanceQuest}
                onLogOutreachTouch={handleLogOutreachTouch}
                onLogAiMiniDemo={handleLogAiMiniDemo}
              />
            )}

            {activeTab === 'goals_lore' && (
              <GoalsLoreTab
                state={state}
                onUpdatePersonalProfile={handleUpdatePersonalProfile}
                onUpdateYoutube={handleUpdateYoutube}
                onExportBackup={handleExportBackup}
                onImportBackup={handleImportBackup}
                onResetToPointA={handleResetToPointA}
              />
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
