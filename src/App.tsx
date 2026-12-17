import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CloudDownload,
  Download,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  ActionCategory,
  ActionOutcomeCard,
  AiHqFavoriteItem,
  AutoDifficultyResult,
  Avatar3DSettings,
  AvatarMode,
  AvatarViewMode,
  BookItem,
  DeferredTaskItem,
  DriveAutoSyncInfo,
  EventLogEntry,
  FinanceWeeklyFunnelState,
  FlowPipelineTarget,
  FlowPromptTemplate,
  FlowRunRecord,
  FlowRunStatus,
  FlowStudioState,
  FoodEntry,
  GoalArtifact,
  HabitItem,
  HabitStatus,
  InventoryItem,
  MediaPermissionsState,
  MoodState,
  PersonalProfile,
  PlayerState,
  ProfessionSkill,
  ProofTierId,
  Quest,
  QuickActionRecord,
  RelapseCategory,
  RelapseRecord,
  SleepLogEntry,
  StatKey,
  TabId,
  TaskImportance,
  WorkoutProgramDay,
  WorkoutSessionRecord,
  XpParticle,
} from './types/rpg';
import {
  createInitialState,
  QUEST_GENERATOR_POOL,
  RELAPSE_CATEGORY_META,
  STARTER_BOOK_IDS,
} from './data/initialState';
import {
  BOOK_STATUS_META,
  calculateActionScore,
  calculateFocusAutoC,
  calculateWalkingAutoC,
  createInitialRecoveryProgress,
  getLevelInfo,
  getSleepMultiplier,
  normalizeRelapseRecoveryProgress,
  resolveBookStatus,
  STAT_META,
  validateProofText,
} from './utils/engine';
import {
  applyFieldInboxRecords,
  buildFieldBridgeExportSnapshot,
  parseFieldBridgeInput,
  type FieldImportReport,
} from './utils/fieldBridge';
import {
  buildCoachRecommendation,
} from './utils/advisors';
import {
  compareLocalVsDriveTimestamps,
  deepMergePlayerStates,
  downloadDriveFileText,
  DRIVE_AUTH_EVENT,
  DRIVE_SYNC_FILENAME,
  DriveAuthExpiredError,
  findBackupFolder,
  findLatestSyncBackupInFolder,
  getAccessToken,
  isDriveAutoSyncConfirmed,
  isInitialDriveSyncCompleted,
  loadDriveSyncMeta,
  setDriveAutoSyncConfirmed,
  setInitialDriveSyncCompleted,
  syncStateToDriveCanonicalFile,
  updateDriveSyncMeta,
  type CloudRegressionRisk,
  type DriveFileItem,
} from './utils/googleDrive';
import {
  DAILY_PILLARS,
  extractEventDateKey,
  getLocalDateKey,
  getTomorrowLocalDateKey,
  reconcilePillarsFromChronicle,
  resolveFoodEntryDateKey,
} from './utils/pillarsCalendar';
import {
  extractArtifactUrlFromText,
  formatArtifactLabel,
  isValidTimeHHMM,
  normalizeArtifactUrl,
} from './utils/adaptiveSteps';
import {
  computeHabitCycleMetrics,
  computeMaxStreakInDates,
  createDefaultStarterHabits,
  createHabitFromTemplate,
  evaluateSynergyCombos,
  getOrderedSynergyCombos,
  normalizeUniqueSortedDates,
  type HabitCatalogTemplate,
} from './utils/habitsAndBlindSpots';
import { soundEngine } from './utils/sound';
import { sanitizePhotoForStorage } from './utils/imageCompress';
import {
  flushPendingIdbWrite,
  isLikelyEmptyDefaultState,
  markHydrationComplete,
  readAllLocalRecoverySnapshots,
  requestPersistentStorage,
  resetHydrationLockForBoot,
  saveQuarantineRecordToIdb,
  selectLiveBootSnapshots,
  setActiveStorageNamespace,
  writePlayerStateToIdb,
} from './utils/stateStorage';
import {
  fetchPlayerStateFromSupabase,
  resolveSupabaseEnv,
  setSupabaseEnvOverride,
  upsertPlayerStateToSupabase,
  type SupabaseProfileId,
  type SupabaseSyncInfo,
} from './utils/supabaseSync';
import {
  appendQuarantineRecords,
  PLAYER_STATE_SCHEMA_VERSION,
  validateAndMigrateBackupJson,
} from './utils/storageGuard';
import {
  appendEventToLog,
  applyLedgerAdjustmentToState,
  buildReversalEvent,
  canAdvanceToCalendarDay,
  createEventId,
  findActiveLedgerEntry,
  getMaxActiveNumericMilestone,
} from './utils/eventLedger';
import { evaluateProofEvidence } from './utils/proofTiers';
import {
  evaluateQuickActionOutcome,
  formatResourceDeltasSummary,
  formatStatDeltasSummary,
} from './utils/quickActions';
import { BroadcastOutcomeCard } from './components/BroadcastOutcomeCard';
import { CauseLogPanel } from './components/CauseLogPanel';
import type { QuickActionSubmitPayload } from './components/QuickActionsPanel';
import { DataSettingsModal } from './components/DataSettingsModal';
import {
  resolveDrawerGroupForTab,
  StitchHudShell,
  type DrawerGroupId,
  type DrawerTabId,
  type HudImpulseEvent,
} from './components/StitchHudShell';
import { XpParticles } from './components/XpParticles';
import { DaySeasonTab, type QuestExecutionPayload } from './components/tabs/DaySeasonTab';
import {
  HabitsStreaksTab,
  type CustomHabitCreatePayload,
} from './components/tabs/HabitsStreaksTab';
import { StatsTreeTab } from './components/tabs/StatsTreeTab';
import { InventoryTab } from './components/tabs/InventoryTab';
import {
  ProfessionBooksTab,
  type BookUpdatePayload,
} from './components/tabs/ProfessionBooksTab';
import { TrainerFoodTab, type StructuredWorkoutPayload } from './components/tabs/TrainerFoodTab';
import { FinanceTab } from './components/tabs/FinanceTab';
import { GoalsLoreTab } from './components/tabs/GoalsLoreTab';
import { AiHqTab } from './components/tabs/AiHqTab';
import { FlowStudioTab } from './components/tabs/FlowStudioTab';
import { normalizeAvatar3DSettings } from './utils/avatarMorphs';

const Avatar3DTab = lazy(() =>
  import('./components/tabs/Avatar3DTab').then((m) => ({ default: m.Avatar3DTab }))
);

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
  return getLocalDateKey();
}

const SLEEP_MIN_HOURS = 0.5;
const SLEEP_MAX_HOURS = 16.0;

function stripFoodEntryPhoto(entry: FoodEntry): FoodEntry {
  const { photoDataUrl: _dropped, ...textOnly } = entry;
  return textOnly;
}

function normalizeSleepHours(hours: number): number {
  const clamped = Math.max(SLEEP_MIN_HOURS, Math.min(SLEEP_MAX_HOURS, hours));
  return Number(clamped.toFixed(1));
}

function upsertGoalArtifactList(
  existing: GoalArtifact[] | undefined,
  artifact: GoalArtifact
): GoalArtifact[] {
  const list = Array.isArray(existing) ? existing : [];
  const filtered = list.filter(
    (item) =>
      !(
        item.url === artifact.url &&
        item.dateKey === artifact.dateKey &&
        (item.pillarId ?? '') === (artifact.pillarId ?? '')
      )
  );
  return [artifact, ...filtered].slice(0, 100);
}

/**
 * Pure deep field-level hydration for local cache and cloud (Supabase / Drive / JSON) snapshots.
 * Never reads or mutates localStorage directly and never injects hardcoded demo food entries.
 */
function mergeWithBaseState(
  parsed: Partial<PlayerState>,
  resetDailyIfNewDay: boolean
): PlayerState {
  const base = createInitialState();
  const todayKey = getTodayIso();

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

  const shouldApplyOneTimeStarterReset = parsed.booksHonestResetDone !== true;
  const rawBooks = Array.isArray(parsed.books) ? parsed.books : base.books;
  const normalizedBooks: BookItem[] = rawBooks.map((book) => {
    if (shouldApplyOneTimeStarterReset && STARTER_BOOK_IDS.has(book.id)) {
      return {
        ...book,
        status: 'not_started',
        progress: 0,
        completed: false,
      };
    }
    const status = resolveBookStatus(book);
    const progress =
      status === 'not_started'
        ? 0
        : status === 'completed'
          ? 100
          : Math.min(99, Math.max(0, Math.round(Number(book.progress) || 0)));
    return {
      ...book,
      status,
      progress,
      completed: status === 'completed',
    };
  });

  const rawEventLog = (Array.isArray(parsed.eventLog) ? parsed.eventLog : base.eventLog).map(
    (ev) => {
      if (ev && typeof ev === 'object' && !ev.isoDate) {
        const extracted = extractEventDateKey(ev);
        if (extracted) {
          return { ...ev, isoDate: extracted };
        }
      }
      return ev;
    }
  );
  const pillarsByDate = reconcilePillarsFromChronicle(rawEventLog, parsed.dailyPillarsByDate);
  const finalEventLog: EventLogEntry[] = [...rawEventLog];

  // Reconcile per-day sleep hours & bedtime/wakeTime logs
  const mergedSleepByDate: Record<string, number> = {
    ...(parsed.sleepByDate ?? {}),
  };
  const mergedSleepLogByDate: Record<string, SleepLogEntry> = {};
  if (parsed.sleepLogByDate && typeof parsed.sleepLogByDate === 'object') {
    for (const [dk, entry] of Object.entries(parsed.sleepLogByDate)) {
      if (
        entry &&
        typeof entry === 'object' &&
        isValidTimeHHMM(entry.bedtime) &&
        isValidTimeHHMM(entry.wakeTime) &&
        typeof entry.hours === 'number' &&
        Number.isFinite(entry.hours) &&
        entry.hours > 0
      ) {
        mergedSleepLogByDate[dk] = {
          bedtime: entry.bedtime,
          wakeTime: entry.wakeTime,
          hours: Number(entry.hours.toFixed(1)),
          ...(typeof entry.recordedAt === 'string' && entry.recordedAt
            ? { recordedAt: entry.recordedAt }
            : {}),
        };
        if (mergedSleepByDate[dk] === undefined) {
          mergedSleepByDate[dk] = Number(entry.hours.toFixed(1));
        }
      }
    }
  }

  const parsedOwnerSleep =
    typeof parsed.owner?.sleepHours === 'number' &&
    Number.isFinite(parsed.owner.sleepHours) &&
    parsed.owner.sleepHours > 0
      ? Number(parsed.owner.sleepHours.toFixed(1))
      : null;

  // Strip heavy photoDataUrl from foodLog entries and lock each entry to its exact local YYYY-MM-DD date.
  // Never inject hardcoded demo food entries, and never reassign past entries to today's date.
  const historicalFoodFallbackDate =
    typeof parsed.lastActiveDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.lastActiveDate)
      ? parsed.lastActiveDate
      : undefined;
  const normalizeFoodEntry = (entry: FoodEntry): FoodEntry => {
    const textOnly = stripFoodEntryPhoto(entry);
    const resolvedDate = resolveFoodEntryDateKey(textOnly, historicalFoodFallbackDate);
    return resolvedDate ? { ...textOnly, isoDate: resolvedDate } : textOnly;
  };

  const mergedFoodLog: FoodEntry[] = (
    Array.isArray(parsed.foodLog) ? parsed.foodLog : base.foodLog
  ).map(normalizeFoodEntry);

  // Exact sleep resolution: user-saved value for today > parsed owner.sleepHours > base
  const resolvedSleepHours: number = (() => {
    if (typeof mergedSleepByDate[todayKey] === 'number' && mergedSleepByDate[todayKey] > 0) {
      return Number(mergedSleepByDate[todayKey].toFixed(1));
    }
    if (parsedOwnerSleep !== null) {
      return parsedOwnerSleep;
    }
    return base.owner.sleepHours;
  })();

  const resolvedSleepWindow: string = (() => {
    const todayLog = mergedSleepLogByDate[todayKey];
    if (todayLog) {
      return `${todayLog.bedtime} → ${todayLog.wakeTime}`;
    }
    if (typeof parsed.owner?.sleepWindow === 'string' && parsed.owner.sleepWindow.trim()) {
      return parsed.owner.sleepWindow;
    }
    return base.owner.sleepWindow;
  })();

  const mergedMainStepByDate: Record<string, { text: string; completed: boolean; artifactUrl?: string }> = {
    ...(parsed.mainStepByDate ?? {}),
  };

  const mergedCustomPillarTasks: Record<string, string> = {
    ...(parsed.customPillarTasks ?? {}),
  };

  const mergedEveningReviewByDate =
    parsed.eveningReviewByDate && typeof parsed.eveningReviewByDate === 'object'
      ? { ...parsed.eveningReviewByDate }
      : undefined;

  const mergedFinanceWeeklyFunnel = parsed.financeWeeklyFunnel;

  const mergedMediaPermissions: MediaPermissionsState = {
    cameraConfirmed: Boolean(parsed.mediaPermissions?.cameraConfirmed),
    micConfirmed: Boolean(parsed.mediaPermissions?.micConfirmed),
    cameraConfirmedAt: parsed.mediaPermissions?.cameraConfirmedAt,
    micConfirmedAt: parsed.mediaPermissions?.micConfirmedAt,
  };

  const normalizedHabits: HabitItem[] = Array.isArray(parsed.habits)
    ? parsed.habits
        .filter((h): h is HabitItem => Boolean(h && typeof h.id === 'string' && typeof h.title === 'string'))
        .map((h) => ({
          ...h,
          status: h.status === 'maintenance' || h.status === 'archived' ? h.status : 'active',
          cycleNumber: Math.max(1, Math.round(Number(h.cycleNumber) || 1)),
          cycleStartDate:
            typeof h.cycleStartDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(h.cycleStartDate)
              ? h.cycleStartDate
              : todayKey,
          completedDates: normalizeUniqueSortedDates(h.completedDates),
          totalCompletedAllTime: Math.max(
            0,
            Math.round(Number(h.totalCompletedAllTime) || 0),
            Array.isArray(h.completedDates) ? h.completedDates.length : 0
          ),
          bestStreak: Math.max(0, Math.round(Number(h.bestStreak) || 0)),
          streakBonusWeeksAwarded: Array.isArray(h.streakBonusWeeksAwarded)
            ? Array.from(new Set(h.streakBonusWeeksAwarded.filter((n) => typeof n === 'number')))
            : [],
        }))
    : createDefaultStarterHabits(todayKey);

  const merged: PlayerState = {
    ...base,
    ...parsed,
    version: Math.max(base.version, typeof parsed.version === 'number' ? parsed.version : 1),
    owner: {
      ...base.owner,
      ...parsed.owner,
      sleepHours: resolvedSleepHours,
      sleepWindow: resolvedSleepWindow,
    },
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
    books: normalizedBooks,
    booksHonestResetDone: true,
    foodLog: mergedFoodLog,
    eventLog: finalEventLog,
    dailyPillarsByDate: pillarsByDate,
    dailyRecordedAtByDate:
      parsed.dailyRecordedAtByDate && typeof parsed.dailyRecordedAtByDate === 'object'
        ? { ...parsed.dailyRecordedAtByDate }
        : undefined,
    mainStepByDate: mergedMainStepByDate,
    pillarVariantsByDate:
      parsed.pillarVariantsByDate && typeof parsed.pillarVariantsByDate === 'object'
        ? { ...parsed.pillarVariantsByDate }
        : undefined,
    pillarMicroModeByDate:
      parsed.pillarMicroModeByDate && typeof parsed.pillarMicroModeByDate === 'object'
        ? { ...parsed.pillarMicroModeByDate }
        : undefined,
    pillarArtifactsByDate:
      parsed.pillarArtifactsByDate && typeof parsed.pillarArtifactsByDate === 'object'
        ? { ...parsed.pillarArtifactsByDate }
        : undefined,
    goalArtifacts: Array.isArray(parsed.goalArtifacts) ? parsed.goalArtifacts.slice(0, 100) : undefined,
    sleepByDate: mergedSleepByDate,
    sleepLogByDate:
      Object.keys(mergedSleepLogByDate).length > 0 ? mergedSleepLogByDate : undefined,
    sleepManuallySetAt: parsed.sleepManuallySetAt,
    dec1SleepAndFoodApplied: true,
    quickActionLog: Array.isArray(parsed.quickActionLog) ? parsed.quickActionLog.slice(0, 100) : [],
    quickActionStreaks:
      parsed.quickActionStreaks && typeof parsed.quickActionStreaks === 'object'
        ? { ...parsed.quickActionStreaks }
        : {},
    quickActionTodayCounts:
      parsed.quickActionTodayCounts && typeof parsed.quickActionTodayCounts === 'object'
        ? { ...parsed.quickActionTodayCounts }
        : {},
    eveningReviewByDate:
      mergedEveningReviewByDate && Object.keys(mergedEveningReviewByDate).length > 0
        ? mergedEveningReviewByDate
        : undefined,
    financeWeeklyFunnel: mergedFinanceWeeklyFunnel,
    habits: normalizedHabits,
    habitComboClaims:
      parsed.habitComboClaims && typeof parsed.habitComboClaims === 'object'
        ? { ...parsed.habitComboClaims }
        : undefined,
    habitComboPriorityOrder: Array.isArray(parsed.habitComboPriorityOrder)
      ? parsed.habitComboPriorityOrder.filter((id): id is string => typeof id === 'string')
      : undefined,
    taskImportanceById:
      parsed.taskImportanceById && typeof parsed.taskImportanceById === 'object'
        ? { ...parsed.taskImportanceById }
        : undefined,
    deferredItems: Array.isArray(parsed.deferredItems)
      ? (parsed.deferredItems.slice(0, 50) as DeferredTaskItem[])
      : undefined,
    mediaPermissions: mergedMediaPermissions,
    aiHqFavorites: Array.isArray(parsed.aiHqFavorites)
      ? (parsed.aiHqFavorites.slice(0, 50) as AiHqFavoriteItem[])
      : undefined,
    flowStudio:
      parsed.flowStudio && typeof parsed.flowStudio === 'object'
        ? {
            customPrompts: Array.isArray(parsed.flowStudio.customPrompts)
              ? (parsed.flowStudio.customPrompts.slice(0, 60) as FlowPromptTemplate[])
              : [],
            runs: Array.isArray(parsed.flowStudio.runs)
              ? (parsed.flowStudio.runs.slice(0, 120) as FlowRunRecord[])
              : [],
            livePortraitVideoPath:
              typeof parsed.flowStudio.livePortraitVideoPath === 'string'
                ? parsed.flowStudio.livePortraitVideoPath
                : undefined,
          }
        : undefined,
    avatar3d: normalizeAvatar3DSettings(parsed.avatar3d),
    customPillarTasks: mergedCustomPillarTasks,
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
    const dayCheck = canAdvanceToCalendarDay(merged.lastActiveDate, todayKey, merged.eventLog);
    if (dayCheck.allowed) {
      const prevDate = merged.lastActiveDate;
      merged.lastActiveDate = todayKey;
      merged.todayCategoryCounts = base.todayCategoryCounts;
      merged.todayWalkingMinutes = 0;
      merged.quests = merged.quests.map((q) => ({ ...q, completedToday: false }));
      if (!isLikelyEmptyDefaultState(merged)) {
        const nextStreak = merged.relapseControl.debuffActive
          ? 0
          : dayCheck.isConsecutiveDay
            ? merged.streakDays + 1
            : Math.max(1, merged.streakDays);
        merged.streakDays = nextStreak;
        merged.eventLog = appendEventToLog(merged.eventLog, {
          id: createEventId('ev_day'),
          timestamp: formatNow(),
          isoDate: todayKey,
          recordedAt: new Date().toISOString(),
          actionKey: `day_advance:${todayKey}`,
          title: merged.relapseControl.debuffActive
            ? `Новый календарный день (${todayKey}) · активен дебафф срыва`
            : `Новый календарный день (${todayKey}) · Серия ${nextStreak}`,
          detail: merged.relapseControl.debuffActive
            ? `Переход с ${prevDate} на ${todayKey}: дневные лимиты сброшены, серия заморожена на 0 до закрытия Квеста возврата.`
            : `Автоматический переход по календарю (${prevDate} → ${todayKey}, Δ ${dayCheck.daysDelta} дн.): дневной анти-фарм и DEC-8 сброшены честно.`,
          formula: `Календарь: ${prevDate} → ${todayKey} (Δ=${dayCheck.daysDelta}д) · Серия=${nextStreak}`,
          type: 'system',
        });
      }
    }
  }

  return merged;
}

export default function App() {
  const [state, setState] = useState<PlayerState>(() => createInitialState());
  const bootPlaceholderStateRef = useRef<PlayerState>(state);
  const [idbHydrated, setIdbHydrated] = useState(false);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [restoreNotice, setRestoreNotice] = useState<{
    kind: 'ok' | 'info' | 'err';
    text: string;
  } | null>(null);
  const [isRestoringData, setIsRestoringData] = useState(false);
  const [showDataSettingsModal, setShowDataSettingsModal] = useState(false);
  const [activeDrawerTab, setActiveDrawerTab] = useState<DrawerTabId | null>(null);
  const [activeDrawerGroup, setActiveDrawerGroup] = useState<DrawerGroupId>('day');
  const [particles, setParticles] = useState<XpParticle[]>([]);
  const [hudImpulse, setHudImpulse] = useState<HudImpulseEvent | null>(null);
  const [driveAutoSyncInfo, setDriveAutoSyncInfo] = useState<DriveAutoSyncInfo>(() => ({
    confirmedInSession: isDriveAutoSyncConfirmed(),
    initialSyncComplete: isInitialDriveSyncCompleted(),
    status: 'idle',
    lastSyncedAt: loadDriveSyncMeta()?.lastSyncedAt,
  }));
  const [supabaseSyncInfo, setSupabaseSyncInfo] = useState<SupabaseSyncInfo>(() => {
    const resolvedEnv = resolveSupabaseEnv();
    // Ensure local IDB/localStorage namespace matches resolved profile BEFORE boot hydration reads local storage
    setActiveStorageNamespace(resolvedEnv.profileId);
    return {
      profileId: resolvedEnv.profileId,
      envSource: resolvedEnv.source,
      envReason: resolvedEnv.reason,
      status: 'idle',
      initialPullDone: false,
    };
  });

  const [blockedDriveConflict, setBlockedDriveConflict] = useState<{
    file: DriveFileItem;
    cloudJson: string;
    cloudState: Partial<PlayerState>;
    risk: CloudRegressionRisk;
  } | null>(null);

  const isIdbHydratedRef = useRef(false);
  const idbBootStartedRef = useRef(false);
  const storageWriteBlockedRef = useRef(false);
  const lastPersistedStateRef = useRef<PlayerState | null>(null);
  const lastQueuedPersistStateRef = useRef<PlayerState | null>(null);
  const lastQuickActionSubmitRef = useRef<{ sig: string; at: number } | null>(null);
  const suppressNextAutoSyncRef = useRef(false);
  const autoSyncTimerRef = useRef<number | null>(null);
  const driveRetryTimerRef = useRef<number | null>(null);
  const driveRetryCountRef = useRef(0);
  const driveDirtyRef = useRef(false);
  const drivePullInFlightRef = useRef(false);
  const lastDrivePullAtRef = useRef(0);
  const supabaseProfileRef = useRef<SupabaseProfileId>(supabaseSyncInfo.profileId);
  const supabaseInitialPullDoneRef = useRef(false);
  const supabasePullInFlightRef = useRef(false);
  const supabaseDirtyRef = useRef(false);
  const suppressNextSupabasePushRef = useRef(false);
  const supabaseDebounceTimerRef = useRef<number | null>(null);
  const lastSupabasePullAtRef = useRef(0);
  const lastSupabasePushedStateRef = useRef<PlayerState | null>(null);
  const latestStateRef = useRef<PlayerState>(state);
  latestStateRef.current = state;

  const persistStateToIdb = useCallback(
    async (
      nextState: PlayerState,
      options?: { allowStarterReset?: boolean; bypassHydrationLock?: boolean }
    ) => {
      if (storageWriteBlockedRef.current && !options?.allowStarterReset) return false;
      if (
        !isIdbHydratedRef.current &&
        !options?.bypassHydrationLock &&
        !options?.allowStarterReset
      ) {
        return false;
      }
      lastQueuedPersistStateRef.current = nextState;
      const res = await writePlayerStateToIdb(nextState, options);
      if (res.ok) {
        lastPersistedStateRef.current = nextState;
        if (res.backend === 'memory' && res.error) {
          setStorageWarning(res.error);
        } else if (res.backend === 'indexeddb') {
          setStorageWarning(null);
        }
        return true;
      }
      if (lastQueuedPersistStateRef.current === nextState) {
        lastQueuedPersistStateRef.current = null;
      }
      if (!res.blockedStarterOverwrite && !res.blockedByHydrationLock) {
        setStorageWarning(
          res.error ??
            'Не удалось записать состояние в IndexedDB — прогресс сохранён в памяти вкладки и синхронизируется с Google Drive.'
        );
      }
      return false;
    },
    []
  );

  const commitImmediateState = useCallback(
    (next: PlayerState): PlayerState => {
      latestStateRef.current = next;
      if (!storageWriteBlockedRef.current && isIdbHydratedRef.current) {
        void persistStateToIdb(next);
      }
      return next;
    },
    [persistStateToIdb]
  );

  // Fast local cache boot (IndexedDB + localStorage mirror) with Hydration Lock before Supabase pull
  useEffect(() => {
    if (idbBootStartedRef.current) return;
    idbBootStartedRef.current = true;
    resetHydrationLockForBoot();
    let cancelled = false;

    void (async () => {
      const activeProfile = supabaseProfileRef.current;
      setActiveStorageNamespace(activeProfile);
      const localSnapshots = await readAllLocalRecoverySnapshots();
      if (cancelled) return;

      let hydrated: PlayerState | null = null;

      // Combine live head snapshots (or latest_good fallback if live heads are empty/missing) WITHOUT running
      // daily calendar advance per snapshot; day rollover is applied strictly once after merge.
      const bootSnapshots = selectLiveBootSnapshots(localSnapshots);
      for (const snap of bootSnapshots) {
        const candidate = mergeWithBaseState(snap.state, false);
        if (!hydrated) {
          hydrated = candidate;
        } else if (!isLikelyEmptyDefaultState(candidate)) {
          hydrated = mergeWithBaseState(deepMergePlayerStates(hydrated, candidate), false);
        }
      }

      if (!hydrated) {
        hydrated = mergeWithBaseState({}, false);
      }

      // Apply calendar day transition strictly ONCE on the consolidated state
      hydrated = mergeWithBaseState(hydrated, true);

      if (cancelled) return;
      // If user interacted during the brief IndexedDB boot window, merge their today action on top
      // AFTER day rollover so morning check-ins/sleep/food are never reset by yesterday's date change.
      if (latestStateRef.current !== bootPlaceholderStateRef.current) {
        hydrated = mergeWithBaseState(
          deepMergePlayerStates(latestStateRef.current, hydrated),
          false
        );
      }

      if (!storageWriteBlockedRef.current) {
        const writeRes = await writePlayerStateToIdb(hydrated, { bypassHydrationLock: true });
        if (writeRes.ok) {
          lastPersistedStateRef.current = hydrated;
          lastQueuedPersistStateRef.current = hydrated;
          if (writeRes.backend === 'memory' && writeRes.error) {
            setStorageWarning(writeRes.error);
          }
        } else if (
          writeRes.error &&
          !writeRes.blockedStarterOverwrite &&
          !writeRes.blockedByHydrationLock
        ) {
          setStorageWarning(writeRes.error);
        }
      }

      if (cancelled) return;
      suppressNextAutoSyncRef.current = true;
      suppressNextSupabasePushRef.current = true;
      latestStateRef.current = hydrated;
      markHydrationComplete();
      setState(hydrated);
      isIdbHydratedRef.current = true;
      setIdbHydrated(true);
      void requestPersistentStorage();
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Retry navigator.storage.persist() once after the first user interaction (browsers grant it more reliably post-engagement)
  useEffect(() => {
    if (!idbHydrated) return;
    let requested = false;
    const onFirstEngagement = () => {
      if (requested) return;
      requested = true;
      void requestPersistentStorage();
      window.removeEventListener('pointerdown', onFirstEngagement);
      window.removeEventListener('keydown', onFirstEngagement);
    };
    window.addEventListener('pointerdown', onFirstEngagement, { passive: true });
    window.addEventListener('keydown', onFirstEngagement, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onFirstEngagement);
      window.removeEventListener('keydown', onFirstEngagement);
    };
  }, [idbHydrated]);

  // Sync Web Audio enabled state
  useEffect(() => {
    soundEngine.setEnabled(state.soundEnabled);
  }, [state.soundEnabled]);

  const pushLocalToDriveNow = useCallback(
    async (
      snapshot?: PlayerState,
      options?: { bypassGuard?: boolean; isRetry?: boolean }
    ): Promise<{ ok: boolean; error?: string; blocked?: boolean }> => {
      if (!isIdbHydratedRef.current) {
        return { ok: false, error: 'Ожидание загрузки IndexedDB перед синхронизацией.' };
      }

      if (driveRetryTimerRef.current !== null) {
        window.clearTimeout(driveRetryTimerRef.current);
        driveRetryTimerRef.current = null;
      }

      const token = await getAccessToken();
      if (!token) {
        setDriveAutoSyncConfirmed(false);
        setDriveAutoSyncInfo((prev) => ({
          ...prev,
          confirmedInSession: false,
          status: 'needs_reauth',
          errorMessage: 'Обновите доступ Google Drive в 1 клик (данные надёжно сохранены в IndexedDB).',
        }));
        return {
          ok: false,
          error: 'Требуется обновить доступ к Google Drive.',
        };
      }

      setDriveAutoSyncInfo((prev) => ({
        ...prev,
        status: 'syncing',
        errorMessage: undefined,
      }));

      try {
        const targetState = snapshot ?? latestStateRef.current;
        const jsonContent = JSON.stringify(targetState, null, 2);
        const result = await syncStateToDriveCanonicalFile(
          token,
          jsonContent,
          loadDriveSyncMeta(),
          options?.bypassGuard
            ? undefined
            : {
                guardAgainstRegression: true,
                localState: targetState,
                todayDateKey: getTodayIso(),
              }
        );

        if (result.blocked) {
          soundEngine.playError();
          setBlockedDriveConflict({
            file: result.file,
            cloudJson: result.cloudJson,
            cloudState: result.cloudState,
            risk: result.risk,
          });
          setDriveAutoSyncInfo((prev) => ({
            ...prev,
            status: 'error',
            errorMessage:
              'Автоперезапись Drive остановлена: в облаке больше записей. Выберите «Объединить» или «Восстановить из облака».',
          }));
          return {
            ok: false,
            blocked: true,
            error: 'Перезапись заблокирована защитой от потери данных — выберите слияние или восстановление.',
          };
        }

        driveDirtyRef.current = false;
        driveRetryCountRef.current = 0;
        setDriveAutoSyncInfo((prev) => ({
          ...prev,
          confirmedInSession: true,
          initialSyncComplete: true,
          status: 'synced',
          lastSyncedAt: result.meta.lastSyncedAt ?? new Date().toISOString(),
          errorMessage: undefined,
        }));
        return { ok: true };
      } catch (err) {
        if (err instanceof DriveAuthExpiredError) {
          driveRetryCountRef.current = 0;
          setDriveAutoSyncInfo((prev) => ({
            ...prev,
            confirmedInSession: false,
            status: 'needs_reauth',
            errorMessage: err.message,
          }));
          return { ok: false, error: err.message };
        }

        driveDirtyRef.current = true;
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        const nextRetryNum = driveRetryCountRef.current + 1;
        if (!offline && nextRetryNum <= 2) {
          driveRetryCountRef.current = nextRetryNum;
          const delayMs = nextRetryNum === 1 ? 4500 : 12000;
          setDriveAutoSyncInfo((prev) => ({
            ...prev,
            status: 'error',
            errorMessage: `Временный сбой сети — автоповтор синхронизации #${nextRetryNum} (данные сохранены в IndexedDB).`,
          }));
          driveRetryTimerRef.current = window.setTimeout(() => {
            driveRetryTimerRef.current = null;
            void pushLocalToDriveNow(latestStateRef.current, { isRetry: true });
          }, delayMs);
        } else {
          driveRetryCountRef.current = 0;
          const msg = offline
            ? 'Нет сети · изменения сохранены в IndexedDB и отправятся при появлении интернета.'
            : err instanceof Error
              ? err.message
              : 'Ошибка автосинхронизации с Google Drive (данные сохранены в IndexedDB).';
          setDriveAutoSyncInfo((prev) => ({
            ...prev,
            status: 'error',
            errorMessage: msg,
          }));
        }
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Ошибка автосинхронизации с Google Drive.',
        };
      }
    },
    []
  );

  // Primary Hydration Lock gate & background pull+merge from dedicated Google Drive folder
  const pullAndMergeFromDrive = useCallback(
    async (options?: { pushIfChanged?: boolean; silent?: boolean }): Promise<{ ok: boolean; error?: string }> => {
      if (!isIdbHydratedRef.current || drivePullInFlightRef.current) {
        return { ok: false };
      }

      const token = await getAccessToken();
      if (!token) {
        return { ok: false };
      }

      drivePullInFlightRef.current = true;
      lastDrivePullAtRef.current = Date.now();
      if (!options?.silent) {
        setDriveAutoSyncInfo((prev) => ({
          ...prev,
          status: 'checking',
          errorMessage: undefined,
        }));
      }

      try {
        const folder = await findBackupFolder(token);
        let cloudFound = false;
        let finalState = latestStateRef.current;

        if (folder) {
          const latest = await findLatestSyncBackupInFolder(token, folder.id);
          if (latest) {
            cloudFound = true;
            const cloudText = await downloadDriveFileText(token, latest.id);
            const cloudParsed = JSON.parse(cloudText) as Partial<PlayerState>;
            if (cloudParsed && typeof cloudParsed === 'object' && cloudParsed.owner) {
              const hydratedCloud = mergeWithBaseState(cloudParsed, false);
              const merged = mergeWithBaseState(
                deepMergePlayerStates(latestStateRef.current, hydratedCloud),
                false
              );
              merged.lastSavedAt =
                typeof merged.lastSavedAt === 'string' && merged.lastSavedAt
                  ? merged.lastSavedAt
                  : new Date().toISOString();

              storageWriteBlockedRef.current = false;
              latestStateRef.current = merged;
              finalState = merged;
              await persistStateToIdb(merged);
              suppressNextAutoSyncRef.current = true;
              setState(merged);
              updateDriveSyncMeta({
                folderId: folder.id,
                folderName: folder.name,
                fileId: latest.id,
                lastFileName: latest.name,
                lastSyncedAt: latest.modifiedTime ?? new Date().toISOString(),
              });
            }
          }
        }

        // Release Hydration Lock & activate automatic session sync
        setInitialDriveSyncCompleted(true);
        setDriveAutoSyncConfirmed(true);
        const syncedMeta = loadDriveSyncMeta();

        if (!cloudFound || options?.pushIfChanged || driveDirtyRef.current) {
          const pushRes = await pushLocalToDriveNow(finalState, { bypassGuard: true });
          return { ok: pushRes.ok, error: pushRes.error };
        }

        setDriveAutoSyncInfo((prev) => ({
          ...prev,
          confirmedInSession: true,
          initialSyncComplete: true,
          status: 'synced',
          lastSyncedAt: syncedMeta?.lastSyncedAt ?? new Date().toISOString(),
          errorMessage: undefined,
        }));
        return { ok: true };
      } catch (err) {
        if (err instanceof DriveAuthExpiredError) {
          setDriveAutoSyncInfo((prev) => ({
            ...prev,
            confirmedInSession: false,
            initialSyncComplete: false,
            status: 'needs_reauth',
            errorMessage: err.message,
          }));
          return { ok: false, error: err.message };
        }
        const msg =
          err instanceof Error
            ? err.message
            : 'Не удалось проверить папку Google Drive — запись в облако временно приостановлена для защиты данных.';
        if (!options?.silent) {
          setDriveAutoSyncInfo((prev) => ({
            ...prev,
            status: 'error',
            errorMessage: msg,
          }));
        }
        return { ok: false, error: msg };
      } finally {
        drivePullInFlightRef.current = false;
      }
    },
    [persistStateToIdb, pushLocalToDriveNow]
  );

  const pushLocalToSupabaseNow = useCallback(
    async (
      snapshot?: PlayerState,
      options?: {
        keepalive?: boolean;
        allowEmptyReset?: boolean;
        profileOverride?: SupabaseProfileId;
      }
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!isIdbHydratedRef.current) {
        return { ok: false, error: 'Ожидание загрузки локального кэша.' };
      }
      if (!supabaseInitialPullDoneRef.current && !options?.allowEmptyReset) {
        return { ok: false, error: 'Ожидание первичной сверки с Supabase.' };
      }

      const targetProfile = options?.profileOverride ?? supabaseProfileRef.current;
      const targetState = snapshot ?? latestStateRef.current;

      if (!options?.keepalive) {
        setSupabaseSyncInfo((prev) => ({
          ...prev,
          profileId: targetProfile,
          status: 'syncing',
          errorMessage: undefined,
        }));
      }

      const res = await upsertPlayerStateToSupabase(targetProfile, targetState, {
        keepalive: options?.keepalive,
        allowEmptyReset: options?.allowEmptyReset,
      });

      if (res.ok) {
        supabaseDirtyRef.current = false;
        lastSupabasePushedStateRef.current = targetState;
        setSupabaseSyncInfo((prev) => ({
          ...prev,
          profileId: targetProfile,
          status: 'synced',
          initialPullDone: true,
          lastSyncedAt: res.updatedAt ?? new Date().toISOString(),
          errorMessage: undefined,
        }));
        return { ok: true };
      }

      if (res.skippedEmpty) {
        return { ok: false, error: res.error };
      }

      supabaseDirtyRef.current = true;
      setSupabaseSyncInfo((prev) => ({
        ...prev,
        profileId: targetProfile,
        status: res.offline ? 'offline' : 'error',
        errorMessage: res.error,
      }));
      return { ok: false, error: res.error };
    },
    []
  );

  const pullAndSyncFromSupabase = useCallback(
    async (options?: {
      profileOverride?: SupabaseProfileId;
      pushIfLocalNewer?: boolean;
      replaceLocal?: boolean;
      silent?: boolean;
    }): Promise<{ ok: boolean; error?: string }> => {
      if (!isIdbHydratedRef.current || supabasePullInFlightRef.current) {
        return { ok: false };
      }

      const targetProfile = options?.profileOverride ?? supabaseProfileRef.current;
      supabasePullInFlightRef.current = true;
      lastSupabasePullAtRef.current = Date.now();

      if (!options?.silent) {
        setSupabaseSyncInfo((prev) => ({
          ...prev,
          profileId: targetProfile,
          status: 'loading',
          errorMessage: undefined,
        }));
      }

      try {
        const res = await fetchPlayerStateFromSupabase(targetProfile);
        // Abort apply if user switched profile while fetch was in flight
        if (supabaseProfileRef.current !== targetProfile) {
          return { ok: false };
        }

        if (!res.ok) {
          setSupabaseSyncInfo((prev) => ({
            ...prev,
            profileId: targetProfile,
            status: res.offline ? 'offline' : 'error',
            errorMessage: res.error,
          }));
          return { ok: false, error: res.error };
        }

        const localNow = latestStateRef.current;
        const localIsEmpty = isLikelyEmptyDefaultState(localNow);

        if (res.row && !isLikelyEmptyDefaultState(res.row.state)) {
          const hydratedCloud = mergeWithBaseState(res.row.state, false);
          let nextState: PlayerState;
          let shouldPushBack = false;

          if (options?.replaceLocal || localIsEmpty) {
            nextState = mergeWithBaseState(hydratedCloud, true);
            shouldPushBack =
              nextState.lastActiveDate !== hydratedCloud.lastActiveDate ||
              nextState.streakDays !== hydratedCloud.streakDays;
          } else {
            const cmp = compareLocalVsDriveTimestamps(
              localNow.lastSavedAt,
              res.row.updated_at,
              hydratedCloud.lastSavedAt
            );
            nextState = mergeWithBaseState(deepMergePlayerStates(localNow, hydratedCloud), false);
            shouldPushBack = Boolean(
              options?.pushIfLocalNewer &&
                (cmp.relation === 'local_newer' || supabaseDirtyRef.current)
            );
          }

          storageWriteBlockedRef.current = false;
          latestStateRef.current = nextState;
          await persistStateToIdb(nextState, {
            allowStarterReset: Boolean(options?.replaceLocal),
          });
          suppressNextAutoSyncRef.current = true;
          suppressNextSupabasePushRef.current = true;
          setState(nextState);
          supabaseInitialPullDoneRef.current = true;

          if (shouldPushBack) {
            const pushRes = await pushLocalToSupabaseNow(nextState, {
              profileOverride: targetProfile,
            });
            return { ok: pushRes.ok, error: pushRes.error };
          }

          supabaseDirtyRef.current = false;
          lastSupabasePushedStateRef.current = nextState;
          setSupabaseSyncInfo((prev) => ({
            ...prev,
            profileId: targetProfile,
            status: 'synced',
            initialPullDone: true,
            lastSyncedAt: res.row?.updated_at ?? nextState.lastSavedAt ?? new Date().toISOString(),
            errorMessage: undefined,
          }));
          return { ok: true };
        }

        // Cloud row does not exist yet for this profile -> release lock and seed from local if non-empty
        supabaseInitialPullDoneRef.current = true;
        if (!localIsEmpty && !options?.replaceLocal) {
          const pushRes = await pushLocalToSupabaseNow(localNow, {
            profileOverride: targetProfile,
          });
          return { ok: pushRes.ok, error: pushRes.error };
        }
        if (options?.replaceLocal && !localIsEmpty) {
          const pushRes = await pushLocalToSupabaseNow(localNow, {
            profileOverride: targetProfile,
          });
          return { ok: pushRes.ok, error: pushRes.error };
        }

        supabaseDirtyRef.current = false;
        setSupabaseSyncInfo((prev) => ({
          ...prev,
          profileId: targetProfile,
          status: 'synced',
          initialPullDone: true,
          errorMessage: undefined,
        }));
        return { ok: true };
      } finally {
        supabasePullInFlightRef.current = false;
      }
    },
    [persistStateToIdb, pushLocalToSupabaseNow]
  );

  const handleSwitchSupabaseProfile = useCallback(
    async (mode: SupabaseProfileId | 'auto') => {
      soundEngine.playClick();
      if (supabaseDebounceTimerRef.current !== null) {
        window.clearTimeout(supabaseDebounceTimerRef.current);
        supabaseDebounceTimerRef.current = null;
      }

      setSupabaseEnvOverride(mode === 'auto' ? null : mode);
      const nextEnv = resolveSupabaseEnv();
      const targetProfile = nextEnv.profileId;

      supabaseProfileRef.current = targetProfile;
      supabaseInitialPullDoneRef.current = false;
      supabaseDirtyRef.current = false;
      lastSupabasePushedStateRef.current = null;
      setActiveStorageNamespace(targetProfile);

      setSupabaseSyncInfo({
        profileId: targetProfile,
        envSource: nextEnv.source,
        envReason: nextEnv.reason,
        status: 'loading',
        initialPullDone: false,
      });

      // Immediately switch local view to target profile's isolated local cache (never leaking dev into prod)
      const localSnaps = await readAllLocalRecoverySnapshots();
      const liveSnaps = selectLiveBootSnapshots(localSnaps);
      let localTarget: PlayerState | null = null;
      for (const snap of liveSnaps) {
        const candidate = mergeWithBaseState(snap.state, false);
        localTarget = localTarget
          ? mergeWithBaseState(deepMergePlayerStates(localTarget, candidate), false)
          : candidate;
      }
      const nextLocalState = mergeWithBaseState(localTarget ?? {}, true);
      latestStateRef.current = nextLocalState;
      suppressNextAutoSyncRef.current = true;
      suppressNextSupabasePushRef.current = true;
      setState(nextLocalState);

      await pullAndSyncFromSupabase({
        profileOverride: targetProfile,
        replaceLocal: true,
        pushIfLocalNewer: false,
        silent: false,
      });
    },
    [pullAndSyncFromSupabase]
  );

  // Automatic initial pull from Supabase right after local cache hydrates
  useEffect(() => {
    if (!idbHydrated) return;
    void pullAndSyncFromSupabase({ pushIfLocalNewer: true, silent: false });
  }, [idbHydrated, pullAndSyncFromSupabase]);

  // Automatic initial pull+merge whenever IndexedDB is ready AND Drive token becomes available
  useEffect(() => {
    if (!idbHydrated) return;

    const handleAuthOrReady = () => {
      const meta = loadDriveSyncMeta();
      const confirmed = isDriveAutoSyncConfirmed();
      const initialDone = isInitialDriveSyncCompleted();
      setDriveAutoSyncInfo((prev) => ({
        ...prev,
        confirmedInSession: confirmed,
        initialSyncComplete: initialDone,
        lastSyncedAt: meta?.lastSyncedAt ?? prev.lastSyncedAt,
        status: !confirmed && prev.status === 'syncing' ? 'idle' : prev.status,
      }));

      void (async () => {
        const token = await getAccessToken();
        if (token && !isInitialDriveSyncCompleted()) {
          await pullAndMergeFromDrive({ pushIfChanged: true, silent: false });
        }
      })();
    };

    handleAuthOrReady();
    window.addEventListener(DRIVE_AUTH_EVENT, handleAuthOrReady);
    return () => window.removeEventListener(DRIVE_AUTH_EVENT, handleAuthOrReady);
  }, [idbHydrated, pullAndMergeFromDrive]);

  // Automatic background sync on visibilitychange, pagehide, focus, and online events
  useEffect(() => {
    if (!idbHydrated) return;

    const flushLocalAndCloud = () => {
      if (!storageWriteBlockedRef.current && isIdbHydratedRef.current) {
        flushPendingIdbWrite(latestStateRef.current);
      }
      if (supabaseDebounceTimerRef.current !== null) {
        window.clearTimeout(supabaseDebounceTimerRef.current);
        supabaseDebounceTimerRef.current = null;
      }
      if (
        supabaseInitialPullDoneRef.current &&
        (supabaseDirtyRef.current || lastSupabasePushedStateRef.current !== latestStateRef.current)
      ) {
        void pushLocalToSupabaseNow(latestStateRef.current, { keepalive: true });
      }
      if (
        driveDirtyRef.current &&
        isDriveAutoSyncConfirmed() &&
        isInitialDriveSyncCompleted()
      ) {
        if (autoSyncTimerRef.current !== null) {
          window.clearTimeout(autoSyncTimerRef.current);
          autoSyncTimerRef.current = null;
        }
        void pushLocalToDriveNow(latestStateRef.current);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushLocalAndCloud();
        return;
      }

      if (document.visibilityState === 'visible') {
        const supaElapsed = Date.now() - lastSupabasePullAtRef.current;
        if (!supabaseInitialPullDoneRef.current || supaElapsed >= 15_000) {
          void pullAndSyncFromSupabase({
            pushIfLocalNewer: supabaseDirtyRef.current,
            silent: true,
          });
        }
        const elapsed = Date.now() - lastDrivePullAtRef.current;
        if (elapsed >= 20_000) {
          void pullAndMergeFromDrive({ pushIfChanged: driveDirtyRef.current, silent: true });
        }
      }
    };

    const handlePageHide = () => {
      flushLocalAndCloud();
    };

    const handleBeforeUnload = () => {
      flushLocalAndCloud();
    };

    const handleFocus = () => {
      const supaElapsed = Date.now() - lastSupabasePullAtRef.current;
      if (!supabaseInitialPullDoneRef.current || supaElapsed >= 20_000) {
        void pullAndSyncFromSupabase({
          pushIfLocalNewer: supabaseDirtyRef.current,
          silent: true,
        });
      }
      const elapsed = Date.now() - lastDrivePullAtRef.current;
      if (elapsed >= 25_000) {
        void pullAndMergeFromDrive({ pushIfChanged: driveDirtyRef.current, silent: true });
      }
    };

    const handleOnline = () => {
      void pullAndSyncFromSupabase({ pushIfLocalNewer: true, silent: true });
      void pullAndMergeFromDrive({ pushIfChanged: true, silent: true });
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
    };
  }, [
    idbHydrated,
    pullAndMergeFromDrive,
    pullAndSyncFromSupabase,
    pushLocalToDriveNow,
    pushLocalToSupabaseNow,
  ]);

  // Clean up any pending retry timer on unmount
  useEffect(() => {
    return () => {
      if (driveRetryTimerRef.current !== null) {
        window.clearTimeout(driveRetryTimerRef.current);
      }
    };
  }, []);

  const handleConfirmSessionAutoSync = useCallback(
    (enabled: boolean, options?: { syncNow?: boolean }) => {
      if (!enabled) {
        setDriveAutoSyncConfirmed(false);
        setDriveAutoSyncInfo((prev) => ({
          ...prev,
          confirmedInSession: false,
          status: 'idle',
          errorMessage: undefined,
        }));
        return;
      }

      void (async () => {
        const token = await getAccessToken();
        if (!token) {
          setDriveAutoSyncConfirmed(false);
          setDriveAutoSyncInfo((prev) => ({
            ...prev,
            confirmedInSession: false,
            status: 'needs_reauth',
            errorMessage: 'Войдите в Google Drive — после этого автосинхронизация заработает автоматически.',
          }));
          return;
        }

        if (!isInitialDriveSyncCompleted()) {
          await pullAndMergeFromDrive({
            pushIfChanged: options?.syncNow !== false,
            silent: false,
          });
          return;
        }

        setDriveAutoSyncConfirmed(true);
        const isNowConfirmed = isDriveAutoSyncConfirmed();
        setDriveAutoSyncInfo((prev) => ({
          ...prev,
          confirmedInSession: isNowConfirmed,
          initialSyncComplete: isInitialDriveSyncCompleted(),
          errorMessage: undefined,
        }));
        if (isNowConfirmed && options?.syncNow !== false) {
          void pushLocalToDriveNow(latestStateRef.current);
        }
      })();
    },
    [pullAndMergeFromDrive, pushLocalToDriveNow]
  );

  // Autosave to IndexedDB + fast debounced (1.2s) auto-sync to Supabase & Google Drive once Hydration Lock is cleared
  useEffect(() => {
    if (!idbHydrated || storageWriteBlockedRef.current) {
      return;
    }

    if (lastPersistedStateRef.current !== state && lastQueuedPersistStateRef.current !== state) {
      void persistStateToIdb(state);
    }

    // 1. Supabase cloud autosave (primary cloud source of truth)
    if (suppressNextSupabasePushRef.current) {
      suppressNextSupabasePushRef.current = false;
    } else {
      supabaseDirtyRef.current = true;
      if (supabaseInitialPullDoneRef.current) {
        if (supabaseDebounceTimerRef.current !== null) {
          window.clearTimeout(supabaseDebounceTimerRef.current);
        }
        supabaseDebounceTimerRef.current = window.setTimeout(() => {
          supabaseDebounceTimerRef.current = null;
          void pushLocalToSupabaseNow(latestStateRef.current);
        }, 1200);
      }
    }

    // 2. Optional Google Drive mirror autosave
    if (suppressNextAutoSyncRef.current) {
      suppressNextAutoSyncRef.current = false;
    } else {
      driveDirtyRef.current = true;
      if (driveAutoSyncInfo.confirmedInSession && driveAutoSyncInfo.initialSyncComplete) {
        if (autoSyncTimerRef.current !== null) {
          window.clearTimeout(autoSyncTimerRef.current);
        }
        autoSyncTimerRef.current = window.setTimeout(() => {
          autoSyncTimerRef.current = null;
          void pushLocalToDriveNow(latestStateRef.current);
        }, 1200);
      }
    }

    return () => {
      if (supabaseDebounceTimerRef.current !== null) {
        window.clearTimeout(supabaseDebounceTimerRef.current);
      }
      if (autoSyncTimerRef.current !== null) {
        window.clearTimeout(autoSyncTimerRef.current);
      }
    };
  }, [
    idbHydrated,
    state,
    driveAutoSyncInfo.confirmedInSession,
    driveAutoSyncInfo.initialSyncComplete,
    persistStateToIdb,
    pushLocalToDriveNow,
    pushLocalToSupabaseNow,
  ]);

  const spawnParticle = useCallback(
    (x: number, y: number, text: string, subtext?: string, tone: XpParticle['tone'] = 'gold') => {
      const id = `pt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const clampedX = Math.max(85, Math.min(window.innerWidth - 85, x));
      const clampedY = Math.max(84, Math.min(window.innerHeight - 70, y));
      setParticles((prev) => [...prev, { id, x: clampedX, y: clampedY, text, subtext, tone }]);
      setHudImpulse({
        id: Date.now() + Math.floor(Math.random() * 1000),
        tone: tone === 'boss' ? 'terracotta' : tone === 'emerald' ? 'emerald' : 'gold',
        label: text,
      });
      window.setTimeout(() => {
        setParticles((prev) => prev.filter((p) => p.id !== id));
      }, tone === 'boss' ? 1500 : 1300);
    },
    []
  );

  // Core 7-layer action reward applicator (strict Proof-of-Action Tiers + factual Auto-C + cross-screen anti-farm + cascade)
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
        artifactUrl?: string;
        hasPhoto?: boolean;
        hasTimerOrStructuredLog?: boolean;
        hasVoiceInput?: boolean;
        minRequiredTier?: ProofTierId;
        actionKey?: string;
        isoDateOverride?: string;
        beforeAfter?: ActionOutcomeCard['beforeAfter'];
        extraUpdater?: (draft: PlayerState, earnedXp: number) => PlayerState;
      }
    ) => {
      const proofEval = evaluateProofEvidence({
        proofText,
        artifactUrl: options?.artifactUrl,
        hasPhoto: options?.hasPhoto,
        hasTimerOrStructuredLog: options?.hasTimerOrStructuredLog,
        hasVoiceInput: options?.hasVoiceInput,
        minRequiredTier: options?.minRequiredTier,
      });
      const trimmedProof = proofText.trim();
      if (!proofEval.meetsRequirement || autoResult.c <= 0 || baseXp <= 0) {
        soundEngine.playError();
        return;
      }

      setState((prev) => {
        if (options?.actionKey && findActiveLedgerEntry(prev.eventLog, options.actionKey)) {
          soundEngine.playClick();
          return options.extraUpdater ? options.extraUpdater(prev, 0) : prev;
        }

        const prevLevelInfo = getLevelInfo(prev.totalXp, prev);
        const prevLevel = prevLevelInfo.level;
        const score = calculateActionScore(prev, baseXp, category, autoResult.c, {
          title,
          proofText: trimmedProof,
          artifactUrl: proofEval.resolvedArtifactUrl,
          hasPhoto: options?.hasPhoto,
          hasTimerOrStructuredLog: options?.hasTimerOrStructuredLog,
          hasVoiceInput: options?.hasVoiceInput,
          proofTierOverride: proofEval.tier,
        });
        if (score.finalXp <= 0 && !score.hardCappedToZero) {
          return prev;
        }

        const nextBaseStats = { ...prev.baseStats };
        const statSummaryParts: string[] = [];

        for (const [k, delta] of Object.entries(score.statDeltas) as [StatKey, number][]) {
          nextBaseStats[k] = Math.min(100, Number((nextBaseStats[k] + delta).toFixed(2)));
          statSummaryParts.push(`${STAT_META[k].short} +${delta.toFixed(1)}`);
        }

        const nextTotalXp = prev.totalXp + score.finalXp;
        const nowLabel = formatNow();
        const nowIso = new Date().toISOString();
        const outcomeKind: ActionOutcomeCard['kind'] =
          options?.outcomeKind ??
          (options?.eventType === 'recovery'
            ? 'recovery'
            : options?.eventType === 'finance'
              ? 'finance'
              : options?.eventType === 'stat'
                ? 'stat'
                : 'quest');

        const resolvedArtifactUrl = proofEval.resolvedArtifactUrl;

        const todayKeyNow = options?.isoDateOverride || getTodayIso();
        const nextGoalArtifacts = resolvedArtifactUrl
          ? upsertGoalArtifactList(prev.goalArtifacts, {
              id: `art_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
              url: resolvedArtifactUrl,
              title,
              dateKey: todayKeyNow,
              timestamp: nowLabel,
            })
          : prev.goalArtifacts;

        const appliedResDeltas = score.resourceDelta;

        const createdEvent: EventLogEntry = {
          id: createEventId('ev'),
          timestamp: nowLabel,
          isoDate: todayKeyNow,
          recordedAt: nowIso,
          ...(options?.actionKey ? { actionKey: options.actionKey } : {}),
          semanticActionTag: score.semanticActionTag,
          title,
          detail: `Факт: ${autoResult.factSummary} → Авто-C ${autoResult.c.toFixed(1)}× (${autoResult.tierLabel}) · Улика: ${score.proofTierLabel} · ${score.antiFarmSummary}`,
          proofText: trimmedProof,
          proofTier: score.proofTier,
          proofTierMultiplier: score.proofTierMult,
          ...(resolvedArtifactUrl
            ? {
                artifactUrl: resolvedArtifactUrl,
                artifactLabel: formatArtifactLabel(resolvedArtifactUrl),
              }
            : {}),
          formula: score.formulaText,
          xpDelta: score.finalXp,
          statDeltas: score.statDeltas,
          resourceDeltas: appliedResDeltas,
          type: options?.eventType ?? 'quest',
        };

        let next: PlayerState = {
          ...prev,
          totalXp: nextTotalXp,
          baseStats: nextBaseStats,
          goalArtifacts: nextGoalArtifacts,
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
            hp: Math.min(100, Math.max(0, Math.round(prev.resources.hp + appliedResDeltas.hp))),
            mana: Math.min(100, Math.max(0, Math.round(prev.resources.mana + appliedResDeltas.mana))),
            spirit: Math.min(100, Math.max(0, Math.round(prev.resources.spirit + appliedResDeltas.spirit))),
          },
          eventLog: appendEventToLog(prev.eventLog, createdEvent),
          lastSavedAt: nowIso,
        };

        if (options?.extraUpdater) {
          next = options.extraUpdater(next, score.finalXp);
        }

        const nextLevelInfo = getLevelInfo(next.totalXp, next);
        const nextLevel = nextLevelInfo.level;

        if (score.hardCappedToZero) {
          soundEngine.playClick();
          spawnParticle(coords.x, coords.y, '0 XP (лимит)', 'Повтор записан в Хронику', 'sky');
        } else if (nextLevel > prevLevel) {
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
            nextLevelInfo.gateBlocked
              ? `XP в запасе · Ворота Ур.${nextLevel + 1}`
              : statSummaryParts.join(' · '),
            options?.eventType === 'recovery' ? 'emerald' : 'gold'
          );
        }

        const gateHint =
          nextLevelInfo.gateBlocked && nextLevelInfo.nextLevelGate
            ? `XP накоплен, но Ур. ${nextLevel + 1} ждёт ворота: ${nextLevelInfo.nextLevelGate.missingRequirements
                .map((m) => m.label)
                .join(' · ')}`
            : undefined;

        const outcomeCard: ActionOutcomeCard = {
          id: `out_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          timestamp: nowLabel,
          kind: outcomeKind,
          title,
          factSummary: `${autoResult.factSummary} · Авто-C ${autoResult.c.toFixed(1)}× (${autoResult.tierLabel}) · ${score.cascadeReason}`,
          proofText: trimmedProof,
          proofTierLabel: score.proofTierLabel,
          xpDelta: score.finalXp,
          multiplierText: score.hardCappedToZero
            ? '0 XP · анти-фарм повторов'
            : `Множитель ×${score.totalMultiplier}`,
          statDeltas: score.statDeltas,
          resourceDeltas: appliedResDeltas,
          formulaText: score.formulaText,
          highlightText:
            options?.highlightText ??
            (score.hardCappedToZero
              ? score.antiFarmSummary
              : nextLevel > prevLevel
                ? `Ворота пройдены! Новый уровень: Ур. ${prevLevel} → Ур. ${nextLevel}!`
                : gateHint ?? score.restrictionHint),
          ...(resolvedArtifactUrl ? { artifactUrl: resolvedArtifactUrl } : {}),
          beforeAfter: options?.beforeAfter,
        };

        return commitImmediateState({
          ...next,
          lastOutcomeCard: outcomeCard,
        });
      });
    },
    [commitImmediateState, spawnParticle]
  );

  // Navigation & Global Toggles
  const handleSelectTab = (tab: TabId) => {
    soundEngine.playClick();
    setActiveDrawerGroup(resolveDrawerGroupForTab(tab));
    setActiveDrawerTab(tab);
  };

  const handleOpenDrawer = (group: DrawerGroupId, tab?: DrawerTabId) => {
    soundEngine.playClick();
    setActiveDrawerGroup(group);
    setActiveDrawerTab(tab ?? (group === 'day' ? 'day_season' : group === 'body' ? 'trainer_food' : group === 'finance' ? 'finance' : group === 'system' ? 'tree_stats' : 'cause_log'));
  };

  const handleCloseDrawer = () => {
    setActiveDrawerTab(null);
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

  const handleUpdateAvatar3DSettings = useCallback((patch: Partial<Avatar3DSettings>) => {
    const nowIso = new Date().toISOString();
    setState((prev) => {
      const current = normalizeAvatar3DSettings(prev.avatar3d);
      const merged = normalizeAvatar3DSettings({
        ...current,
        ...patch,
        updatedAt: nowIso,
      });
      return {
        ...prev,
        avatar3d: merged,
        lastSavedAt: nowIso,
      };
    });
  }, []);

  const handleUpdateBodyMetrics = useCallback(
    (metrics: { weightKg?: number; bodyFatPct?: number }) => {
      soundEngine.playClick();
      const nowIso = new Date().toISOString();
      setState((prev) => ({
        ...prev,
        owner: {
          ...prev.owner,
          ...(typeof metrics.weightKg === 'number' && Number.isFinite(metrics.weightKg)
            ? { weightKg: Number(Math.max(45, Math.min(140, metrics.weightKg)).toFixed(1)) }
            : {}),
          ...(typeof metrics.bodyFatPct === 'number' && Number.isFinite(metrics.bodyFatPct)
            ? { bodyFatPct: Number(Math.max(5, Math.min(45, metrics.bodyFatPct)).toFixed(1)) }
            : {}),
        },
        lastSavedAt: nowIso,
      }));
    },
    []
  );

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

  const handleLogQuickAction = (
    payload: QuickActionSubmitPayload,
    coords: { x: number; y: number }
  ) => {
    const cleanTitle = payload.title.trim();
    if (cleanTitle.length < 2) {
      soundEngine.playError();
      return;
    }

    const cleanNote = payload.note?.trim() ?? '';
    const resolvedArtifactUrl =
      normalizeArtifactUrl(payload.artifactUrl) ?? extractArtifactUrlFromText(cleanNote);
    const submitSig = `${payload.classification.actionKey}|${payload.classification.polarity}|${cleanTitle}|${cleanNote}|${resolvedArtifactUrl ?? ''}`;
    const nowMs = Date.now();
    if (
      lastQuickActionSubmitRef.current &&
      lastQuickActionSubmitRef.current.sig === submitSig &&
      nowMs - lastQuickActionSubmitRef.current.at < 1200
    ) {
      return;
    }
    lastQuickActionSubmitRef.current = { sig: submitSig, at: nowMs };

    const todayKey = getTodayIso();
    const nowLabel = formatNow();
    const nowIso = new Date().toISOString();

    setState((prev) => {
      const resolvedUrlPreview =
        normalizeArtifactUrl(payload.artifactUrl) ??
        extractArtifactUrlFromText(payload.note ?? payload.title);
      const evalResult = evaluateQuickActionOutcome(prev, {
        title: cleanTitle,
        note: payload.note,
        artifactUrl: resolvedUrlPreview,
        classification: payload.classification,
        manualOverride: payload.manualOverride,
        todayDateKey: todayKey,
      });

      const isNegative = evalResult.polarity === 'negative';
      const prevLevel = getLevelInfo(prev.totalXp, prev).level;
      const nextTotalXp = prev.totalXp + (isNegative ? 0 : evalResult.xpDelta);
      const nextLevel = getLevelInfo(nextTotalXp, { ...prev, totalXp: nextTotalXp }).level;

      const nextBaseStats = { ...prev.baseStats };
      for (const [k, delta] of Object.entries(evalResult.statDeltas) as [StatKey, number][]) {
        if (typeof delta === 'number' && delta !== 0) {
          nextBaseStats[k] = Math.min(100, Math.max(1, Number((nextBaseStats[k] + delta).toFixed(2))));
        }
      }

      const nextResources = {
        hp: Math.min(100, Math.max(0, Math.round(prev.resources.hp + (evalResult.resourceDeltas.hp ?? 0)))),
        mana: Math.min(100, Math.max(0, Math.round(prev.resources.mana + (evalResult.resourceDeltas.mana ?? 0)))),
        spirit: Math.min(100, Math.max(0, Math.round(prev.resources.spirit + (evalResult.resourceDeltas.spirit ?? 0)))),
      };

      const statText = formatStatDeltasSummary(evalResult.statDeltas);
      const resText = formatResourceDeltasSummary(evalResult.resourceDeltas);

      if (isNegative) {
        soundEngine.playError();
      } else if (nextLevel > prevLevel) {
        soundEngine.playLevelUp();
        spawnParticle(coords.x, coords.y - 24, `УРОВЕНЬ ${nextLevel}!`, `+${evalResult.xpDelta} XP`, 'emerald');
      } else if (evalResult.xpDelta > 0) {
        soundEngine.playXpGain();
        spawnParticle(
          coords.x,
          coords.y,
          `+${evalResult.xpDelta} XP`,
          statText || resText || evalResult.domainLabel,
          'gold'
        );
      } else {
        soundEngine.playClick();
      }

      const recordId = `qa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const quickRecord: QuickActionRecord = {
        id: recordId,
        timestamp: nowLabel,
        isoDate: todayKey,
        presetId: evalResult.presetId,
        actionKey: evalResult.actionKey,
        title: evalResult.title,
        note: payload.note,
        ...(resolvedArtifactUrl ? { artifactUrl: resolvedArtifactUrl } : {}),
        domain: evalResult.domain,
        domainLabel: evalResult.domainLabel,
        polarity: evalResult.polarity,
        category: evalResult.category,
        manualOverride: evalResult.manualOverride,
        classificationReason: evalResult.classificationReason,
        xpDelta: evalResult.xpDelta,
        statDeltas: evalResult.statDeltas,
        resourceDeltas: evalResult.resourceDeltas,
        buffDebuffLabel: evalResult.buffDebuffLabel,
        actionStreak: evalResult.actionStreak,
        repeatTodayCount: evalResult.repeatTodayCount,
        antiFarmMultiplier: evalResult.antiFarmMultiplier,
        causalFormula: evalResult.causalFormula,
      };

      const nextStreaks = { ...(prev.quickActionStreaks ?? {}) };
      if (!isNegative) {
        nextStreaks[evalResult.actionKey] = {
          count: evalResult.actionStreak,
          lastDate: todayKey,
        };
      }

      const nextTodayCounts = {
        ...(prev.quickActionTodayCounts ?? {}),
        [evalResult.actionKey]: {
          date: todayKey,
          count: evalResult.repeatTodayCount,
        },
      };

      const nextTodayCategoryCounts = isNegative
        ? prev.todayCategoryCounts
        : {
            ...prev.todayCategoryCounts,
            [evalResult.category]: (prev.todayCategoryCounts[evalResult.category] ?? 0) + 1,
          };

      const classificationTag = `${evalResult.domainLabel} (${isNegative ? '−' : '+'})`;
      const detailParts = [
        evalResult.classificationReason,
        !isNegative ? `Серия действия: ${evalResult.actionStreak} дн.` : null,
        `Повтор за день: #${evalResult.repeatTodayCount}`,
        evalResult.buffDebuffLabel,
      ].filter(Boolean);

      const outcomeCard: ActionOutcomeCard = {
        id: `out_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        timestamp: nowLabel,
        kind: 'quick_action',
        title: `${isNegative ? '−' : '+'} ${evalResult.title}`,
        factSummary: `${classificationTag} · Повтор #${evalResult.repeatTodayCount}${!isNegative ? ` · Серия ${evalResult.actionStreak} дн.` : ''}`,
        proofText: payload.note ? payload.note : `${evalResult.title} (${evalResult.classificationReason})`,
        proofTierLabel: evalResult.proofTierLabel,
        xpDelta: evalResult.xpDelta,
        multiplierText: isNegative
          ? '0 XP · вредная привычка'
          : `Анти-фарм ×${evalResult.antiFarmMultiplier.toFixed(2)}`,
        statDeltas: evalResult.statDeltas,
        resourceDeltas: evalResult.resourceDeltas,
        formulaText: evalResult.causalFormula,
        highlightText:
          nextLevel > prevLevel
            ? `Новый уровень: Ур. ${prevLevel} → Ур. ${nextLevel}!`
            : evalResult.buffDebuffLabel,
        ...(resolvedArtifactUrl ? { artifactUrl: resolvedArtifactUrl } : {}),
      };

      const nextGoalArtifacts =
        resolvedArtifactUrl && !isNegative
          ? upsertGoalArtifactList(prev.goalArtifacts, {
              id: `art_${recordId}`,
              url: resolvedArtifactUrl,
              title: evalResult.title,
              goalRef: evalResult.domainLabel,
              dateKey: todayKey,
              timestamp: nowLabel,
            })
          : prev.goalArtifacts;

      const nextState: PlayerState = {
        ...prev,
        totalXp: nextTotalXp,
        baseStats: nextBaseStats,
        resources: nextResources,
        todayCategoryCounts: nextTodayCategoryCounts,
        quickActionLog: [quickRecord, ...(prev.quickActionLog ?? [])].slice(0, 100),
        quickActionStreaks: nextStreaks,
        quickActionTodayCounts: nextTodayCounts,
        goalArtifacts: nextGoalArtifacts,
        lastOutcomeCard: outcomeCard,
        lastAutoDifficulty: isNegative
          ? prev.lastAutoDifficulty
          : {
              factSummary: `${evalResult.title} (${evalResult.domainLabel})`,
              c: evalResult.effectiveDifficultyC,
              tierLabel: `Быстрый факт · повтор #${evalResult.repeatTodayCount}`,
              category: evalResult.category,
              formulaText: evalResult.causalFormula,
            },
        eventLog: [
          {
            id: `ev_${recordId}`,
            timestamp: nowLabel,
            isoDate: todayKey,
            recordedAt: nowIso,
            semanticActionTag: evalResult.semanticActionTag,
            title: `${isNegative ? '−' : '+'} ${evalResult.title}`,
            detail: detailParts.join(' · '),
            proofText: payload.note,
            proofTier: evalResult.proofTier,
            proofTierMultiplier: evalResult.proofTierMult,
            ...(resolvedArtifactUrl
              ? {
                  artifactUrl: resolvedArtifactUrl,
                  artifactLabel: formatArtifactLabel(resolvedArtifactUrl),
                }
              : {}),
            formula: evalResult.causalFormula,
            classificationLabel: classificationTag,
            xpDelta: evalResult.xpDelta,
            statDeltas: evalResult.statDeltas,
            resourceDeltas: evalResult.resourceDeltas,
            type: 'quick_action',
          },
          ...prev.eventLog,
        ],
        lastSavedAt: nowIso,
      };

      return commitImmediateState(nextState);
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
        hasTimerOrStructuredLog: true,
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
          hasTimerOrStructuredLog: true,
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
      recoveryProgress: createInitialRecoveryProgress(2),
    };

    setState((prev) => ({
      ...prev,
      // Honest penalty: reset active streak & morale boost, activate 0.75x debuff + 0% sets + 3-step Recovery Quest, KEEP ALL totalXp & history!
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
        multiplierText: 'Дебафф 0.75× · Сеты 0% · Запущен 3-шаговый Квест возврата',
        highlightText: `Обязательный Квест возврата (0/3): ${quest.trimmed}`,
      },
      eventLog: appendEventToLog(prev.eventLog, {
        id: createEventId('ev_rel'),
        timestamp: record.timestamp,
        isoDate: record.isoDate,
        recordedAt: new Date().toISOString(),
        title: `Срыв зафиксирован: ${categoryLabel}`,
        detail: `Потеряно: ${lost.trimmed} · Серия сброшена до 0, активен дебафф 0.75×, сет-бонусы 0%, запущен обязательный 3-шаговый Квест возврата (накопленный XP сохранён).`,
        proofText: happened.trimmed,
        formula: 'Срыв → множитель 0.75× · сеты 0% · ворота уровней закрыты до 3/3 шагов Квеста возврата',
        type: 'relapse',
      }),
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleAdvanceRecoveryQuestStep = (
    step: 1 | 2 | 3,
    proofText: string,
    coords: { x: number; y: number }
  ): { ok: boolean; message?: string } => {
    const proofEval = evaluateProofEvidence({
      proofText,
      minRequiredTier: 'log_timer',
      minLength: 12,
    });
    const currState = latestStateRef.current;
    if (!proofEval.meetsRequirement || !currState.relapseControl.debuffActive) {
      soundEngine.playError();
      return {
        ok: false,
        message:
          proofEval.rejectionReason ??
          'Для шага Квеста возврата нужен факт уровня T2+ (конкретные цифры, время сна, минуты разряда или ссылка).',
      };
    }
    const proofCheck = { valid: true, trimmed: proofText.trim() };

    const activeRelapse = currState.relapseControl.history.find(
      (r) => r.id === currState.relapseControl.activeRelapseId && !r.resolved
    );
    if (!activeRelapse) {
      soundEngine.playError();
      return { ok: false, message: 'Активная запись срыва не найдена.' };
    }

    const progress = normalizeRelapseRecoveryProgress(activeRelapse);
    const todayIso = getTodayIso();
    const nowStr = formatNow();

    if (step === 1) {
      if (progress.step1DigitalSilenceSleep.completed) {
        return { ok: false, message: 'Шаг 1 уже выполнен.' };
      }
      applyScoredAction(
        `Квест возврата · Шаг 1/3: цифровая тишина и режим сна (${activeRelapse.categoryLabel})`,
        'meditation_thoughts',
        20,
        coords,
        { c: 1.0, tierLabel: 'Возврат · Шаг 1/3', factSummary: 'Отсечение триггера + режим сна' },
        proofCheck.trimmed,
        {
          eventType: 'recovery',
          actionKey: `recovery_step:${activeRelapse.id}:step1`,
          highlightText: 'Шаг 1/3 закрыт! Откройте Шаг 2: жёсткий разбор причин + физический разряд.',
          extraUpdater: (draft) => ({
            ...draft,
            resources: {
              ...draft.resources,
              mana: Math.min(100, draft.resources.mana + 5),
              spirit: Math.min(100, draft.resources.spirit + 4),
            },
            relapseControl: {
              ...draft.relapseControl,
              history: draft.relapseControl.history.map((item) => {
                if (item.id !== activeRelapse.id) return item;
                const p = normalizeRelapseRecoveryProgress(item);
                return {
                  ...item,
                  recoveryProgress: {
                    ...p,
                    step1DigitalSilenceSleep: {
                      completed: true,
                      proofText: proofCheck.trimmed,
                      completedAt: nowStr,
                      isoDate: todayIso,
                    },
                  },
                };
              }),
            },
          }),
        }
      );
      return { ok: true, message: 'Шаг 1/3 закрыт — открыт Шаг 2.' };
    }

    if (step === 2) {
      if (!progress.step1DigitalSilenceSleep.completed) {
        soundEngine.playError();
        return { ok: false, message: 'Сначала закройте Шаг 1 (цифровая тишина + режим сна).' };
      }
      if (progress.step2RootCausePhysical.completed) {
        return { ok: false, message: 'Шаг 2 уже выполнен.' };
      }
      applyScoredAction(
        `Квест возврата · Шаг 2/3: разбор причин и физ. разряд (${activeRelapse.categoryLabel})`,
        'strength_workout',
        25,
        coords,
        { c: 1.0, tierLabel: 'Возврат · Шаг 2/3', factSummary: 'Разбор триггера + физ. разряд' },
        proofCheck.trimmed,
        {
          eventType: 'recovery',
          actionKey: `recovery_step:${activeRelapse.id}:step2`,
          highlightText: `Шаг 2/3 закрыт! Остался Шаг 3: серия из ${progress.step3AnchorStreak.targetDays} календарных дней базовой привычки/якоря.`,
          extraUpdater: (draft) => ({
            ...draft,
            resources: {
              ...draft.resources,
              hp: Math.min(100, draft.resources.hp + 4),
              spirit: Math.min(100, draft.resources.spirit + 5),
            },
            relapseControl: {
              ...draft.relapseControl,
              history: draft.relapseControl.history.map((item) => {
                if (item.id !== activeRelapse.id) return item;
                const p = normalizeRelapseRecoveryProgress(item);
                return {
                  ...item,
                  recoveryProgress: {
                    ...p,
                    step2RootCausePhysical: {
                      completed: true,
                      proofText: proofCheck.trimmed,
                      completedAt: nowStr,
                      isoDate: todayIso,
                    },
                  },
                };
              }),
            },
          }),
        }
      );
      return { ok: true, message: 'Шаг 2/3 закрыт — открыт Шаг 3 (серия якоря).' };
    }

    // Step 3: Anchor habit / baseline streak across distinct calendar days (anti-same-day-burst)
    if (!progress.step1DigitalSilenceSleep.completed || !progress.step2RootCausePhysical.completed) {
      soundEngine.playError();
      return { ok: false, message: 'Сначала закройте Шаг 1 и Шаг 2 Квеста возврата.' };
    }
    if (progress.step3AnchorStreak.completedDates.includes(todayIso)) {
      soundEngine.playError();
      return {
        ok: false,
        message: `День якоря за сегодня (${todayIso}) уже засчитан (${progress.step3AnchorStreak.completedDates.length}/${progress.step3AnchorStreak.targetDays}). Следующий день откроется после 00:00.`,
      };
    }

    const nextDates = Array.from(new Set([...progress.step3AnchorStreak.completedDates, todayIso])).sort();
    const isFinalStepDone = nextDates.length >= progress.step3AnchorStreak.targetDays;

    applyScoredAction(
      isFinalStepDone
        ? `Квест возврата 3/3 закрыт (${activeRelapse.categoryLabel}) · Дебафф снят`
        : `Квест возврата · Шаг 3/3: день якоря ${nextDates.length}/${progress.step3AnchorStreak.targetDays}`,
      'meditation_thoughts',
      isFinalStepDone ? 45 : 20,
      coords,
      {
        c: 1.0,
        tierLabel: isFinalStepDone ? 'Возврат завершён (3/3)' : `Якорь ${nextDates.length}/${progress.step3AnchorStreak.targetDays}`,
        factSummary: isFinalStepDone
          ? `Закрыты все 3 шага Квеста возврата (${nextDates.length} дн. якоря)`
          : `Засчитан календарный день якоря (${todayIso})`,
      },
      proofCheck.trimmed,
      {
        eventType: 'recovery',
        actionKey: `recovery_step:${activeRelapse.id}:step3:${todayIso}`,
        highlightText: isFinalStepDone
          ? '3-шаговый Квест возврата полностью закрыт! Дебафф 0.75× снят, сет-бонусы и ворота уровней разблокированы.'
          : `День якоря ${nextDates.length}/${progress.step3AnchorStreak.targetDays} зафиксирован. Закройте следующий календарный день, чтобы снять дебафф 0.75× и блок сетов.`,
        extraUpdater: (draft) => ({
          ...draft,
          streakDays: isFinalStepDone ? Math.max(nextDates.length, draft.streakDays) : draft.streakDays,
          resources: {
            ...draft.resources,
            mana: Math.min(100, draft.resources.mana + (isFinalStepDone ? 12 : 4)),
            spirit: Math.min(100, draft.resources.spirit + (isFinalStepDone ? 12 : 5)),
          },
          relapseControl: {
            ...draft.relapseControl,
            debuffActive: isFinalStepDone ? false : draft.relapseControl.debuffActive,
            activeRelapseId: isFinalStepDone ? null : draft.relapseControl.activeRelapseId,
            cleanDaysStreak: isFinalStepDone
              ? Math.max(nextDates.length, draft.relapseControl.cleanDaysStreak + 1)
              : draft.relapseControl.cleanDaysStreak,
            lastCleanDayDate: isFinalStepDone ? todayIso : draft.relapseControl.lastCleanDayDate,
            history: draft.relapseControl.history.map((item) => {
              if (item.id !== activeRelapse.id) return item;
              const p = normalizeRelapseRecoveryProgress(item);
              const updatedDates = Array.from(
                new Set([...p.step3AnchorStreak.completedDates, todayIso])
              ).sort();
              const done = updatedDates.length >= p.step3AnchorStreak.targetDays;
              return {
                ...item,
                resolved: done ? true : item.resolved,
                resolvedAt: done ? nowStr : item.resolvedAt,
                recoveryProof: done ? proofCheck.trimmed : item.recoveryProof,
                recoveryProgress: {
                  ...p,
                  step3AnchorStreak: {
                    ...p.step3AnchorStreak,
                    completedDates: updatedDates,
                    proofsByDate: {
                      ...p.step3AnchorStreak.proofsByDate,
                      [todayIso]: proofCheck.trimmed,
                    },
                    completed: done,
                    completedAt: done ? nowStr : undefined,
                  },
                },
              };
            }),
          },
        }),
      }
    );

    return {
      ok: true,
      message: isFinalStepDone
        ? 'Квест возврата 3/3 закрыт! Дебафф снят, сеты и ворота уровней разблокированы.'
        : `День якоря ${nextDates.length}/${progress.step3AnchorStreak.targetDays} засчитан (${todayIso}).`,
    };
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
          ...prev.eventLog,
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

  const handleAdvanceDay = (): { ok: boolean; message: string } => {
    const todayKey = getTodayIso();
    const prev = latestStateRef.current;
    const check = canAdvanceToCalendarDay(prev.lastActiveDate, todayKey, prev.eventLog);

    if (!check.allowed) {
      soundEngine.playError();
      return {
        ok: false,
        message:
          check.reason ??
          `Текущие календарные сутки (${todayKey}) уже активны — переход на новый день откроется после 00:00.`,
      };
    }

    soundEngine.playLevelUp();
    const nowIso = new Date().toISOString();
    const prevDate = prev.lastActiveDate;
    const nextStreak = prev.relapseControl.debuffActive
      ? 0
      : check.isConsecutiveDay
        ? prev.streakDays + 1
        : 1;

    setState((curr) => {
      const innerCheck = canAdvanceToCalendarDay(curr.lastActiveDate, todayKey, curr.eventLog);
      if (!innerCheck.allowed) return curr;
      const calcStreak = curr.relapseControl.debuffActive
        ? 0
        : innerCheck.isConsecutiveDay
          ? curr.streakDays + 1
          : 1;
      return {
        ...curr,
        lastActiveDate: todayKey,
        streakDays: calcStreak,
        todayWalkingMinutes: 0,
        todayCategoryCounts: createInitialState().todayCategoryCounts,
        quests: curr.quests.map((q) => ({ ...q, completedToday: false })),
        eventLog: appendEventToLog(curr.eventLog, {
          id: createEventId('ev_day'),
          timestamp: formatNow(),
          isoDate: todayKey,
          recordedAt: nowIso,
          actionKey: `day_advance:${todayKey}`,
          title: curr.relapseControl.debuffActive
            ? `Новый день (${todayKey} · активен дебафф срыва)`
            : `Новый календарный день (${todayKey}) · Серия ${calcStreak}`,
          detail: curr.relapseControl.debuffActive
            ? `Календарный переход ${curr.lastActiveDate} → ${todayKey}: дневные счётчики сброшены, серия на паузе до закрытия Квеста возврата.`
            : `Календарный переход ${curr.lastActiveDate} → ${todayKey} (Δ ${innerCheck.daysDelta} дн.): дневные счётчики анти-фарма и DEC-8 сброшены.`,
          formula: `Календарь: ${curr.lastActiveDate} → ${todayKey} (Δ=${innerCheck.daysDelta}д) · Серия=${calcStreak}`,
          type: 'system',
        }),
        lastSavedAt: nowIso,
      };
    });

    return {
      ok: true,
      message: prev.relapseControl.debuffActive
        ? `Переход ${prevDate} → ${todayKey} выполнен (серия 0 до закрытия Квеста возврата).`
        : `Переход ${prevDate} → ${todayKey} выполнен · Серия: ${nextStreak}.`,
    };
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
          ...prev.eventLog,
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
        ...prev.eventLog,
      ],
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleSetItemPhoto = (itemId: string, photoDataUrl: string | undefined) => {
    const safePhoto = sanitizePhotoForStorage(photoDataUrl);
    if (safePhoto.dropped) {
      soundEngine.playError();
      setStorageWarning(
        'Фото вещи превышает безопасный размер для синхронизации — предмет сохранён без фото.'
      );
      return;
    }
    const finalPhoto = safePhoto.photoDataUrl;
    soundEngine.playEquip();
    setState((prev) => {
      const target = prev.inventory.find((it) => it.id === itemId);
      return {
        ...prev,
        inventory: prev.inventory.map((it) =>
          it.id === itemId ? { ...it, photoDataUrl: finalPhoto } : it
        ),
        activeEquippedItemId:
          finalPhoto && target?.equipped ? itemId : prev.activeEquippedItemId,
        eventLog: target
          ? [
              {
                id: `ev_photo_${Date.now()}`,
                timestamp: formatNow(),
                isoDate: getTodayIso(),
                title: finalPhoto
                  ? `Фото вещи добавлено: ${target.name}`
                  : `Фото вещи удалено: ${target.name}`,
                detail: finalPhoto
                  ? 'Реальное фото привязано к предмету и отображается в центральном блоке при надевании.'
                  : 'Фото удалено; центральный блок честно покажет отсутствие фото.',
                type: 'item',
              },
              ...prev.eventLog,
            ]
          : prev.eventLog,
        lastSavedAt: new Date().toISOString(),
      };
    });
  };

  const handleQuickAddProgressPhoto = (photoDataUrl: string) => {
    const safePhoto = sanitizePhotoForStorage(photoDataUrl);
    if (safePhoto.dropped || !safePhoto.photoDataUrl) {
      soundEngine.playError();
      setStorageWarning(
        'Фото прогресса превышает безопасный размер для синхронизации — выберите более лёгкое изображение.'
      );
      return;
    }
    const finalPhoto = safePhoto.photoDataUrl;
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
          photoDataUrl: finalPhoto,
        };
      } else {
        nextHistory.push({
          id: `wh_${Date.now()}`,
          date: todayLabel,
          weightKg: Number(prev.owner.weightKg.toFixed(1)),
          note: 'Фото прогресса из центрального блока',
          photoDataUrl: finalPhoto,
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
          ...prev.eventLog,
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

  const handleSaveBookState = (
    bookId: string,
    payload: BookUpdatePayload,
    coords: { x: number; y: number }
  ) => {
    const target = state.books.find((b) => b.id === bookId);
    if (!target) return;

    const prevStatus = resolveBookStatus(target);
    const nextStatus = payload.status;
    const nextProgress =
      nextStatus === 'not_started'
        ? 0
        : nextStatus === 'completed'
          ? 100
          : Math.min(95, Math.max(0, Math.round(payload.progress)));
    const nextCompleted = nextStatus === 'completed';
    const cleanTakeaway = payload.takeaway.trim() || target.takeaway;

    if (nextStatus !== 'not_started') {
      const proofCheck = validateProofText(cleanTakeaway);
      if (!proofCheck.valid) {
        soundEngine.playError();
        return;
      }
    }

    const updateBooksList = (books: BookItem[]): BookItem[] =>
      books.map((b) =>
        b.id === bookId
          ? {
              ...b,
              status: nextStatus,
              progress: nextProgress,
              completed: nextCompleted,
              takeaway: cleanTakeaway,
            }
          : b
      );

    // 1. Newly completed full book/article -> award completion XP once (guarded by ledger actionKey)
    if (nextStatus === 'completed' && prevStatus !== 'completed') {
      const autoResult = calculateFocusAutoC(60);
      applyScoredAction(
        `Прочитано полностью: ${target.title}`,
        'english',
        70,
        coords,
        autoResult,
        cleanTakeaway,
        {
          eventType: 'quest',
          actionKey: `book_completed:${bookId}`,
          highlightText: 'Постоянные баффы характеристик активированы (100%)',
          extraUpdater: (draft) => ({
            ...draft,
            books: updateBooksList(draft.books),
          }),
        }
      );
      return;
    }

    // 2. Newly logged summary / notes -> award XP once (guarded by ledger actionKey)
    if (nextStatus === 'summary' && prevStatus !== 'summary') {
      const autoResult = calculateFocusAutoC(25);
      applyScoredAction(
        `Конспект / выжимка: ${target.title}`,
        'english',
        30,
        coords,
        autoResult,
        cleanTakeaway,
        {
          eventType: 'quest',
          actionKey: `book_summary:${bookId}`,
          highlightText: `Статус «Конспект» · прогресс полной книги ${nextProgress}% (баффы откроются при 100%)`,
          extraUpdater: (draft) => ({
            ...draft,
            books: updateBooksList(draft.books),
          }),
        }
      );
      return;
    }

    // 3. Honest reading progress advance in 'in_progress' status (never re-awards below highest active ledger progress)
    if (nextStatus === 'in_progress' && nextProgress > target.progress) {
      const maxRewardedPct = getMaxActiveNumericMilestone(state.eventLog, `book_progress:${bookId}:`) ?? 0;
      if (nextProgress > maxRewardedPct) {
        const delta = Math.max(5, nextProgress - Math.max(target.progress, maxRewardedPct));
        const autoResult = calculateFocusAutoC(Math.min(90, delta * 2));
        applyScoredAction(
          `Чтение: ${target.title} (${target.progress}% → ${nextProgress}%)`,
          'english',
          25,
          coords,
          autoResult,
          cleanTakeaway,
          {
            eventType: 'quest',
            actionKey: `book_progress:${bookId}:${nextProgress}`,
            extraUpdater: (draft) => ({
              ...draft,
              books: updateBooksList(draft.books),
            }),
          }
        );
        return;
      }
    }

    // 4. Honest status rollback, takeaway edit, or non-increasing progress update (writes reversal if rolling back rewarded status)
    soundEngine.playClick();
    const nowLabel = formatNow();
    const todayKey = getTodayIso();
    const nowIso = new Date().toISOString();
    setState((prev) => {
      let draft: PlayerState = {
        ...prev,
        books: updateBooksList(prev.books),
        lastSavedAt: nowIso,
      };
      const addedEvents: EventLogEntry[] = [];

      if (prevStatus === 'completed' && nextStatus !== 'completed') {
        const activeComp = findActiveLedgerEntry(draft.eventLog, `book_completed:${bookId}`);
        if (activeComp) {
          const rev = buildReversalEvent(activeComp, {
            title: `Откат статуса источника: ${target.title}`,
            detail: `Статус изменён (${BOOK_STATUS_META[prevStatus].label} → ${BOOK_STATUS_META[nextStatus].label}, ${nextProgress}%): начисленный XP/статы за прочтение скорректированы.`,
            isoDate: todayKey,
            timestamp: nowLabel,
            proofText: cleanTakeaway,
          });
          draft = { ...draft, ...applyLedgerAdjustmentToState(draft, rev) };
          addedEvents.push(rev);
        }
      }
      if (prevStatus === 'summary' && nextStatus === 'not_started') {
        const activeSum = findActiveLedgerEntry(draft.eventLog, `book_summary:${bookId}`);
        if (activeSum) {
          const rev = buildReversalEvent(activeSum, {
            title: `Откат конспекта источника: ${target.title}`,
            detail: `Статус сброшен в «Не начато»: начисленный XP/статы за конспект скорректированы.`,
            isoDate: todayKey,
            timestamp: nowLabel,
            proofText: cleanTakeaway,
          });
          draft = { ...draft, ...applyLedgerAdjustmentToState(draft, rev) };
          addedEvents.push(rev);
        }
      }

      if (addedEvents.length === 0) {
        addedEvents.push({
          id: createEventId('ev_book'),
          timestamp: nowLabel,
          isoDate: todayKey,
          recordedAt: nowIso,
          title: `Обновлён источник: ${target.title}`,
          detail: `Статус: ${BOOK_STATUS_META[nextStatus].label} · Прогресс: ${nextProgress}% (без повторного XP)`,
          proofText: cleanTakeaway,
          type: 'system',
        });
      }

      return {
        ...draft,
        eventLog: appendEventToLog(draft.eventLog, addedEvents),
      };
    });
  };

  const handleAddBook = (book: Omit<BookItem, 'id' | 'status' | 'progress' | 'completed'>) => {
    soundEngine.playClick();
    setState((prev) => ({
      ...prev,
      books: [
        {
          ...book,
          id: `bk_${Date.now()}`,
          status: 'not_started',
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

    const safePhoto = sanitizePhotoForStorage(photoDataUrl);
    const finalPhoto = safePhoto.photoDataUrl;
    if (safePhoto.dropped) {
      setStorageWarning(
        'Замер веса сохранён, но фото превысило безопасный размер для синхронизации и не было прикреплено.'
      );
    }

    soundEngine.playXpGain();
    spawnParticle(
      coords.x,
      coords.y,
      `${weightKg.toFixed(1)} кг`,
      finalPhoto ? 'Замер + фото прогресса сохранены' : 'Замер сохранён в график',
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
        photoDataUrl: finalPhoto ?? prevEntry?.photoDataUrl,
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
          ...prev.eventLog,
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
        ...prev.eventLog,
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
    const fieldTitle =
      field === 'pullups'
        ? 'подтягиваниях'
        : field === 'pushups'
          ? 'отжиманиях'
          : 'приседаниях за 60с';

    if (delta > 0) {
      const proofEval = evaluateProofEvidence({
        proofText,
        minRequiredTier: 'log_timer',
        minLength: 12,
      });
      if (!proofEval.meetsRequirement) {
        soundEngine.playError();
        return;
      }
      const proofCheck = { valid: true, trimmed: proofText.trim() };
      const nextVal = state.benchmarks[field] + delta;
      const maxRewarded = getMaxActiveNumericMilestone(state.eventLog, `benchmark:${field}:`);
      if (maxRewarded !== null && nextVal <= maxRewarded) {
        soundEngine.playClick();
        const nowIso = new Date().toISOString();
        setState((prev) => ({
          ...prev,
          benchmarks: {
            ...prev.benchmarks,
            [field]: Math.max(0, prev.benchmarks[field] + delta),
          },
          eventLog: appendEventToLog(prev.eventLog, {
            id: createEventId('ev_bm'),
            timestamp: formatNow(),
            isoDate: getTodayIso(),
            recordedAt: nowIso,
            title: `Корректировка базы в ${fieldTitle} (→ ${nextVal})`,
            detail: `Значение ≤ ранее зачтённого рекорда (${maxRewarded}) — повторный XP не начисляется.`,
            proofText: proofCheck.trimmed,
            type: 'stat',
          }),
          lastSavedAt: nowIso,
        }));
        return;
      }

      applyScoredAction(
        `Рекорд в ${fieldTitle} (→ ${nextVal})`,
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
          minRequiredTier: 'log_timer',
          actionKey: `benchmark:${field}:${nextVal}`,
          extraUpdater: (draft) => ({
            ...draft,
            benchmarks: {
              ...draft.benchmarks,
              [field]: Math.max(0, draft.benchmarks[field] + delta),
            },
          }),
        }
      );
    } else if (delta < 0) {
      soundEngine.playClick();
      const nowLabel = formatNow();
      const todayKey = getTodayIso();
      const nowIso = new Date().toISOString();
      setState((prev) => {
        const prevVal = prev.benchmarks[field];
        const nextVal = Math.max(0, prevVal + delta);
        if (nextVal === prevVal) return prev;

        const activeReward = findActiveLedgerEntry(prev.eventLog, `benchmark:${field}:${prevVal}`);
        const adjEvent: EventLogEntry = activeReward
          ? buildReversalEvent(activeReward, {
              title: `Откат рекорда в ${fieldTitle} (${prevVal} → ${nextVal})`,
              detail: `Снята отметка рекорда ${prevVal}: XP и статы за эту ступень скорректированы.`,
              isoDate: todayKey,
              timestamp: nowLabel,
            })
          : {
              id: createEventId('ev_bm_adj'),
              timestamp: nowLabel,
              isoDate: todayKey,
              recordedAt: nowIso,
              title: `Корректировка базы в ${fieldTitle} (${prevVal} → ${nextVal})`,
              detail: 'Значение скорректировано вручную.',
              type: 'adjustment',
            };

        const adjusted = activeReward ? applyLedgerAdjustmentToState(prev, adjEvent) : {};
        return {
          ...prev,
          ...adjusted,
          benchmarks: {
            ...prev.benchmarks,
            [field]: nextVal,
          },
          eventLog: appendEventToLog(prev.eventLog, adjEvent),
          lastSavedAt: nowIso,
        };
      });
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
        hasTimerOrStructuredLog: true,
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

  const isValidFoodEntryForSave = (entry: Omit<FoodEntry, 'id' | 'timestamp'>): boolean => {
    const cleanName = typeof entry.name === 'string' ? entry.name.trim() : '';
    if (cleanName.length < 2) return false;
    const cal = Math.max(0, Math.round(Number(entry.calories) || 0));
    const pro = Math.max(0, Math.round(Number(entry.protein) || 0));
    const fat = Math.max(0, Math.round(Number(entry.fat) || 0));
    const carb = Math.max(0, Math.round(Number(entry.carbs) || 0));
    const isZeroCalDrink =
      /(вод[аыу]|минералк|чай без сахара|ч[её]рный чай|зел[её]ный чай|эспрессо|американо без молока|ч[её]рный кофе)/i.test(
        cleanName
      );
    if (cal === 0 && pro === 0 && fat === 0 && carb === 0 && !isZeroCalDrink) {
      return false;
    }
    return true;
  };

  const handleAddFoodBatch = (
    entries: Omit<FoodEntry, 'id' | 'timestamp'>[],
    coords: { x: number; y: number }
  ) => {
    // Keep only valid text/macros entries (never persist food photoDataUrl or broken "0 kcal" records)
    const cleanEntries = entries
      .filter(isValidFoodEntryForSave)
      .map((entry) => {
        const { photoDataUrl: _discardedPhoto, ...textOnlyEntry } = entry;
        return {
          ...textOnlyEntry,
          name: textOnlyEntry.name.trim(),
          grams: Math.max(10, Math.round(Number(textOnlyEntry.grams) || 100)),
          calories: Math.max(0, Math.round(Number(textOnlyEntry.calories) || 0)),
          protein: Math.max(0, Math.round(Number(textOnlyEntry.protein) || 0)),
          fat: Math.max(0, Math.round(Number(textOnlyEntry.fat) || 0)),
          carbs: Math.max(0, Math.round(Number(textOnlyEntry.carbs) || 0)),
          photoDataUrl: undefined,
        };
      });

    if (cleanEntries.length === 0) {
      soundEngine.playError();
      return;
    }

    const totalCal = cleanEntries.reduce((s, e) => s + e.calories, 0);
    const totalPro = cleanEntries.reduce((s, e) => s + e.protein, 0);

    soundEngine.playXpGain();
    spawnParticle(
      coords.x,
      coords.y,
      `+${totalCal} ккал`,
      cleanEntries.length > 1
        ? `${cleanEntries.length} поз. · Белок +${totalPro} г`
        : `Белок +${totalPro} г`,
      'emerald'
    );

    setState((prev) => {
      const todayKey = getTodayIso();
      const nowTimeLabel = new Date().toLocaleTimeString('ru-RU', {
        hour: '2-digit',
        minute: '2-digit',
      });
      const nowEventLabel = formatNow();
      const nowIso = new Date().toISOString();
      const baseTs = Date.now();

      const createdFoodItems: FoodEntry[] = cleanEntries.map((item, idx) => {
        const targetDateKey =
          item.isoDate && /^\d{4}-\d{2}-\d{2}$/.test(item.isoDate) ? item.isoDate : todayKey;
        return {
          ...item,
          id: `fd_${baseTs + idx}_${Math.random().toString(36).slice(2, 5)}`,
          timestamp: nowTimeLabel,
          isoDate: targetDateKey,
          recordedAt: nowIso,
        };
      });

      const createdEvents: EventLogEntry[] = createdFoodItems.map((item, idx) => ({
        id: `ev_${baseTs + idx}_${Math.random().toString(36).slice(2, 5)}`,
        timestamp: nowEventLabel,
        isoDate: item.isoDate || todayKey,
        title: `Питание${item.isEstimated ? ' (~оценка)' : ''}: ${item.name}`,
        detail: `${item.calories} ккал · Б ${item.protein}г · Ж ${item.fat}г · У ${item.carbs}г`,
        type: 'food',
      }));

      const nextFoodLog: FoodEntry[] = [
        ...createdFoodItems,
        ...prev.foodLog.map(stripFoodEntryPhoto),
      ];
      const next: PlayerState = {
        ...prev,
        foodLog: nextFoodLog,
        eventLog: appendEventToLog(prev.eventLog, createdEvents),
        lastSavedAt: new Date().toISOString(),
      };
      return commitImmediateState(next);
    });
  };

  const handleAddFood = (
    entry: Omit<FoodEntry, 'id' | 'timestamp'>,
    coords: { x: number; y: number }
  ) => {
    handleAddFoodBatch([entry], coords);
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
        ...prev.eventLog,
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
    const remainingTotalAfter = state.finance.debts.reduce(
      (sum, d) => sum + (d.id === debtId ? Math.max(0, d.remaining - paid) : Math.max(0, d.remaining)),
      0
    );
    spawnParticle(
      coords.x,
      Math.max(90, coords.y - 38),
      remainingTotalAfter === 0 ? 'БОСС «ЧИСТЫЙ НОЛЬ» ПОВЕРЖЕН!' : `−${paid} ₴ БОССУ!`,
      remainingTotalAfter === 0
        ? 'Долги = 0 ₴ · Ворота Ур.5 открыты'
        : `${target.creditor} · Осталось ${remainingTotalAfter} ₴`,
      'boss'
    );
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
        ...prev.eventLog,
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

  const handleSaveMainStepText = (payload: {
    text: string;
    completed: boolean;
    artifactUrl?: string;
    dateKey: string;
  }) => {
    const dk = payload.dateKey || getTodayIso();
    const cleanUrl = normalizeArtifactUrl(payload.artifactUrl);
    const nowIso = new Date().toISOString();
    setState((prev) => ({
      ...prev,
      dailyRecordedAtByDate: {
        ...(prev.dailyRecordedAtByDate ?? {}),
        [dk]: nowIso,
      },
      mainStepByDate: {
        ...(prev.mainStepByDate ?? {}),
        [dk]: {
          text: payload.text,
          completed: payload.completed,
          ...(cleanUrl ? { artifactUrl: cleanUrl } : {}),
          recordedAt: nowIso,
        },
      },
      goalArtifacts: cleanUrl
        ? upsertGoalArtifactList(prev.goalArtifacts, {
            id: `art_main_${Date.now()}`,
            url: cleanUrl,
            title: `Главный шаг дня: ${payload.text}`,
            goalRef: 'Главный шаг дня',
            dateKey: dk,
            timestamp: formatNow(),
          })
        : prev.goalArtifacts,
      lastSavedAt: nowIso,
    }));
  };

  const handleUpdateCustomPillarTasks = (tasks: Record<string, string>) => {
    setState((prev) => ({
      ...prev,
      customPillarTasks: tasks,
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleCyclePillarVariant = (payload: {
    pillarId: string;
    dateKey: string;
    nextOffset: number;
  }) => {
    const dk = payload.dateKey || getTodayIso();
    setState((prev) => ({
      ...prev,
      pillarVariantsByDate: {
        ...(prev.pillarVariantsByDate ?? {}),
        [dk]: {
          ...(prev.pillarVariantsByDate?.[dk] ?? {}),
          [payload.pillarId]: payload.nextOffset,
        },
      },
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleTogglePillarMicroMode = (payload: {
    pillarId: string;
    dateKey: string;
    microMode: boolean;
  }) => {
    const dk = payload.dateKey || getTodayIso();
    setState((prev) => ({
      ...prev,
      pillarMicroModeByDate: {
        ...(prev.pillarMicroModeByDate ?? {}),
        [dk]: {
          ...(prev.pillarMicroModeByDate?.[dk] ?? {}),
          [payload.pillarId]: payload.microMode,
        },
      },
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleSavePillarArtifact = (payload: {
    pillarId: string;
    dateKey: string;
    url: string | undefined;
    title: string;
    goalRef?: string;
  }) => {
    const dk = payload.dateKey || getTodayIso();
    const cleanUrl = normalizeArtifactUrl(payload.url);
    setState((prev) => {
      const nextDayArtifacts = { ...(prev.pillarArtifactsByDate?.[dk] ?? {}) };
      if (cleanUrl) {
        nextDayArtifacts[payload.pillarId] = cleanUrl;
      } else {
        delete nextDayArtifacts[payload.pillarId];
      }
      return {
        ...prev,
        pillarArtifactsByDate: {
          ...(prev.pillarArtifactsByDate ?? {}),
          [dk]: nextDayArtifacts,
        },
        goalArtifacts: cleanUrl
          ? upsertGoalArtifactList(prev.goalArtifacts, {
              id: `art_pillar_${payload.pillarId}_${Date.now()}`,
              url: cleanUrl,
              title: payload.title,
              pillarId: payload.pillarId,
              goalRef: payload.goalRef,
              dateKey: dk,
              timestamp: formatNow(),
            })
          : prev.goalArtifacts,
        lastSavedAt: new Date().toISOString(),
      };
    });
  };

  const handleAddGoalArtifact = (payload: { url: string; title: string; goalRef?: string }) => {
    const cleanUrl = normalizeArtifactUrl(payload.url);
    if (!cleanUrl) {
      soundEngine.playError();
      return;
    }
    soundEngine.playClick();
    const todayKey = getTodayIso();
    const nowLabel = formatNow();
    setState((prev) => ({
      ...prev,
      goalArtifacts: upsertGoalArtifactList(prev.goalArtifacts, {
        id: `art_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        url: cleanUrl,
        title: payload.title.trim() || formatArtifactLabel(cleanUrl),
        goalRef: payload.goalRef,
        dateKey: todayKey,
        timestamp: nowLabel,
      }),
      eventLog: [
        {
          id: `ev_art_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          timestamp: nowLabel,
          isoDate: todayKey,
          title: `Артефакт-ссылка: ${payload.title.trim() || formatArtifactLabel(cleanUrl)}`,
          detail: payload.goalRef
            ? `Прикреплено к цели «${payload.goalRef}»`
            : 'Сохранена ссылка-доказательство по цели',
          artifactUrl: cleanUrl,
          artifactLabel: formatArtifactLabel(cleanUrl),
          type: 'system',
        },
        ...prev.eventLog,
      ],
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleRemoveGoalArtifact = (artifactId: string) => {
    soundEngine.playClick();
    setState((prev) => ({
      ...prev,
      goalArtifacts: (prev.goalArtifacts ?? []).filter((a) => a.id !== artifactId),
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleToggleMainStep = (payload: {
    text: string;
    completed: boolean;
    artifactUrl?: string;
    dateKey: string;
    coords?: { x: number; y: number };
  }) => {
    const dk = payload.dateKey || getTodayIso();
    const cleanUrl = normalizeArtifactUrl(payload.artifactUrl);
    const actionKey = `main_step:${dk}`;

    if (payload.completed) {
      const coords = payload.coords ?? {
        x: typeof window !== 'undefined' ? window.innerWidth / 2 : 240,
        y: typeof window !== 'undefined' ? window.innerHeight / 3 : 240,
      };
      const proofText = `Выполнен главный шаг дня (${dk}): ${payload.text}`;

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
          actionKey,
          isoDateOverride: dk,
          artifactUrl: cleanUrl,
          highlightText: 'Главный шаг дня (Деньги / Продукт) выполнен · Приоритет 1.2×',
          extraUpdater: (draft) => {
            const nowIso = new Date().toISOString();
            return {
              ...draft,
              dailyRecordedAtByDate: {
                ...(draft.dailyRecordedAtByDate ?? {}),
                [dk]: nowIso,
              },
              mainStepByDate: {
                ...(draft.mainStepByDate ?? {}),
                [dk]: {
                  text: payload.text,
                  completed: true,
                  ...(cleanUrl ? { artifactUrl: cleanUrl } : {}),
                  recordedAt: nowIso,
                },
              },
            };
          },
        }
      );
      return;
    }

    soundEngine.playClick();
    const nowIso = new Date().toISOString();
    const nowLabel = formatNow();
    setState((prev) => {
      const activeOriginal = findActiveLedgerEntry(prev.eventLog, actionKey);
      const reversalEvent: EventLogEntry = activeOriginal
        ? buildReversalEvent(activeOriginal, {
            title: 'Снята отметка Главного шага дня',
            detail: `${payload.text} · Обратная корректировка XP и статов по журналу`,
            isoDate: dk,
            timestamp: nowLabel,
            type: 'pillar_completion',
          })
        : {
            id: createEventId('ev_main_step_undo'),
            timestamp: nowLabel,
            isoDate: dk,
            recordedAt: nowIso,
            actionKey,
            isReversal: true,
            title: 'Снята отметка Главного шага дня',
            detail: payload.text,
            type: 'pillar_completion',
          };

      const adjusted = activeOriginal ? applyLedgerAdjustmentToState(prev, reversalEvent) : {};

      return {
        ...prev,
        ...adjusted,
        dailyRecordedAtByDate: {
          ...(prev.dailyRecordedAtByDate ?? {}),
          [dk]: nowIso,
        },
        mainStepByDate: {
          ...(prev.mainStepByDate ?? {}),
          [dk]: {
            text: payload.text,
            completed: false,
            ...(cleanUrl ? { artifactUrl: cleanUrl } : {}),
            recordedAt: nowIso,
          },
        },
        eventLog: appendEventToLog(prev.eventLog, reversalEvent),
        lastSavedAt: nowIso,
      };
    });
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

    const todayKey = getTodayIso();
    const tomorrowKey = getTomorrowLocalDateKey();

    const proofParts = [
      `Сдвинулось: ${moved}`,
      trigger ? `Триггер/усталость: ${trigger}` : null,
      `Главный шаг на ${tomorrowKey}: ${tomorrowStep}`,
    ].filter(Boolean);

    const actionKey = `evening_review:${todayKey}`;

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
        actionKey,
        highlightText: `День закрыт · Главный шаг на завтра (${tomorrowKey}) установлен`,
        extraUpdater: (draft) => ({
          ...draft,
          mainStepByDate: {
            ...(draft.mainStepByDate ?? {}),
            [tomorrowKey]: { text: tomorrowStep, completed: false },
          },
          eveningReviewByDate: {
            ...(draft.eveningReviewByDate ?? {}),
            [todayKey]: {
              moved,
              trigger,
              tomorrowStep,
              tomorrowDateKey: tomorrowKey,
            },
          },
        }),
      }
    );
  };

  const handleSyncWeeklyFunnel = (funnel: FinanceWeeklyFunnelState) => {
    setState((prev) => ({
      ...prev,
      financeWeeklyFunnel: funnel,
      lastSavedAt: new Date().toISOString(),
    }));
  };

  // Habits (21-day 3×7 cycle), Synergy Combos, Task Importance, Blind Spots & Media Permissions
  const lastHabitToggleRef = useRef<{ id: string; at: number } | null>(null);

  const handleToggleHabitToday = (habitId: string, coords: { x: number; y: number }) => {
    const nowMs = Date.now();
    if (
      lastHabitToggleRef.current &&
      lastHabitToggleRef.current.id === habitId &&
      nowMs - lastHabitToggleRef.current.at < 900
    ) {
      return;
    }
    lastHabitToggleRef.current = { id: habitId, at: nowMs };

    const todayKey = getTodayIso();
    const nowLabel = formatNow();
    const nowIso = new Date().toISOString();

    setState((prev) => {
      const habits = prev.habits ?? [];
      const target = habits.find((h) => h.id === habitId);
      if (!target) return prev;

      const prevDates = normalizeUniqueSortedDates(target.completedDates);
      const alreadyDoneToday = prevDates.includes(todayKey);
      const habitActionKey = `habit:${todayKey}:${habitId}`;

      if (alreadyDoneToday) {
        soundEngine.playClick();
        const nextDates = prevDates.filter((d) => d !== todayKey);
        const nextTotalCompleted =
          (target.cycleNumber || 1) <= 1
            ? nextDates.length
            : Math.max(nextDates.length, target.totalCompletedAllTime - 1);
        const nextBestStreak =
          (target.cycleNumber || 1) <= 1
            ? computeMaxStreakInDates(nextDates)
            : target.bestStreak;
        const tempAfterUndo: HabitItem = {
          ...target,
          completedDates: nextDates,
          totalCompletedAllTime: nextTotalCompleted,
          bestStreak: nextBestStreak,
        };
        const metricsAfterUndo = computeHabitCycleMetrics(tempAfterUndo, todayKey);
        const retainedAwardedWeeks = (target.streakBonusWeeksAwarded ?? []).filter(
          (w) => w <= Math.floor(metricsAfterUndo.totalCycleDays / 7)
        );
        const updatedHabit: HabitItem = {
          ...tempAfterUndo,
          streakBonusWeeksAwarded: retainedAwardedWeeks,
        };

        const activeOriginal = findActiveLedgerEntry(prev.eventLog, habitActionKey);
        const reversalEvent: EventLogEntry = activeOriginal
          ? buildReversalEvent(activeOriginal, {
              title: `Снята отметка привычки: ${target.title}`,
              detail: `Цикл #${target.cycleNumber} (${nextDates.length}/21) · Начисленный XP/статы/ресурсы за эту отметку отменены.`,
              isoDate: todayKey,
              timestamp: nowLabel,
            })
          : {
              id: createEventId('ev_hab_undo'),
              timestamp: nowLabel,
              isoDate: todayKey,
              recordedAt: nowIso,
              actionKey: habitActionKey,
              isReversal: true,
              title: `Снята отметка привычки: ${target.title}`,
              detail: `Цикл #${target.cycleNumber} (${nextDates.length}/21)`,
              type: 'adjustment',
            };

        const adjusted = activeOriginal ? applyLedgerAdjustmentToState(prev, reversalEvent) : {};

        return commitImmediateState({
          ...prev,
          ...adjusted,
          habits: habits.map((h) => (h.id === habitId ? updatedHabit : h)),
          eventLog: appendEventToLog(prev.eventLog, reversalEvent),
          lastSavedAt: nowIso,
        });
      }

      if (prevDates.length >= 21) {
        soundEngine.playClick();
        return prev;
      }

      const alreadyRewardedActive = Boolean(findActiveLedgerEntry(prev.eventLog, habitActionKey));
      if (alreadyRewardedActive) {
        soundEngine.playClick();
        return prev;
      }

      const nextDates = normalizeUniqueSortedDates([...prevDates, todayKey]);
      const nextTotalCompleted =
        (target.cycleNumber || 1) <= 1
          ? nextDates.length
          : Math.max(target.totalCompletedAllTime + 1, nextDates.length);
      const tempHabit: HabitItem = {
        ...target,
        completedDates: nextDates,
        totalCompletedAllTime: nextTotalCompleted,
      };
      const metrics = computeHabitCycleMetrics(tempHabit, todayKey);
      const streakMilestone = metrics.milestone7Ready;
      const nextAwardedWeeks =
        streakMilestone !== null
          ? Array.from(new Set([...(target.streakBonusWeeksAwarded ?? []), streakMilestone])).sort()
          : target.streakBonusWeeksAwarded ?? [];

      const finalHabit: HabitItem = {
        ...tempHabit,
        bestStreak: metrics.bestStreak,
        streakBonusWeeksAwarded: nextAwardedWeeks,
      };

      // Transparent progression: daily cell check-in (+15 XP) + 7/7 streak milestone bonus (+40 XP & stats)
      const baseDailyXp = 15;
      const streakBonusXp = streakMilestone !== null ? 40 : 0;
      const totalAwardXp = baseDailyXp + streakBonusXp;

      const nextBaseStats = { ...prev.baseStats };
      const statDeltas: Partial<Record<StatKey, number>> = {};
      const statStep = streakMilestone !== null ? 0.45 : 0.12;
      for (const sk of target.targetStats.slice(0, 3)) {
        nextBaseStats[sk] = Math.min(100, Number((nextBaseStats[sk] + statStep).toFixed(2)));
        statDeltas[sk] = statStep;
      }

      const resDeltas = target.resourceBonus ?? {};
      const resMult = streakMilestone !== null ? 2 : 1;
      const appliedRes = {
        hp: (resDeltas.hp ?? 0) * resMult,
        mana: (resDeltas.mana ?? 0) * resMult,
        spirit: (resDeltas.spirit ?? 0) * resMult,
      };

      const nextResources = {
        hp: Math.min(100, Math.max(0, Math.round(prev.resources.hp + appliedRes.hp))),
        mana: Math.min(100, Math.max(0, Math.round(prev.resources.mana + appliedRes.mana))),
        spirit: Math.min(100, Math.max(0, Math.round(prev.resources.spirit + appliedRes.spirit))),
      };

      const prevLevel = getLevelInfo(prev.totalXp, prev).level;
      const nextTotalXp = prev.totalXp + totalAwardXp;
      const nextLevel = getLevelInfo(nextTotalXp, {
        ...prev,
        totalXp: nextTotalXp,
        baseStats: nextBaseStats,
        resources: nextResources,
      }).level;

      if (nextLevel > prevLevel || streakMilestone !== null) {
        soundEngine.playLevelUp();
        spawnParticle(
          coords.x,
          coords.y - 20,
          streakMilestone !== null ? `СТРИК 7/7! +${totalAwardXp} XP` : `УРОВЕНЬ ${nextLevel}!`,
          `${target.title} (${metrics.totalCycleDays}/21)`,
          'emerald'
        );
      } else {
        soundEngine.playXpGain();
        spawnParticle(
          coords.x,
          coords.y,
          `+${totalAwardXp} XP`,
          `Нед.${metrics.currentWeekNumber}: ${metrics.currentWeekFilled}/7 · ${metrics.totalCycleDays}/21`,
          'gold'
        );
      }

      const evTitle =
        streakMilestone !== null
          ? `Бонус 7/7 стрика: ${target.title}`
          : `Привычка отмечена (${metrics.currentWeekFilled}/7 · ${metrics.totalCycleDays}/21): ${target.title}`;

      const evDetail =
        streakMilestone !== null
          ? `Закрыта неделя #${streakMilestone} (7/7 подряд, цикл #${target.cycleNumber}: ${metrics.totalCycleDays}/21) · Бонус стрика +${streakBonusXp} XP + база +${baseDailyXp} XP`
          : `Цикл #${target.cycleNumber} (${metrics.totalCycleDays}/21) · Стрик: ${metrics.currentStreak}д подряд`;

      const outcomeCard: ActionOutcomeCard = {
        id: `out_hab_${Date.now()}`,
        timestamp: nowLabel,
        kind: 'quest',
        title: evTitle,
        factSummary: `Цикл 21д: ${metrics.totalCycleDays}/21 · Неделя ${metrics.currentWeekNumber}: ${metrics.currentWeekFilled}/7 · Стрик ${metrics.currentStreak}д`,
        proofText: evDetail,
        xpDelta: totalAwardXp,
        statDeltas,
        resourceDeltas: appliedRes,
        highlightText:
          streakMilestone !== null
            ? `Бонус за 7-дневный стрик (7/7) зачислен и записан в Хронику!`
            : metrics.cycleCompleted
              ? `Цикл 21/21 завершён! Можно перевести в поддержку или начать цикл #${target.cycleNumber + 1}.`
              : undefined,
      };

      return commitImmediateState({
        ...prev,
        totalXp: nextTotalXp,
        baseStats: nextBaseStats,
        resources: nextResources,
        habits: habits.map((h) => (h.id === habitId ? finalHabit : h)),
        lastOutcomeCard: outcomeCard,
        eventLog: appendEventToLog(prev.eventLog, {
          id: createEventId('ev_hab'),
          timestamp: nowLabel,
          isoDate: todayKey,
          recordedAt: nowIso,
          actionKey: habitActionKey,
          title: evTitle,
          detail: evDetail,
          proofText: `Отметка привычки «${target.title}» за ${todayKey} (${metrics.totalCycleDays}/21)`,
          formula:
            streakMilestone !== null
              ? `Привычка +${baseDailyXp} XP + бонус стрика 7/7 (+${streakBonusXp} XP) = +${totalAwardXp} XP`
              : `Привычка (день ${metrics.totalCycleDays}/21) = +${totalAwardXp} XP`,
          xpDelta: totalAwardXp,
          statDeltas,
          resourceDeltas: appliedRes,
          type: 'quest',
        }),
        lastSavedAt: nowIso,
      });
    });
  };

  const handleActivateCatalogHabit = (template: HabitCatalogTemplate) => {
    soundEngine.playClick();
    const todayKey = getTodayIso();
    setState((prev) => {
      const habits = prev.habits ?? [];
      const existing = habits.find((h) => h.id === template.id);
      if (existing) {
        if (existing.status === 'active') return prev;
        return {
          ...prev,
          habits: habits.map((h) => (h.id === template.id ? { ...h, status: 'active' } : h)),
          lastSavedAt: new Date().toISOString(),
        };
      }
      const created = createHabitFromTemplate(template, todayKey);
      return {
        ...prev,
        habits: [created, ...habits],
        lastSavedAt: new Date().toISOString(),
      };
    });
  };

  const handleCreateCustomHabit = (payload: CustomHabitCreatePayload) => {
    soundEngine.playClick();
    const todayKey = getTodayIso();
    const newHabit: HabitItem = {
      id: `hab_custom_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      title: payload.title,
      description: payload.description,
      branch: payload.branch,
      category: payload.category,
      targetStats: payload.targetStats,
      resourceBonus: payload.resourceBonus,
      status: 'active',
      cycleNumber: 1,
      cycleStartDate: todayKey,
      completedDates: [],
      totalCompletedAllTime: 0,
      bestStreak: 0,
      streakBonusWeeksAwarded: [],
      isCustom: true,
      createdAt: new Date().toISOString(),
    };
    setState((prev) => ({
      ...prev,
      habits: [newHabit, ...(prev.habits ?? [])],
      eventLog: [
        {
          id: `ev_hab_add_${Date.now()}`,
          timestamp: formatNow(),
          isoDate: todayKey,
          title: `Добавлена привычка (21д): ${newHabit.title}`,
          detail: newHabit.description,
          type: 'system',
        },
        ...prev.eventLog,
      ],
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleSetHabitStatus = (habitId: string, status: HabitStatus) => {
    soundEngine.playClick();
    setState((prev) => ({
      ...prev,
      habits: (prev.habits ?? []).map((h) => (h.id === habitId ? { ...h, status } : h)),
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleStartNextHabitCycle = (habitId: string) => {
    soundEngine.playLevelUp();
    const todayKey = getTodayIso();
    setState((prev) => ({
      ...prev,
      habits: (prev.habits ?? []).map((h) =>
        h.id === habitId
          ? {
              ...h,
              status: 'active',
              cycleNumber: (h.cycleNumber || 1) + 1,
              cycleStartDate: todayKey,
              completedDates: [],
              streakBonusWeeksAwarded: [],
            }
          : h
      ),
      eventLog: [
        {
          id: `ev_hab_cycle_${Date.now()}`,
          timestamp: formatNow(),
          isoDate: todayKey,
          title: 'Запущен новый 21-дневный цикл привычки',
          detail: `Привычка переведена в следующий цикл 3×7 с сохранением общей истории отметок.`,
          type: 'system',
        },
        ...prev.eventLog,
      ],
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleReorderComboPriority = (comboId: string, direction: 'up' | 'down') => {
    soundEngine.playClick();
    setState((prev) => {
      const currentOrder = getOrderedSynergyCombos(prev.habitComboPriorityOrder).map((c) => c.id);
      const idx = currentOrder.indexOf(comboId);
      if (idx < 0) return prev;
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= currentOrder.length) return prev;
      const nextOrder = [...currentOrder];
      const [moved] = nextOrder.splice(idx, 1);
      nextOrder.splice(targetIdx, 0, moved);
      return {
        ...prev,
        habitComboPriorityOrder: nextOrder,
        lastSavedAt: new Date().toISOString(),
      };
    });
  };

  const handleClaimSynergyCombo = (
    comboId: string,
    weekKey: string,
    coords: { x: number; y: number }
  ) => {
    const todayKey = getTodayIso();
    const nowLabel = formatNow();
    const nowIso = new Date().toISOString();

    setState((prev) => {
      if (prev.habitComboClaims?.[weekKey]) return prev;
      const evaluatedList = evaluateSynergyCombos(prev, todayKey);
      const evaluated = evaluatedList.find((item) => item.combo.id === comboId);
      if (
        !evaluated ||
        evaluated.relapseBlocked ||
        !evaluated.readyToClaimWeekKey ||
        evaluated.readyToClaimWeekKey !== weekKey ||
        evaluated.effectiveBonusXp <= 0
      ) {
        soundEngine.playError();
        return prev;
      }

      const { combo, effectiveBonusXp, effectiveBonusStats, effectiveBonusResources } = evaluated;

      const nextBaseStats = { ...prev.baseStats };
      for (const [k, delta] of Object.entries(effectiveBonusStats) as [StatKey, number][]) {
        if (typeof delta === 'number' && delta !== 0) {
          nextBaseStats[k] = Math.min(100, Number((nextBaseStats[k] + delta).toFixed(2)));
        }
      }

      const nextResources = {
        hp: Math.min(100, Math.round(prev.resources.hp + (effectiveBonusResources.hp ?? 0))),
        mana: Math.min(100, Math.round(prev.resources.mana + (effectiveBonusResources.mana ?? 0))),
        spirit: Math.min(100, Math.round(prev.resources.spirit + (effectiveBonusResources.spirit ?? 0))),
      };

      const formulaLine = `База ${combo.bonusXp} XP × Вес приоритета ${Math.round(evaluated.priorityWeightFactor * 100)}% × Контур ${evaluated.contourMultiplier.toFixed(2)}× × ${evaluated.evidenceTier.label} (${evaluated.evidenceTier.multiplier.toFixed(2)}×) = +${effectiveBonusXp} XP`;

      const prevLevel = getLevelInfo(prev.totalXp, prev).level;
      const nextTotalXp = prev.totalXp + effectiveBonusXp;
      const nextDraft: PlayerState = {
        ...prev,
        totalXp: nextTotalXp,
        baseStats: nextBaseStats,
        resources: nextResources,
        habitComboClaims: {
          ...(prev.habitComboClaims ?? {}),
          [weekKey]: nowIso,
        },
        eventLog: appendEventToLog(prev.eventLog, {
          id: createEventId('ev_combo'),
          timestamp: nowLabel,
          isoDate: todayKey,
          recordedAt: nowIso,
          actionKey: `synergy_combo:${weekKey}`,
          title: `Сет-бонус синергии (окно 7д): «${combo.name}»`,
          detail: `${combo.subtitle} · Приоритет #${evaluated.priorityIndex + 1} (${Math.round(evaluated.priorityWeightFactor * 100)}%) · ${evaluated.evidenceTier.label}`,
          proofText: `Окно 7д закрыто 7/7 по всем 3 привычкам · ${evaluated.evidenceTier.detail}`,
          formula: formulaLine,
          xpDelta: effectiveBonusXp,
          statDeltas: effectiveBonusStats,
          resourceDeltas: effectiveBonusResources,
          type: 'quest',
        }),
        lastSavedAt: nowIso,
      };

      const nextLevelInfo = getLevelInfo(nextTotalXp, nextDraft);
      soundEngine.playLevelUp();
      spawnParticle(
        coords.x,
        coords.y - 20,
        nextLevelInfo.level > prevLevel
          ? `УРОВЕНЬ ${nextLevelInfo.level}! +${effectiveBonusXp} XP`
          : `СЕТ-БОНУС +${effectiveBonusXp} XP`,
        `${combo.name} · ${evaluated.evidenceTier.label}`,
        'emerald'
      );

      return {
        ...nextDraft,
        lastOutcomeCard: {
          id: `out_combo_${Date.now()}`,
          timestamp: nowLabel,
          kind: 'quest',
          title: `Синергия привычек (окно 7д): «${combo.name}»`,
          factSummary: `Приоритет #${evaluated.priorityIndex + 1} (${Math.round(evaluated.priorityWeightFactor * 100)}%) · ${evaluated.evidenceTier.label} · Масштаб ×${evaluated.effectiveScaleMultiplier.toFixed(2)}`,
          proofText: combo.subtitle,
          xpDelta: effectiveBonusXp,
          statDeltas: effectiveBonusStats,
          resourceDeltas: effectiveBonusResources,
          formulaText: formulaLine,
          highlightText:
            nextLevelInfo.level > prevLevel
              ? `Сет-бонус зачислен и открыл Уровень ${nextLevelInfo.level}!`
              : nextLevelInfo.gateBlocked && nextLevelInfo.nextLevelGate
                ? `Сет-бонус зачислен (+${effectiveBonusXp} XP в запас до ворот Ур. ${nextLevelInfo.level + 1})`
                : 'Сет-бонус за скользящие 7/7 зачислен в Хронику!',
        },
      };
    });
  };

  const handleSetTaskImportance = (taskId: string, importance: TaskImportance) => {
    soundEngine.playClick();
    setState((prev) => ({
      ...prev,
      taskImportanceById: {
        ...(prev.taskImportanceById ?? {}),
        [taskId]: importance,
      },
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleDeferBlindSpotItem = (payload: {
    targetId: string;
    title: string;
    reason: string;
  }) => {
    const cleanReason = payload.reason.trim();
    if (cleanReason.length < 4) return;
    soundEngine.playClick();
    const todayKey = getTodayIso();
    const tomorrowKey = getTomorrowLocalDateKey();
    const nowLabel = formatNow();
    const record: DeferredTaskItem = {
      id: `def_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      targetId: payload.targetId,
      title: payload.title,
      reason: cleanReason,
      deferredOnDate: todayKey,
      deferUntilDate: tomorrowKey,
      timestamp: nowLabel,
    };
    setState((prev) => ({
      ...prev,
      deferredItems: [
        record,
        ...(prev.deferredItems ?? []).filter((d) => d.targetId !== payload.targetId),
      ].slice(0, 50),
      eventLog: [
        {
          id: `ev_def_${Date.now()}`,
          timestamp: nowLabel,
          isoDate: todayKey,
          title: `Честный перенос: ${payload.title}`,
          detail: `Перенесено до ${tomorrowKey} · Причина: ${cleanReason}`,
          type: 'system',
        },
        ...prev.eventLog,
      ],
      lastSavedAt: new Date().toISOString(),
    }));
  };

  const handleConfirmMediaPermission = (kind: 'camera' | 'mic') => {
    soundEngine.playClick();
    const nowIso = new Date().toISOString();
    setState((prev) => {
      const nextPerms: MediaPermissionsState = {
        cameraConfirmed: prev.mediaPermissions?.cameraConfirmed ?? false,
        micConfirmed: prev.mediaPermissions?.micConfirmed ?? false,
        cameraConfirmedAt: prev.mediaPermissions?.cameraConfirmedAt,
        micConfirmedAt: prev.mediaPermissions?.micConfirmedAt,
        ...(kind === 'camera'
          ? { cameraConfirmed: true, cameraConfirmedAt: nowIso }
          : { micConfirmed: true, micConfirmedAt: nowIso }),
      };
      return {
        ...prev,
        mediaPermissions: nextPerms,
        lastSavedAt: nowIso,
      };
    });
  };

  const handleLogPillarToggle = (payload: {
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
  }) => {
    const dk = payload.dateKey || getTodayIso();
    const cleanArtifactUrl = normalizeArtifactUrl(payload.artifactUrl);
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

    const withUpdatedPillarMap = (draft: PlayerState): Record<string, Record<string, boolean>> => {
      const existingDay = draft.dailyPillarsByDate?.[dk] ?? {};
      const nextDay: Record<string, boolean> = {};
      for (const p of DAILY_PILLARS) {
        nextDay[p.id] = p.id === payload.pillarId ? payload.completed : Boolean(existingDay[p.id]);
      }
      return {
        ...(draft.dailyPillarsByDate ?? {}),
        [dk]: nextDay,
      };
    };

    const actionKey = `pillar:${dk}:${payload.pillarId}`;

    if (payload.completed) {
      const category: ActionCategory = pillarCategoryMap[payload.pillarId] ?? 'strength_workout';
      const coords = payload.coords ?? {
        x: typeof window !== 'undefined' ? window.innerWidth / 2 : 240,
        y: typeof window !== 'undefined' ? window.innerHeight / 3 : 240,
      };
      const proofText = `Выполнен столп «${payload.title}» (${payload.time}): ${payload.task}${
        payload.reason ? ` · ${payload.reason}` : ''
      }`;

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
          actionKey,
          isoDateOverride: dk,
          artifactUrl: cleanArtifactUrl,
          highlightText: `4 Столпа дня: ${payload.completedCount}/${payload.totalCount}`,
          extraUpdater: (draft) => ({
            ...draft,
            dailyPillarsByDate: withUpdatedPillarMap(draft),
            dailyRecordedAtByDate: {
              ...(draft.dailyRecordedAtByDate ?? {}),
              [dk]: new Date().toISOString(),
            },
          }),
        }
      );
      return;
    }

    soundEngine.playClick();
    const nowIso = new Date().toISOString();
    const nowLabel = formatNow();
    setState((prev) => {
      const activeOriginal = findActiveLedgerEntry(prev.eventLog, actionKey);
      const reversalEvent: EventLogEntry = activeOriginal
        ? buildReversalEvent(activeOriginal, {
            title: `Снята отметка Столпа: ${payload.time} · ${payload.title}`,
            detail: `${payload.task} · Прогресс дня: ${payload.completedCount}/${payload.totalCount} · Начисленный XP/статы скорректированы`,
            isoDate: dk,
            timestamp: nowLabel,
            type: 'pillar_completion',
          })
        : {
            id: createEventId('ev_pillar_undo'),
            timestamp: nowLabel,
            isoDate: dk,
            recordedAt: nowIso,
            actionKey,
            isReversal: true,
            title: `Снята отметка Столпа: ${payload.time} · ${payload.title}`,
            detail: `${payload.task} · Прогресс дня: ${payload.completedCount}/${payload.totalCount}`,
            type: 'pillar_completion',
          };

      const adjusted = activeOriginal ? applyLedgerAdjustmentToState(prev, reversalEvent) : {};

      return commitImmediateState({
        ...prev,
        ...adjusted,
        dailyPillarsByDate: withUpdatedPillarMap(prev),
        dailyRecordedAtByDate: {
          ...(prev.dailyRecordedAtByDate ?? {}),
          [dk]: nowIso,
        },
        eventLog: appendEventToLog(prev.eventLog, reversalEvent),
        lastSavedAt: nowIso,
      });
    });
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
    const versionedExport: PlayerState = {
      ...latestStateRef.current,
      schemaVersion: PLAYER_STATE_SCHEMA_VERSION,
    };
    const blob = new Blob([JSON.stringify(versionedExport, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `greedy-games-rpg-backup-${getTodayIso()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportFieldSnapshot = () => {
    soundEngine.playClick();
    const snapshot = buildFieldBridgeExportSnapshot(latestStateRef.current);
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tgcloud-field-context-${getTodayIso()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFieldRecords = (
    rawText: string
  ): { ok: boolean; report?: FieldImportReport; parseErrors: string[]; error?: string } => {
    const parsed = parseFieldBridgeInput(rawText);
    if (parsed.records.length === 0) {
      soundEngine.playError();
      return {
        ok: false,
        parseErrors: parsed.errors,
        error: parsed.errors[0] ?? 'Не найдено валидных полевых записей.',
      };
    }

    const prev = latestStateRef.current;
    const { nextState, report } = applyFieldInboxRecords(prev, parsed.records);
    if (report.importedCount > 0) {
      latestStateRef.current = nextState;
      setState(nextState);
      if (!storageWriteBlockedRef.current && isIdbHydratedRef.current) {
        void persistStateToIdb(nextState);
      }
      soundEngine.playXpGain();
    } else {
      soundEngine.playClick();
    }

    return {
      ok: true,
      report,
      parseErrors: parsed.errors,
    };
  };

  const handleImportBackup = (
    jsonText: string,
    options?: { fromDrive?: boolean; fallbackTimestamp?: string; mergeWithLocal?: boolean }
  ): { ok: boolean; mergedState?: PlayerState; error?: string } => {
    const validation = validateAndMigrateBackupJson(
      jsonText,
      options?.fromDrive ? 'google_drive_import' : 'json_backup_import'
    );
    if (!validation.ok || !validation.state) {
      soundEngine.playError();
      if (validation.quarantineRecord) {
        void saveQuarantineRecordToIdb(validation.quarantineRecord);
        setState((prev) => ({
          ...prev,
          quarantine: appendQuarantineRecords(prev.quarantine, validation.quarantineRecord!),
        }));
      }
      return {
        ok: false,
        error:
          validation.error ??
          'Файл не похож на валидный бэкап «Жадные Игры — RPG OS». Сырые данные сохранены в карантин.',
      };
    }

    const parsed = validation.state;
    const restoredCloud = mergeWithBaseState(parsed, false);
    const finalState = options?.mergeWithLocal
      ? mergeWithBaseState(deepMergePlayerStates(latestStateRef.current, restoredCloud), false)
      : restoredCloud;
    finalState.schemaVersion = PLAYER_STATE_SCHEMA_VERSION;

    if (options?.fromDrive && !options?.mergeWithLocal) {
      suppressNextAutoSyncRef.current = true;
      finalState.lastSavedAt =
        typeof parsed.lastSavedAt === 'string' && parsed.lastSavedAt
          ? parsed.lastSavedAt
          : (options.fallbackTimestamp ?? new Date().toISOString());
    } else {
      finalState.lastSavedAt = new Date().toISOString();
    }

    // Immediately update ref & persist to IndexedDB before any Drive sync
    storageWriteBlockedRef.current = false;
    latestStateRef.current = finalState;
    void persistStateToIdb(finalState);

    soundEngine.playLevelUp();
    setState(finalState);
    setStorageWarning(null);
    return { ok: true, mergedState: finalState };
  };

  const handleResolveBlockedDriveMerge = async () => {
    if (!blockedDriveConflict) return;
    const conflict = blockedDriveConflict;
    setBlockedDriveConflict(null);
    const hydratedCloud = mergeWithBaseState(conflict.cloudState, false);
    const merged = mergeWithBaseState(
      deepMergePlayerStates(latestStateRef.current, hydratedCloud),
      false
    );
    merged.lastSavedAt = new Date().toISOString();
    storageWriteBlockedRef.current = false;
    latestStateRef.current = merged;
    await persistStateToIdb(merged);
    setStorageWarning(null);
    suppressNextAutoSyncRef.current = true;
    setState(merged);
    soundEngine.playLevelUp();
    await pushLocalToDriveNow(merged, { bypassGuard: true });
  };

  const handleResolveBlockedDriveRestore = () => {
    if (!blockedDriveConflict) return;
    const conflict = blockedDriveConflict;
    setBlockedDriveConflict(null);
    handleImportBackup(conflict.cloudJson, {
      fromDrive: true,
      fallbackTimestamp: conflict.file.modifiedTime,
      mergeWithLocal: false,
    });
  };

  const handleSaveAiHqFavorite = useCallback(
    (payload: { role: AiHqFavoriteItem['role']; promptPreview: string; text: string }) => {
      const cleanText = payload.text.trim();
      if (!cleanText) return;
      soundEngine.playClick();
      const nowIso = new Date().toISOString();
      const todayKey = getTodayIso();
      const newFav: AiHqFavoriteItem = {
        id: `ai_fav_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        role: payload.role,
        promptPreview: payload.promptPreview.trim().slice(0, 140),
        text: cleanText,
        isoDate: todayKey,
        recordedAt: nowIso,
      };
      setState((prev) => {
        const next: PlayerState = {
          ...prev,
          aiHqFavorites: [newFav, ...(prev.aiHqFavorites ?? [])].slice(0, 50),
          lastSavedAt: nowIso,
        };
        if (!storageWriteBlockedRef.current && isIdbHydratedRef.current) {
          void persistStateToIdb(next);
        }
        return next;
      });
    },
    [persistStateToIdb]
  );

  const handleRemoveAiHqFavorite = useCallback(
    (favoriteId: string) => {
      soundEngine.playClick();
      const nowIso = new Date().toISOString();
      setState((prev) => {
        const next: PlayerState = {
          ...prev,
          aiHqFavorites: (prev.aiHqFavorites ?? []).filter((item) => item.id !== favoriteId),
          lastSavedAt: nowIso,
        };
        if (!storageWriteBlockedRef.current && isIdbHydratedRef.current) {
          void persistStateToIdb(next);
        }
        return next;
      });
    },
    [persistStateToIdb]
  );

  const handleRestoreLatestData = useCallback(async (): Promise<{
    ok: boolean;
    message: string;
  }> => {
    if (isRestoringData) {
      return { ok: false, message: 'Восстановление уже выполняется...' };
    }
    soundEngine.playClick();
    setIsRestoringData(true);
    setRestoreNotice(null);

    try {
      const sourcesUsed: string[] = [];
      let merged = latestStateRef.current;

      // 1. Read & merge local cache snapshots (IndexedDB primary, latest good, localStorage mirror)
      const localSnaps = await readAllLocalRecoverySnapshots();

      for (const snap of localSnaps) {
        const hydratedSnap = mergeWithBaseState(snap.state, false);
        if (!isLikelyEmptyDefaultState(hydratedSnap)) {
          merged = mergeWithBaseState(deepMergePlayerStates(merged, hydratedSnap), false);
          sourcesUsed.push(snap.label);
        }
      }

      // 1b. Pull & merge latest snapshot from Supabase (active prod/dev profile)
      const supaProfile = supabaseProfileRef.current;
      const supaRes = await fetchPlayerStateFromSupabase(supaProfile);
      if (supaRes.ok && supaRes.row && !isLikelyEmptyDefaultState(supaRes.row.state)) {
        const hydratedSupa = mergeWithBaseState(supaRes.row.state, false);
        merged = mergeWithBaseState(deepMergePlayerStates(merged, hydratedSupa), false);
        sourcesUsed.push(`Supabase (${supaProfile})`);
        supabaseInitialPullDoneRef.current = true;
      }

      // 2. If Google Drive token is active, also pull & merge the latest canonical cloud file
      let driveChecked = false;
      let driveHadCloud = false;
      const token = await getAccessToken();
      if (token) {
        driveChecked = true;
        try {
          const folder = await findBackupFolder(token);
          if (folder) {
            const latest = await findLatestSyncBackupInFolder(token, folder.id);
            if (latest) {
              const cloudText = await downloadDriveFileText(token, latest.id);
              const cloudParsed = JSON.parse(cloudText) as Partial<PlayerState>;
              if (cloudParsed && typeof cloudParsed === 'object' && cloudParsed.owner) {
                const hydratedCloud = mergeWithBaseState(cloudParsed, false);
                merged = mergeWithBaseState(deepMergePlayerStates(merged, hydratedCloud), false);
                driveHadCloud = true;
                sourcesUsed.push('Google Диск');
                updateDriveSyncMeta({
                  folderId: folder.id,
                  folderName: folder.name,
                  fileId: latest.id,
                  lastFileName: latest.name,
                  lastSyncedAt: latest.modifiedTime ?? new Date().toISOString(),
                });
              }
            }
          }
          setInitialDriveSyncCompleted(true);
          setDriveAutoSyncConfirmed(true);
        } catch (driveErr) {
          if (driveErr instanceof DriveAuthExpiredError) {
            setDriveAutoSyncInfo((prev) => ({
              ...prev,
              confirmedInSession: false,
              status: 'needs_reauth',
              errorMessage: driveErr.message,
            }));
          }
        }
      }

      storageWriteBlockedRef.current = false;
      latestStateRef.current = merged;
      await persistStateToIdb(merged);
      suppressNextAutoSyncRef.current = true;
      setState(merged);
      setStorageWarning(null);

      const todayKey = getTodayIso();
      const foodTodayCount = merged.foodLog.filter(
        (f) => resolveFoodEntryDateKey(f) === todayKey
      ).length;
      const sleepDaysCount = Object.keys(merged.sleepLogByDate ?? merged.sleepByDate ?? {}).length;
      const pillarsTodayCount = DAILY_PILLARS.filter((p) =>
        Boolean(merged.dailyPillarsByDate?.[todayKey]?.[p.id])
      ).length;
      const favsCount = (merged.aiHqFavorites ?? []).length;
      const savedTimeLabel = merged.lastSavedAt
        ? new Date(merged.lastSavedAt).toLocaleString('ru-RU', {
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          })
        : formatNow();

      const uniqueSources = Array.from(new Set(sourcesUsed));
      const sourcesText =
        uniqueSources.length > 0 ? uniqueSources.join(' + ') : 'текущий локальный снимок';
      const driveHint = !driveChecked
        ? ' (если данные на другом устройстве — нажмите «Обновить доступ Drive» в полосе выше)'
        : !driveHadCloud
          ? ' (в Google Диске файл пока пуст — локальный прогресс сохранён)'
          : '';

      const msg = `Восстановлено (${sourcesText}, снимок ${savedTimeLabel}): питание сегодня ${foodTodayCount} · всего еды ${merged.foodLog.length} · сон ${sleepDaysCount} дн. · столпы сегодня ${pillarsTodayCount}/4 · избранное AI-Штаба ${favsCount} · ${merged.totalXp} XP.${driveHint}`;

      soundEngine.playLevelUp();
      setRestoreNotice({
        kind: uniqueSources.length > 0 ? 'ok' : 'info',
        text: msg,
      });
      return { ok: true, message: msg };
    } catch (err) {
      soundEngine.playError();
      const msg =
        err instanceof Error && err.message
          ? `Не удалось восстановить данные: ${err.message}`
          : 'Ошибка при восстановлении данных. Локальный прогресс в памяти не затронут.';
      setRestoreNotice({ kind: 'err', text: msg });
      return { ok: false, message: msg };
    } finally {
      setIsRestoringData(false);
    }
  }, [isRestoringData, persistStateToIdb]);

  const handleSaveFlowPrompt = (payload: {
    title: string;
    target: FlowPipelineTarget;
    prompt: string;
    negativePrompt?: string;
    referenceNote?: string;
  }) => {
    const nowIso = new Date().toISOString();
    const nowLabel = formatNow();
    const item: FlowPromptTemplate = {
      id: `fp_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      title: payload.title,
      target: payload.target,
      prompt: payload.prompt,
      negativePrompt: payload.negativePrompt,
      referenceNote: payload.referenceNote,
      updatedAt: nowLabel,
      isCustom: true,
    };
    setState((prev) => {
      const currFlow: FlowStudioState = prev.flowStudio ?? { customPrompts: [], runs: [] };
      const next: PlayerState = {
        ...prev,
        flowStudio: {
          ...currFlow,
          customPrompts: [item, ...currFlow.customPrompts].slice(0, 60),
        },
        eventLog: appendEventToLog(prev.eventLog, {
          id: createEventId('ev_flow_prompt'),
          timestamp: nowLabel,
          isoDate: getTodayIso(),
          recordedAt: nowIso,
          title: `Flow · Сохранён промпт: ${item.title}`,
          detail: item.referenceNote || item.prompt.slice(0, 100),
          type: 'system',
        }),
        lastSavedAt: nowIso,
      };
      latestStateRef.current = next;
      if (!storageWriteBlockedRef.current && isIdbHydratedRef.current) {
        void persistStateToIdb(next);
      }
      return next;
    });
    if (typeof window !== 'undefined') {
      spawnParticle(window.innerWidth / 2, 160, 'Промпт сохранён', payload.title, 'emerald');
    }
  };

  const handleDeleteFlowPrompt = (promptId: string) => {
    const nowIso = new Date().toISOString();
    setState((prev) => {
      const currFlow: FlowStudioState = prev.flowStudio ?? { customPrompts: [], runs: [] };
      const next: PlayerState = {
        ...prev,
        flowStudio: {
          ...currFlow,
          customPrompts: currFlow.customPrompts.filter((p) => p.id !== promptId),
        },
        lastSavedAt: nowIso,
      };
      latestStateRef.current = next;
      if (!storageWriteBlockedRef.current && isIdbHydratedRef.current) {
        void persistStateToIdb(next);
      }
      return next;
    });
  };

  const handleAddFlowRun = (payload: {
    title: string;
    target: FlowPipelineTarget;
    status: FlowRunStatus;
    artifactPathOrUrl?: string;
    notes: string;
  }) => {
    const nowIso = new Date().toISOString();
    const nowLabel = formatNow();
    const record: FlowRunRecord = {
      id: `fr_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      timestamp: nowLabel,
      isoDate: getTodayIso(),
      target: payload.target,
      title: payload.title,
      status: payload.status,
      artifactPathOrUrl: payload.artifactPathOrUrl,
      notes: payload.notes,
    };
    setState((prev) => {
      const currFlow: FlowStudioState = prev.flowStudio ?? { customPrompts: [], runs: [] };
      const next: PlayerState = {
        ...prev,
        flowStudio: {
          ...currFlow,
          runs: [record, ...currFlow.runs].slice(0, 120),
        },
        eventLog: appendEventToLog(prev.eventLog, {
          id: createEventId('ev_flow_run'),
          timestamp: nowLabel,
          isoDate: getTodayIso(),
          recordedAt: nowIso,
          title: `Flow · Зафиксирован результат: ${record.title}`,
          detail: `${record.notes}${record.artifactPathOrUrl ? ` · ${record.artifactPathOrUrl}` : ''}`,
          type: 'system',
        }),
        lastSavedAt: nowIso,
      };
      latestStateRef.current = next;
      if (!storageWriteBlockedRef.current && isIdbHydratedRef.current) {
        void persistStateToIdb(next);
      }
      return next;
    });
    if (typeof window !== 'undefined') {
      spawnParticle(window.innerWidth / 2, 160, 'Flow · Записано', payload.title, 'gold');
    }
  };

  const handleCycleFlowRunStatus = (runId: string) => {
    const order: FlowRunStatus[] = ['draft', 'in_colab', 'accepted'];
    const nowIso = new Date().toISOString();
    setState((prev) => {
      const currFlow: FlowStudioState = prev.flowStudio ?? { customPrompts: [], runs: [] };
      const next: PlayerState = {
        ...prev,
        flowStudio: {
          ...currFlow,
          runs: currFlow.runs.map((r) => {
            if (r.id !== runId) return r;
            const nextStatus = order[(order.indexOf(r.status) + 1) % order.length];
            return { ...r, status: nextStatus };
          }),
        },
        lastSavedAt: nowIso,
      };
      latestStateRef.current = next;
      if (!storageWriteBlockedRef.current && isIdbHydratedRef.current) {
        void persistStateToIdb(next);
      }
      return next;
    });
  };

  const handleDeleteFlowRun = (runId: string) => {
    const nowIso = new Date().toISOString();
    setState((prev) => {
      const currFlow: FlowStudioState = prev.flowStudio ?? { customPrompts: [], runs: [] };
      const next: PlayerState = {
        ...prev,
        flowStudio: {
          ...currFlow,
          runs: currFlow.runs.filter((r) => r.id !== runId),
        },
        lastSavedAt: nowIso,
      };
      latestStateRef.current = next;
      if (!storageWriteBlockedRef.current && isIdbHydratedRef.current) {
        void persistStateToIdb(next);
      }
      return next;
    });
  };

  const handleSetLivePortraitVideoPath = (path: string) => {
    const nowIso = new Date().toISOString();
    setState((prev) => {
      const currFlow: FlowStudioState = prev.flowStudio ?? { customPrompts: [], runs: [] };
      const next: PlayerState = {
        ...prev,
        flowStudio: {
          ...currFlow,
          livePortraitVideoPath: path || undefined,
        },
        lastSavedAt: nowIso,
      };
      latestStateRef.current = next;
      if (!storageWriteBlockedRef.current && isIdbHydratedRef.current) {
        void persistStateToIdb(next);
      }
      return next;
    });
    if (typeof window !== 'undefined') {
      spawnParticle(
        window.innerWidth / 2,
        160,
        path ? 'LivePortrait подключён' : 'Включён живой 2D-арт',
        path || 'hero-stage-emerald.webp',
        'emerald'
      );
    }
  };

  const handleResetToPointA = () => {
    soundEngine.playClick();
    const fresh = createInitialState();
    storageWriteBlockedRef.current = false;
    latestStateRef.current = fresh;
    void persistStateToIdb(fresh, { allowStarterReset: true });
    if (supabaseInitialPullDoneRef.current) {
      void pushLocalToSupabaseNow(fresh, { allowEmptyReset: true });
    }
    setState(fresh);
  };

  return (
    <div className="relative min-h-[100dvh] w-full max-w-full bg-[#081711] text-[#F4EFE6] overflow-x-hidden">
      {/* Global +XP Particle Layer */}
      <XpParticles particles={particles} />

      {/* Prominent LocalStorage Error / Fallback Banner */}
      {storageWarning && (
        <div
          role="alert"
          className="relative z-50 border-b border-amber-500/50 bg-amber-950/95 text-amber-100"
        >
          <div className="max-w-5xl mx-auto px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <span className="leading-snug">{storageWarning}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleExportBackup}
                className="btn-3d-gold min-h-[34px] px-3 rounded-md text-xs flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Скачать JSON-бэкап</span>
              </button>
              <button
                type="button"
                onClick={() => setStorageWarning(null)}
                className="min-w-[34px] min-h-[34px] rounded-md bg-amber-900/60 hover:bg-amber-900 text-amber-200 flex items-center justify-center"
                aria-label="Скрыть предупреждение"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unified Data, Sync, Field Bridge & Quarantine Modal */}
      <DataSettingsModal
        open={showDataSettingsModal}
        onClose={() => setShowDataSettingsModal(false)}
        state={state}
        driveAutoSyncInfo={driveAutoSyncInfo}
        supabaseSyncInfo={supabaseSyncInfo}
        onSwitchSupabaseProfile={handleSwitchSupabaseProfile}
        onSyncSupabaseNow={() =>
          void pullAndSyncFromSupabase({ pushIfLocalNewer: true, silent: false })
        }
        isRestoringData={isRestoringData}
        restoreNotice={restoreNotice}
        onConfirmSessionAutoSync={handleConfirmSessionAutoSync}
        onRestoreLatestData={handleRestoreLatestData}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
        onExportFieldSnapshot={handleExportFieldSnapshot}
        onImportFieldRecords={handleImportFieldRecords}
        onResetToPointA={handleResetToPointA}
      />

      {restoreNotice && (
        <div
          className={`relative z-50 border-b ${
            restoreNotice.kind === 'err'
              ? 'border-rose-500/50 bg-rose-950/95 text-rose-100'
              : restoreNotice.kind === 'ok'
                ? 'border-emerald-500/50 bg-emerald-950/95 text-emerald-100'
                : 'border-[#C88A3B]/60 bg-[#0E291E]/95 text-[#F4EFE6]'
          }`}
        >
          <div className="max-w-5xl mx-auto px-3 sm:px-5 py-2 flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0 leading-snug">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>{restoreNotice.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setRestoreNotice(null)}
              className="min-w-[30px] min-h-[30px] rounded-md bg-black/25 hover:bg-black/40 flex items-center justify-center shrink-0"
              aria-label="Скрыть статус восстановления"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Drive Auto-Overwrite Protection Modal */}
      {blockedDriveConflict && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="drive-regression-guard-title"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="deco-panel w-full max-w-lg rounded-xl p-4 sm:p-5 space-y-4 border-amber-400/70">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-amber-300">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <h4 id="drive-regression-guard-title" className="font-display text-lg font-bold">
                  Автоперезапись Google Drive заблокирована
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setBlockedDriveConflict(null)}
                className="w-8 h-8 rounded-md bg-[#143528] border border-[#5C4018] text-[#CFE2D7] hover:text-[#F4EFE6] hover:border-[#C88A3B] flex items-center justify-center"
                aria-label="Закрыть предупреждение"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-[#CFE2D7] leading-relaxed">
              <p>
                Защита прогресса остановила запись в{' '}
                <strong className="text-[#E6B566]">{DRIVE_SYNC_FILENAME}</strong>, потому что в
                облачном файле сейчас больше данных, чем в локальном состоянии:
              </p>

              <ul className="rounded-lg bg-amber-950/40 border border-amber-500/40 p-3 space-y-1 text-amber-100 list-disc pl-6">
                {blockedDriveConflict.risk.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>

              <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                <div className="rounded-lg bg-[#081711]/85 border border-[#5C4018] p-2.5 space-y-1">
                  <div className="text-[#CFE2D7]/75 font-sans font-semibold">Локально сейчас</div>
                  <div>Питание сегодня: {blockedDriveConflict.risk.localSummary.foodToday}</div>
                  <div>4 Столпа сегодня: {blockedDriveConflict.risk.localSummary.pillarsToday}/4</div>
                  <div>Привычки сегодня: {blockedDriveConflict.risk.localSummary.habitsToday}</div>
                  <div>Ссылки-артефакты: {blockedDriveConflict.risk.localSummary.goalArtifactsCount}</div>
                  <div>Хроника: {blockedDriveConflict.risk.localSummary.chronicleTotal}</div>
                  <div>Опыт: {blockedDriveConflict.risk.localSummary.totalXp} XP</div>
                </div>
                <div className="rounded-lg bg-emerald-950/30 border border-emerald-500/40 p-2.5 space-y-1 text-emerald-100">
                  <div className="text-emerald-300 font-sans font-semibold">В Google Drive</div>
                  <div>Питание сегодня: {blockedDriveConflict.risk.cloudSummary.foodToday}</div>
                  <div>4 Столпа сегодня: {blockedDriveConflict.risk.cloudSummary.pillarsToday}/4</div>
                  <div>Привычки сегодня: {blockedDriveConflict.risk.cloudSummary.habitsToday}</div>
                  <div>Ссылки-артефакты: {blockedDriveConflict.risk.cloudSummary.goalArtifactsCount}</div>
                  <div>Хроника: {blockedDriveConflict.risk.cloudSummary.chronicleTotal}</div>
                  <div>Опыт: {blockedDriveConflict.risk.cloudSummary.totalXp} XP</div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setBlockedDriveConflict(null)}
                className="btn-3d-navy min-h-[38px] px-3 rounded-lg text-xs text-[#F4EFE6]"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={handleResolveBlockedDriveRestore}
                className="btn-3d-navy min-h-[38px] px-3.5 rounded-lg text-xs text-[#E6B566] flex items-center gap-1.5"
              >
                <CloudDownload className="w-3.5 h-3.5" />
                <span>Восстановить из облака</span>
              </button>
              <button
                type="button"
                onClick={() => void handleResolveBlockedDriveMerge()}
                className="btn-3d-emerald min-h-[38px] px-4 rounded-lg text-xs font-bold flex items-center gap-1.5"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Объединить данные (без потерь)</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Stitch MMORPG HUD Command Hub + Deep Overlay Drawers */}
      <StitchHudShell
        state={state}
        activeDrawerTab={activeDrawerTab}
        activeDrawerGroup={activeDrawerGroup}
        driveAutoSyncInfo={driveAutoSyncInfo}
        supabaseSyncInfo={supabaseSyncInfo}
        isRestoringData={isRestoringData}
        storageWarning={storageWarning}
        hudImpulse={hudImpulse}
        onOpenDrawer={handleOpenDrawer}
        onSwitchDrawerTab={(tab) => setActiveDrawerTab(tab)}
        onCloseDrawer={handleCloseDrawer}
        onOpenDataSettings={() => setShowDataSettingsModal(true)}
        onToggleRecordingMode={handleToggleRecordingMode}
        onToggleSound={handleToggleSound}
        onUpdateAvatar3DSettings={handleUpdateAvatar3DSettings}
        renderDrawerContent={(drawerTab) => (
          <div className="space-y-5 min-w-0">
            {state.lastOutcomeCard && (
              <BroadcastOutcomeCard
                card={state.lastOutcomeCard}
                state={state}
                onDismiss={handleDismissOutcomeCard}
              />
            )}

            {drawerTab === 'cause_log' && (
              <CauseLogPanel state={state} onNavigateTab={handleSelectTab} />
            )}

            {drawerTab === 'day_season' && (
              <DaySeasonTab
                state={state}
                onCompleteQuest={handleCompleteQuest}
                onLogQuickAction={handleLogQuickAction}
                onLogWalkingSession={handleLogWalkingSession}
                onCompleteMeditation={handleCompleteMeditation}
                onGenerateQuest={handleGenerateQuest}
                onAddCustomQuest={handleAddCustomQuest}
                onAddThought={handleAddThought}
                onToggleBlackoutMode={handleToggleBlackoutMode}
                onToggleMorale={handleToggleMorale}
                onLogPillarToggle={handleLogPillarToggle}
                onToggleMainStep={handleToggleMainStep}
                onCompleteBlackoutAction={handleCompleteBlackoutAction}
                onUpdateCustomPillarTasks={handleUpdateCustomPillarTasks}
                onSaveMainStepText={handleSaveMainStepText}
                onCyclePillarVariant={handleCyclePillarVariant}
                onTogglePillarMicroMode={handleTogglePillarMicroMode}
                onSavePillarArtifact={handleSavePillarArtifact}
                onAdvanceDay={handleAdvanceDay}
                onLogRelapse={handleLogRelapse}
                onAdvanceRecoveryQuestStep={handleAdvanceRecoveryQuestStep}
                onLogCleanDay={handleLogCleanDay}
                onCloseDayEveningReview={handleCloseDayEveningReview}
                onSelectTab={handleSelectTab}
                onToggleHabitToday={handleToggleHabitToday}
                onSetTaskImportance={handleSetTaskImportance}
                onDeferBlindSpotItem={handleDeferBlindSpotItem}
                onConfirmMediaPermission={handleConfirmMediaPermission}
              />
            )}

            {drawerTab === 'habits_streaks' && (
              <HabitsStreaksTab
                state={state}
                onToggleHabitToday={handleToggleHabitToday}
                onActivateCatalogHabit={handleActivateCatalogHabit}
                onCreateCustomHabit={handleCreateCustomHabit}
                onSetHabitStatus={handleSetHabitStatus}
                onStartNextHabitCycle={handleStartNextHabitCycle}
                onClaimSynergyCombo={handleClaimSynergyCombo}
                onReorderComboPriority={handleReorderComboPriority}
              />
            )}

            {drawerTab === 'tree_stats' && (
              <StatsTreeTab state={state} onToggleGoalPreview={handleToggleGoalPreview} />
            )}

            {drawerTab === 'inventory' && (
              <InventoryTab
                state={state}
                onToggleEquip={handleToggleEquip}
                onUnlockItem={handleUnlockItem}
                onAddScannedItem={handleAddScannedItem}
                onSetItemPhoto={handleSetItemPhoto}
                onPlayScanSound={() => soundEngine.playScan()}
                onPlayErrorSound={() => soundEngine.playError()}
                onConfirmMediaPermission={handleConfirmMediaPermission}
              />
            )}

            {drawerTab === 'profession_books' && (
              <ProfessionBooksTab
                state={state}
                onTrainSkill={handleTrainSkill}
                onSaveBookState={handleSaveBookState}
                onAddBook={handleAddBook}
              />
            )}

            {drawerTab === 'trainer_food' && (
              <TrainerFoodTab
                state={state}
                onSetSleepHours={(hours, commitToLog = false, meta) => {
                  const exactHours = normalizeSleepHours(hours);
                  const todayKey = getTodayIso();
                  const targetDateKey =
                    meta?.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(meta.dateKey)
                      ? meta.dateKey
                      : todayKey;
                  const hasTimes =
                    isValidTimeHHMM(meta?.bedtime) && isValidTimeHHMM(meta?.wakeTime);
                  const nowIso = new Date().toISOString();
                  const sleepEntry: SleepLogEntry | null = hasTimes
                    ? {
                        bedtime: meta!.bedtime!,
                        wakeTime: meta!.wakeTime!,
                        hours: exactHours,
                        recordedAt: nowIso,
                      }
                    : null;
                  const windowLabel = sleepEntry
                    ? `${sleepEntry.bedtime} → ${sleepEntry.wakeTime}`
                    : undefined;
                  const isToday = targetDateKey === todayKey;

                  if (!commitToLog) {
                    setState((prev) => {
                      const next: PlayerState = {
                        ...prev,
                        owner: isToday
                          ? {
                              ...prev.owner,
                              sleepHours: exactHours,
                              ...(windowLabel ? { sleepWindow: windowLabel } : {}),
                            }
                          : prev.owner,
                        sleepByDate: {
                          ...(prev.sleepByDate ?? {}),
                          [targetDateKey]: exactHours,
                        },
                        sleepLogByDate: sleepEntry
                          ? {
                              ...(prev.sleepLogByDate ?? {}),
                              [targetDateKey]: sleepEntry,
                            }
                          : prev.sleepLogByDate,
                        sleepManuallySetAt: nowIso,
                        lastSavedAt: nowIso,
                      };
                      return commitImmediateState(next);
                    });
                    return {
                      ok: !storageWriteBlockedRef.current,
                      hours: exactHours,
                      bedtime: sleepEntry?.bedtime,
                      wakeTime: sleepEntry?.wakeTime,
                      dateKey: targetDateKey,
                    };
                  }

                  const sleepMeta = getSleepMultiplier(exactHours);
                  if (exactHours >= 6.5) {
                    soundEngine.playXpGain();
                  } else {
                    soundEngine.playClick();
                  }
                  if (typeof window !== 'undefined') {
                    spawnParticle(
                      window.innerWidth / 2,
                      Math.round(window.innerHeight * 0.28),
                      `Сон ${exactHours.toFixed(1)} ч · ×${sleepMeta.multiplier.toFixed(2)}`,
                      sleepMeta.label,
                      exactHours >= 6.5 ? 'emerald' : 'boss'
                    );
                  }
                  const sleepEventId = createEventId('ev_sleep');
                  const sleepEventTimestamp = formatNow();
                  setState((prev) => {
                    const next: PlayerState = {
                      ...prev,
                      owner: isToday
                        ? {
                            ...prev.owner,
                            sleepHours: exactHours,
                            ...(windowLabel ? { sleepWindow: windowLabel } : {}),
                          }
                        : prev.owner,
                      sleepByDate: {
                        ...(prev.sleepByDate ?? {}),
                        [targetDateKey]: exactHours,
                      },
                      sleepLogByDate: sleepEntry
                        ? {
                            ...(prev.sleepLogByDate ?? {}),
                            [targetDateKey]: sleepEntry,
                          }
                        : prev.sleepLogByDate,
                      sleepManuallySetAt: nowIso,
                      eventLog: appendEventToLog(prev.eventLog, {
                        id: sleepEventId,
                        timestamp: sleepEventTimestamp,
                        isoDate: targetDateKey,
                        recordedAt: nowIso,
                        title: windowLabel
                          ? `Сон зафиксирован: ${exactHours.toFixed(1)} ч (${windowLabel})`
                          : `Сон зафиксирован: ${exactHours.toFixed(1)} ч`,
                        detail: `${sleepMeta.label} · Множитель сна ${sleepMeta.multiplier}×`,
                        type: 'stat',
                      }),
                      lastSavedAt: nowIso,
                    };
                    return commitImmediateState(next);
                  });

                  if (storageWriteBlockedRef.current) {
                    return {
                      ok: false,
                      hours: exactHours,
                      bedtime: sleepEntry?.bedtime,
                      wakeTime: sleepEntry?.wakeTime,
                      dateKey: targetDateKey,
                      error:
                        'Запись в IndexedDB заблокирована после ошибки чтения при старте — сначала восстановите бэкап из Google Drive или JSON.',
                    };
                  }

                  return {
                    ok: true,
                    hours: exactHours,
                    bedtime: sleepEntry?.bedtime,
                    wakeTime: sleepEntry?.wakeTime,
                    dateKey: targetDateKey,
                  };
                }}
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
                onAddFoodBatch={handleAddFoodBatch}
                onRemoveFood={(id) => {
                  soundEngine.playClick();
                  setState((prev) => {
                    const nextFoodLog = prev.foodLog.filter((f) => f.id !== id);
                    const next: PlayerState = {
                      ...prev,
                      foodLog: nextFoodLog,
                      lastSavedAt: new Date().toISOString(),
                    };
                    return commitImmediateState(next);
                  });
                }}
                onClearTodayFood={(dateKey) => {
                  soundEngine.playClick();
                  const todayKey = getTodayIso();
                  const targetDateKey =
                    dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : todayKey;
                  setState((prev) => {
                    const nextFoodLog = prev.foodLog.filter(
                      (f) => resolveFoodEntryDateKey(f) !== targetDateKey
                    );
                    const next: PlayerState = {
                      ...prev,
                      foodLog: nextFoodLog,
                      lastSavedAt: new Date().toISOString(),
                    };
                    return commitImmediateState(next);
                  });
                }}
                onPlayScanSound={() => soundEngine.playScan()}
                onPlayErrorSound={() => soundEngine.playError()}
                onConfirmMediaPermission={handleConfirmMediaPermission}
                driveAutoSyncActive={driveAutoSyncInfo.confirmedInSession}
              />
            )}

            {drawerTab === 'finance' && (
              <FinanceTab
                state={state}
                onAdjustCash={handleAdjustCash}
                onPayDebt={handlePayDebt}
                onAddIncomeUsd={handleAddIncomeUsd}
                onDepositFund={handleDepositFund}
                onCompleteFinanceQuest={handleCompleteFinanceQuest}
                onLogOutreachTouch={handleLogOutreachTouch}
                onLogAiMiniDemo={handleLogAiMiniDemo}
                onSyncWeeklyFunnel={handleSyncWeeklyFunnel}
              />
            )}

            {drawerTab === 'goals_lore' && (
              <GoalsLoreTab
                state={state}
                driveAutoSyncInfo={driveAutoSyncInfo}
                onOpenDataSettings={() => setShowDataSettingsModal(true)}
                onUpdatePersonalProfile={handleUpdatePersonalProfile}
                onUpdateYoutube={handleUpdateYoutube}
                onAddGoalArtifact={handleAddGoalArtifact}
                onRemoveGoalArtifact={handleRemoveGoalArtifact}
              />
            )}

            {drawerTab === 'ai_hq' && (
              <AiHqTab
                state={state}
                onSaveFavorite={handleSaveAiHqFavorite}
                onRemoveFavorite={handleRemoveAiHqFavorite}
              />
            )}

            {drawerTab === 'flow_studio' && (
              <FlowStudioTab
                state={state}
                onSaveFlowPrompt={handleSaveFlowPrompt}
                onDeleteFlowPrompt={handleDeleteFlowPrompt}
                onAddFlowRun={handleAddFlowRun}
                onCycleFlowRunStatus={handleCycleFlowRunStatus}
                onDeleteFlowRun={handleDeleteFlowRun}
                onSetLivePortraitVideoPath={handleSetLivePortraitVideoPath}
              />
            )}

            {drawerTab === 'avatar_3d' && (
              <Suspense
                fallback={
                  <div className="deco-panel rounded-xl p-6 text-center text-xs text-[#CFE2D7]">
                    Загрузка модуля 3D-аватара...
                  </div>
                }
              >
                <Avatar3DTab
                  state={state}
                  onUpdateAvatar3DSettings={handleUpdateAvatar3DSettings}
                  onUpdateBodyMetrics={handleUpdateBodyMetrics}
                  onToggleGoalPreview={handleToggleGoalPreview}
                  onOpenFlowStudio={() => handleOpenDrawer('chronicle', 'flow_studio')}
                />
              </Suspense>
            )}
          </div>
        )}
      />
    </div>
  );
}
