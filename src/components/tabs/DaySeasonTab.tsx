import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BellRing,
  Brain,
  CalendarPlus,
  Check,
  CheckCircle2,
  Clapperboard,
  Clock,
  CloudSnow,
  Copy,
  Eye,
  Flame,
  Footprints,
  Mic,
  MicOff,
  Moon,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  Timer,
  Zap,
  MessageSquarePlus,
  RotateCcw,
} from 'lucide-react';
import type {
  ActionCategory,
  AutoDifficultyResult,
  MoodState,
  PlayerState,
  Quest,
  RelapseCategory,
  StatKey,
  StrengthExerciseType,
  TabId,
  TaskImportance,
} from '../../types/rpg';
import { RELAPSE_CATEGORY_META } from '../../data/initialState';
import {
  calculateActionScore,
  calculateFocusAutoC,
  calculateStrengthAutoC,
  calculateWalkingAutoC,
  CROSS_INFLUENCE,
  evaluateSystemCascade,
  getExerciseBaseline,
  getRecoveryQuestProgressSummary,
  getRelapseMultiplier,
  getSleepMultiplier,
  MIN_PROOF_LENGTH,
  STAT_META,
  validateProofText,
} from '../../utils/engine';
import {
  buildPsychologistGuidance,
  buildYoutubeProducerIdeas,
  detectRecommendedMoodState,
} from '../../utils/advisors';
import { evaluateProofEvidence } from '../../utils/proofTiers';
import {
  findVerifiedProofForTarget,
  getProofHintForTask,
} from '../../utils/proofContract';
import {
  DAILY_PILLARS,
  DEFAULT_MAIN_STEP_TEXT,
  downloadPillarsIcs,
  getLocalDateKey,
  getPillarMicroAction,
  getTomorrowLocalDateKey,
  type MainStepState,
} from '../../utils/pillarsCalendar';
import { resolveAdaptiveMainStep, resolveAllAdaptivePillars } from '../../utils/adaptiveSteps';
import {
  analyzeBlindSpotsAndMissed,
  computeHabitCycleMetrics,
  formatMediaPermissionError,
  resolveQuestImportance,
  TASK_IMPORTANCE_META,
} from '../../utils/habitsAndBlindSpots';
import { motion } from 'motion/react';
import { soundEngine } from '../../utils/sound';
import { DayPillarsSection, type DayPillarsSectionProps } from '../DayPillarsSection';
import { QuickActionsPanel, type QuickActionSubmitPayload } from '../QuickActionsPanel';

export interface QuestExecutionPayload {
  quest: Quest;
  autoResult: AutoDifficultyResult;
  proofText: string;
  artifactUrl?: string;
  walkingMinutesAdded?: number;
  strengthExercise?: StrengthExerciseType;
  strengthReps?: number;
}

interface DaySeasonTabProps extends Omit<DayPillarsSectionProps, 'state'> {
  state: PlayerState;
  onCompleteQuest: (payload: QuestExecutionPayload, coords: { x: number; y: number }) => void;
  onLogQuickAction: (payload: QuickActionSubmitPayload, coords: { x: number; y: number }) => void;
  onLogWalkingSession: (minutes: number, proofText: string, coords: { x: number; y: number }) => void;
  onCompleteMeditation: (durationMinutes: number, proofText: string, coords: { x: number; y: number }) => void;
  onGenerateQuest: () => void;
  onAddCustomQuest: (title: string, category: ActionCategory, baseXp: number) => void;
  onAddThought: (mood: MoodState, text: string, coords: { x: number; y: number }) => void;
  onToggleBlackoutMode: () => void;
  onAdvanceDay: () => { ok: boolean; message: string };
  onLogRelapse: (payload: {
    category: RelapseCategory;
    whatHappened: string;
    whatLost: string;
    recoveryQuest: string;
  }) => void;
  onAdvanceRecoveryQuestStep: (
    step: 1 | 2 | 3,
    proofText: string,
    coords: { x: number; y: number }
  ) => { ok: boolean; message?: string };
  onLogCleanDay: (cleanDayProof: string, coords: { x: number; y: number }) => void;
  onCloseDayEveningReview?: (payload: {
    movedForward: string;
    triggerFatigue: string;
    tomorrowMainStep: string;
    coords: { x: number; y: number };
  }) => void;
  onSelectTab?: (tab: TabId) => void;
  onToggleHabitToday?: (habitId: string, coords: { x: number; y: number }) => void;
  onSetTaskImportance?: (taskId: string, importance: TaskImportance) => void;
  onDeferBlindSpotItem?: (payload: { targetId: string; title: string; reason: string }) => void;
  onConfirmMediaPermission?: (kind: 'camera' | 'mic') => void;
}

const MOOD_OPTIONS: { id: MoodState; label: string; effect: string }[] = [
  { id: 'elevated', label: 'Подъём', effect: 'Мораль +15%' },
  { id: 'focused', label: 'Фокус', effect: 'Ясная голова' },
  { id: 'tired', label: 'Усталость', effect: 'Нужен сон' },
  { id: 'overloaded', label: 'Перегруз', effect: 'Сброс напряжения' },
];

interface QuestFactDraft {
  minutesInput: string;
  repsInput: string;
  exercise: StrengthExerciseType;
  isRecord: boolean;
  proofText: string;
  artifactUrl: string;
}

function getDefaultDraftForQuest(quest: Quest): QuestFactDraft {
  if (quest.category === 'strength_workout') {
    const isPullups = quest.title.toLowerCase().includes('подтяг');
    const isSquats = quest.title.toLowerCase().includes('присед');
    const exercise: StrengthExerciseType = isPullups
      ? 'pullups'
      : isSquats
        ? 'squats'
        : 'pushups';
    return {
      minutesInput: '',
      repsInput: '',
      exercise,
      isRecord: false,
      proofText: '',
      artifactUrl: '',
    };
  }
  return {
    minutesInput: '',
    repsInput: '',
    exercise: 'pushups',
    isRecord: false,
    proofText: '',
    artifactUrl: '',
  };
}

export const DaySeasonTab: React.FC<DaySeasonTabProps> = ({
  state,
  onCompleteQuest,
  onLogQuickAction,
  onLogWalkingSession,
  onCompleteMeditation,
  onGenerateQuest,
  onAddCustomQuest,
  onAddThought,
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
  onAdvanceDay,
  onLogRelapse,
  onAdvanceRecoveryQuestStep,
  onLogCleanDay,
  onCloseDayEveningReview,
  onSelectTab,
  onToggleHabitToday,
  onSetTaskImportance,
  onDeferBlindSpotItem,
  onConfirmMediaPermission,
}) => {
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customTitle, setCustomTitle] = useState('');
  const [customCategory, setCustomCategory] = useState<ActionCategory>('strength_workout');
  const [customBaseXp, setCustomBaseXp] = useState(45);
  const [icsExportedFile, setIcsExportedFile] = useState<string | null>(null);
  const [recoveryStepNotice, setRecoveryStepNotice] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [dayAdvanceNotice, setDayAdvanceNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [taskHubTab, setTaskHubTab] = useState<'quests' | 'habits' | 'blind_spots' | 'quick_facts'>('quests');
  const [stateReflectTab, setStateReflectTab] = useState<'mind_thought' | 'meditation' | 'evening'>('mind_thought');
  const [deferringTargetId, setDeferringTargetId] = useState<string | null>(null);
  const [deferReasonDraft, setDeferReasonDraft] = useState('');
  const [expandedMicroSpotId, setExpandedMicroSpotId] = useState<string | null>(null);
  const [pendingMicConfirm, setPendingMicConfirm] = useState(false);
  const [isListeningVoice, setIsListeningVoice] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const lastHabitClickRef = useRef<{ id: string; at: number } | null>(null);
  const speechRecRef = useRef<{ stop?: () => void } | null>(null);

  // Live snapshot of 4 Pillars & Main Step derived directly from PlayerState (IndexedDB + Drive)
  const [todayLocalKey, setTodayLocalKey] = useState<string>(() => getLocalDateKey());
  const [tomorrowLocalKey, setTomorrowLocalKey] = useState<string>(() => getTomorrowLocalDateKey());
  const todayPillarsMap = useMemo<Record<string, boolean>>(() => {
    const raw = state.dailyPillarsByDate?.[todayLocalKey] ?? {};
    const out: Record<string, boolean> = {};
    for (const p of DAILY_PILLARS) {
      out[p.id] = Boolean(raw[p.id]);
    }
    return out;
  }, [state.dailyPillarsByDate, todayLocalKey]);
  const customPillarTasks = useMemo<Record<string, string>>(
    () => state.customPillarTasks ?? {},
    [state.customPillarTasks]
  );
  const todayMainStep = useMemo<MainStepState>(() => {
    const entry = state.mainStepByDate?.[todayLocalKey];
    if (entry) {
      return {
        text: entry.text?.trim() ? entry.text.trim() : DEFAULT_MAIN_STEP_TEXT,
        completed: Boolean(entry.completed),
        ...(entry.artifactUrl ? { artifactUrl: entry.artifactUrl } : {}),
      };
    }
    return { text: DEFAULT_MAIN_STEP_TEXT, completed: false };
  }, [state.mainStepByDate, todayLocalKey]);
  const tomorrowMainStepSaved = useMemo<MainStepState>(() => {
    const entry = state.mainStepByDate?.[tomorrowLocalKey];
    if (entry) {
      return {
        text: entry.text?.trim() ? entry.text.trim() : DEFAULT_MAIN_STEP_TEXT,
        completed: Boolean(entry.completed),
        ...(entry.artifactUrl ? { artifactUrl: entry.artifactUrl } : {}),
      };
    }
    return { text: DEFAULT_MAIN_STEP_TEXT, completed: false };
  }, [state.mainStepByDate, tomorrowLocalKey]);
  const [hookCopied, setHookCopied] = useState(false);

  // Evening Review (18:30-23:00) inputs
  const [eveningMoved, setEveningMoved] = useState('');
  const [eveningTrigger, setEveningTrigger] = useState('');
  const [eveningTomorrowStep, setEveningTomorrowStep] = useState('');
  const [eveningClosedSummary, setEveningClosedSummary] = useState<{
    moved: string;
    trigger: string;
    tomorrowStep: string;
    tomorrowDateKey: string;
  } | null>(() => {
    const tKey = getLocalDateKey();
    const fromState = state.eveningReviewByDate?.[tKey];
    if (fromState && typeof fromState.moved === 'string' && typeof fromState.tomorrowStep === 'string') {
      return {
        moved: fromState.moved,
        trigger: fromState.trigger ?? '',
        tomorrowStep: fromState.tomorrowStep,
        tomorrowDateKey: fromState.tomorrowDateKey || getTomorrowLocalDateKey(),
      };
    }
    return null;
  });

  // DEC-8 Walking input (starts empty — no 1-click fake defaults)
  const [walkInputMinutes, setWalkInputMinutes] = useState('');
  const [walkProofText, setWalkProofText] = useState('');

  // Per-quest factual inputs & proof texts
  const [questDrafts, setQuestDrafts] = useState<Record<string, QuestFactDraft>>({});

  // Anti-relapse & Focus Shield state
  const [antiRelapseTab, setAntiRelapseTab] = useState<'recovery' | 'relapse'>('recovery');
  const [relapseCategory, setRelapseCategory] = useState<RelapseCategory>('distractions');
  const [relapseWhatHappened, setRelapseWhatHappened] = useState('');
  const [relapseWhatLost, setRelapseWhatLost] = useState('');
  const [relapseRecoveryQuest, setRelapseRecoveryQuest] = useState('');
  const [recoveryProofInput, setRecoveryProofInput] = useState('');
  const [cleanDayProofInput, setCleanDayProofInput] = useState('');

  // Interactive Meditation Timer state (5, 10, 20 min) + post-session proof claim
  const [medDurationMin, setMedDurationMin] = useState<5 | 10 | 20>(10);
  const [medSecondsLeft, setMedSecondsLeft] = useState<number>(10 * 60);
  const [medRunning, setMedRunning] = useState<boolean>(false);
  const [medPendingClaimMinutes, setMedPendingClaimMinutes] = useState<number | null>(null);
  const [medClaimProof, setMedClaimProof] = useState('');
  const [medJustCompleted, setMedJustCompleted] = useState<string | null>(null);
  const medContainerRef = useRef<HTMLDivElement | null>(null);

  const [manualMoodOverride, setManualMoodOverride] = useState<MoodState | null>(null);
  const [thoughtText, setThoughtText] = useState('');

  useEffect(() => {
    if (!medRunning) return;
    const interval = window.setInterval(() => {
      setMedSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [medRunning]);

  useEffect(() => {
    const syncLocalDateKeys = () => {
      const tKey = getLocalDateKey();
      const tmKey = getTomorrowLocalDateKey();
      setTodayLocalKey(tKey);
      setTomorrowLocalKey(tmKey);
    };

    syncLocalDateKeys();
    window.addEventListener('focus', syncLocalDateKeys);
    return () => {
      window.removeEventListener('focus', syncLocalDateKeys);
    };
  }, []);

  useEffect(() => {
    const tKey = getLocalDateKey();
    const stateReview = state.eveningReviewByDate?.[tKey];
    if (stateReview) {
      setEveningClosedSummary(stateReview);
    }
  }, [state.eveningReviewByDate]);

  useEffect(() => {
    if (!medRunning || medSecondsLeft > 0) return;
    setMedRunning(false);
    setMedSecondsLeft(medDurationMin * 60);
    setMedPendingClaimMinutes(medDurationMin);
    setMedJustCompleted(null);
  }, [medRunning, medSecondsLeft, medDurationMin]);

  const handleSelectMedDuration = (mins: 5 | 10 | 20) => {
    setMedRunning(false);
    setMedDurationMin(mins);
    setMedSecondsLeft(mins * 60);
    setMedJustCompleted(null);
  };

  const handleResetMedTimer = () => {
    setMedRunning(false);
    setMedSecondsLeft(medDurationMin * 60);
    setMedJustCompleted(null);
  };

  const medTotalSeconds = medDurationMin * 60;
  const medElapsedSeconds = medTotalSeconds - medSecondsLeft;
  const medProgress = medTotalSeconds > 0 ? Math.min(1, Math.max(0, medElapsedSeconds / medTotalSeconds)) : 0;
  const medRingRadius = 62;
  const medRingCircumference = 2 * Math.PI * medRingRadius;
  const medRingDashOffset = medRingCircumference * (1 - medProgress);
  const medDisplayMins = String(Math.floor(medSecondsLeft / 60)).padStart(2, '0');
  const medDisplaySecs = String(medSecondsLeft % 60).padStart(2, '0');
  const medAutoC = calculateFocusAutoC(medPendingClaimMinutes ?? medDurationMin);
  const medBaseXp = (medPendingClaimMinutes ?? medDurationMin) >= 20 ? 60 : (medPendingClaimMinutes ?? medDurationMin) >= 10 ? 40 : 25;
  const medScorePreview = calculateActionScore(state, medBaseXp, 'meditation_thoughts', medAutoC.c);
  const medProofCheck = validateProofText(medClaimProof, MIN_PROOF_LENGTH);
  const medBreathPhase =
    medPendingClaimMinutes !== null
      ? 'Ожидает вывод'
      : !medRunning
        ? 'Готов к сессии'
        : medElapsedSeconds % 12 < 4
          ? 'Спокойный вдох (4с)'
          : medElapsedSeconds % 12 < 6
            ? 'Лёгкая пауза (2с)'
            : 'Плавный выдох (6с)';

  const systemCascade = evaluateSystemCascade(state);
  const sleepInfo = getSleepMultiplier(state.owner.sleepHours);
  const moraleMult = systemCascade.effectiveMoraleMult;
  const streakMult = systemCascade.effectiveStreakMult;
  const relapseInfo = getRelapseMultiplier(state.relapseControl);

  const activeRelapse = state.relapseControl.history.find(
    (r) => r.id === state.relapseControl.activeRelapseId && !r.resolved
  );
  // Fixed UTC vs local date mismatch: use local date key consistently with App.tsx
  const todayIso = getLocalDateKey();
  const cleanDayAlreadyLoggedToday = state.relapseControl.lastCleanDayDate === todayIso;
  const autoMoodDetection = useMemo(
    () =>
      detectRecommendedMoodState(
        state,
        todayLocalKey,
        todayPillarsMap,
        todayMainStep.completed
      ),
    [state, todayLocalKey, todayPillarsMap, todayMainStep.completed]
  );
  const selectedMood: MoodState = manualMoodOverride ?? autoMoodDetection.mood;
  const psychGuidance = buildPsychologistGuidance(state, selectedMood);
  const youtubeProducer = buildYoutubeProducerIdeas(state);

  const activeCycleHabits = useMemo(
    () => (state.habits ?? []).filter((h) => h.status === 'active'),
    [state.habits]
  );

  const blindSpotsReport = useMemo(
    () => analyzeBlindSpotsAndMissed(state, todayLocalKey),
    [state, todayLocalKey]
  );

  const sortedQuests = useMemo(() => {
    return [...state.quests].sort((a, b) => {
      if (a.completedToday !== b.completedToday) {
        return a.completedToday ? 1 : -1;
      }
      const rankA = TASK_IMPORTANCE_META[resolveQuestImportance(a, state)].rank;
      const rankB = TASK_IMPORTANCE_META[resolveQuestImportance(b, state)].rank;
      return rankA - rankB;
    });
  }, [state]);

  const handleQuickHabitToggle = (habitId: string, e: React.MouseEvent<HTMLElement>) => {
    const now = Date.now();
    if (
      lastHabitClickRef.current &&
      lastHabitClickRef.current.id === habitId &&
      now - lastHabitClickRef.current.at < 1200
    ) {
      return;
    }
    lastHabitClickRef.current = { id: habitId, at: now };
    const r = e.currentTarget.getBoundingClientRect();
    onToggleHabitToday?.(habitId, { x: r.left + r.width / 2, y: r.top });
  };

  const startVoiceDictation = () => {
    setMicError(null);
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: ((ev: { results?: ArrayLike<ArrayLike<{ transcript?: string }>> }) => void) | null;
        onerror: ((ev: { error?: string }) => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: ((ev: { results?: ArrayLike<ArrayLike<{ transcript?: string }>> }) => void) | null;
        onerror: ((ev: { error?: string }) => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
    };

    const SpeechCtor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!SpeechCtor) {
      setMicError(formatMediaPermissionError('mic', { name: 'NotSupportedError' }));
      soundEngine.playError();
      return;
    }

    try {
      const rec = new SpeechCtor();
      rec.lang = 'ru-RU';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setThoughtText((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
        }
      };
      rec.onerror = (ev) => {
        setIsListeningVoice(false);
        setMicError(formatMediaPermissionError('mic', ev));
        soundEngine.playError();
      };
      rec.onend = () => {
        setIsListeningVoice(false);
        speechRecRef.current = null;
      };
      speechRecRef.current = rec;
      setIsListeningVoice(true);
      rec.start();
    } catch (err) {
      setIsListeningVoice(false);
      setMicError(formatMediaPermissionError('mic', err));
      soundEngine.playError();
    }
  };

  const handleToggleVoiceButton = () => {
    if (isListeningVoice) {
      speechRecRef.current?.stop?.();
      setIsListeningVoice(false);
      return;
    }
    if (state.mediaPermissions?.micConfirmed) {
      startVoiceDictation();
    } else {
      setPendingMicConfirm(true);
    }
  };

  const getDraft = (quest: Quest): QuestFactDraft =>
    questDrafts[quest.id] ?? getDefaultDraftForQuest(quest);

  const updateDraft = (quest: Quest, patch: Partial<QuestFactDraft>) => {
    setQuestDrafts((prev) => ({
      ...prev,
      [quest.id]: { ...getDraft(quest), ...patch },
    }));
  };

  const evaluateQuestAutoC = (quest: Quest): { autoC: AutoDifficultyResult; numericValue: number } => {
    const draft = getDraft(quest);
    if (quest.category === 'road_3km') {
      const mins = Math.max(0, Math.round(Number(draft.minutesInput) || 0));
      if (mins <= 0) {
        return { autoC: calculateWalkingAutoC(0), numericValue: 0 };
      }
      const totalToday = state.todayWalkingMinutes + mins;
      return { autoC: calculateWalkingAutoC(totalToday), numericValue: mins };
    }
    if (quest.category === 'strength_workout') {
      const reps = Math.max(0, Math.round(Number(draft.repsInput) || 0));
      return {
        autoC: calculateStrengthAutoC(reps, state.benchmarks, draft.exercise, draft.isRecord),
        numericValue: reps,
      };
    }
    const mins = Math.max(0, Math.round(Number(draft.minutesInput) || 0));
    return { autoC: calculateFocusAutoC(mins), numericValue: mins };
  };

  // Walking DEC-8 validation
  const walkingParsedMinutes = Math.max(0, Math.round(Number(walkInputMinutes) || 0));
  const walkingTotalToday = state.todayWalkingMinutes;
  const walkingPreviewTotal = walkingTotalToday + walkingParsedMinutes;
  const walkingAutoPreview =
    walkingParsedMinutes > 0 ? calculateWalkingAutoC(walkingPreviewTotal) : calculateWalkingAutoC(0);
  const walkingProofCheck = validateProofText(walkProofText, MIN_PROOF_LENGTH);
  const canLogWalking = walkingParsedMinutes > 0 && walkingProofCheck.valid;
  const walkingMissingHint =
    walkingParsedMinutes <= 0
      ? 'Введите минуты ходьбы (> 0)'
      : !walkingProofCheck.valid
        ? walkingProofCheck.reason
        : null;

  // Thought logger validation
  const thoughtCheck = validateProofText(thoughtText, MIN_PROOF_LENGTH);

  // Relapse form validation
  const relapseHappenedCheck = validateProofText(relapseWhatHappened, MIN_PROOF_LENGTH);
  const relapseLostCheck = validateProofText(relapseWhatLost, 6);
  const relapseQuestCheck = validateProofText(relapseRecoveryQuest, MIN_PROOF_LENGTH);
  const canSubmitRelapse =
    relapseHappenedCheck.valid && relapseLostCheck.valid && relapseQuestCheck.valid;

  const relapseMissingHint = !relapseHappenedCheck.valid
    ? `Поле «Что произошло»: ${relapseHappenedCheck.reason}`
    : !relapseLostCheck.valid
      ? 'Укажите, что потеряно (время, деньги или энергия — мин. 6 симв.)'
      : !relapseQuestCheck.valid
        ? `Поле «Квест возврата»: ${relapseQuestCheck.reason}`
        : null;

  // Recovery / Clean Day validation (3-step Recovery Quest requires T2+ concrete fact)
  const recoveryProofEval = evaluateProofEvidence({
    proofText: recoveryProofInput,
    minRequiredTier: 'log_timer',
    minLength: MIN_PROOF_LENGTH,
  });
  const recoveryProofCheck = {
    valid: recoveryProofEval.meetsRequirement,
    trimmed: recoveryProofInput.trim(),
    reason: recoveryProofEval.rejectionReason,
  };
  const cleanDayProofCheck = validateProofText(cleanDayProofInput, MIN_PROOF_LENGTH);

  const handleCreateCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customTitle.trim();
    if (!trimmed) return;
    onAddCustomQuest(trimmed, customCategory, customBaseXp);
    setCustomTitle('');
    setShowCustomForm(false);
  };

  const handleLogThought = (e: React.FormEvent) => {
    e.preventDefault();
    if (!thoughtCheck.valid) return;
    const x = window.innerWidth / 2;
    const y = window.innerHeight * 0.4;
    onAddThought(selectedMood, thoughtCheck.trimmed, { x, y });
    setThoughtText('');
  };

  const handleSubmitRelapse = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmitRelapse) return;
    onLogRelapse({
      category: relapseCategory,
      whatHappened: relapseHappenedCheck.trimmed,
      whatLost: relapseLostCheck.trimmed,
      recoveryQuest: relapseQuestCheck.trimmed,
    });
    setRelapseWhatHappened('');
    setRelapseWhatLost('');
    setRelapseRecoveryQuest('');
    setAntiRelapseTab('recovery');
  };

  const handleClaimMeditation = (e: React.FormEvent) => {
    e.preventDefault();
    if (medPendingClaimMinutes === null || !medProofCheck.valid) return;
    const rect = medContainerRef.current?.getBoundingClientRect();
    const coords = rect
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : { x: window.innerWidth / 2, y: window.innerHeight * 0.4 };
    onCompleteMeditation(medPendingClaimMinutes, medProofCheck.trimmed, coords);
    setMedJustCompleted(`Медитация ${medPendingClaimMinutes} мин подтверждена фактом и занесена в Хронику.`);
    setMedPendingClaimMinutes(null);
    setMedClaimProof('');
  };

  const adaptivePillarsToday = resolveAllAdaptivePillars(state, DAILY_PILLARS, todayLocalKey, {
    customTasks: customPillarTasks,
  });
  const adaptiveMainToday = resolveAdaptiveMainStep(state, todayLocalKey, 0);
  const resolvedTodayMainText =
    todayMainStep.text && todayMainStep.text !== DEFAULT_MAIN_STEP_TEXT
      ? todayMainStep.text
      : adaptiveMainToday.text;

  const handleSyncPillarsCalendar = () => {
    soundEngine.playClick();
    const resolvedTasks: Partial<Record<(typeof DAILY_PILLARS)[number]['id'], string>> = {};
    const resolvedReasons: Partial<Record<(typeof DAILY_PILLARS)[number]['id'], string>> = {};
    for (const p of DAILY_PILLARS) {
      resolvedTasks[p.id] = adaptivePillarsToday[p.id]?.text ?? getPillarMicroAction(p, customPillarTasks);
      resolvedReasons[p.id] = adaptivePillarsToday[p.id]?.reason;
    }
    const filename = downloadPillarsIcs({
      completedMap: todayPillarsMap,
      customTasks: customPillarTasks,
      resolvedTasks,
      resolvedReasons,
      artifactUrls: state.pillarArtifactsByDate?.[todayLocalKey],
      mainStep: { ...todayMainStep, text: resolvedTodayMainText },
    });
    setIcsExportedFile(filename);
    window.setTimeout(() => {
      setIcsExportedFile((prev) => (prev === filename ? null : prev));
    }, 6000);
  };

  // Auto-assembled 30-sec YouTube / Shorts Frame Hook
  const closedPillarsList = DAILY_PILLARS.filter((p) => Boolean(todayPillarsMap[p.id]));
  const openPillarsList = DAILY_PILLARS.filter((p) => !todayPillarsMap[p.id]);
  const closedPillarsSummary =
    closedPillarsList.length > 0
      ? closedPillarsList
          .map(
            (p) =>
              `${p.title} (${adaptivePillarsToday[p.id]?.text ?? getPillarMicroAction(p, customPillarTasks)})`
          )
          .join('; ')
      : 'пока 0 столпов отмечено — собираю первый шаг';

  const frame1Fact = [
    `Сегодня (${todayLocalKey}): закрыто ${closedPillarsList.length}/${DAILY_PILLARS.length} столпов (${closedPillarsSummary}).`,
    `Главный шаг дня: ${todayMainStep.completed ? 'ВЫПОЛНЕН' : 'в работе'} — «${resolvedTodayMainText}».`,
    `Чистых дней подряд: ${state.relapseControl.cleanDaysStreak}, ходьба: ${state.todayWalkingMinutes} мин.`,
    eveningMoved.trim()
      ? `Сдвиг: ${eveningMoved.trim()}.`
      : eveningClosedSummary?.moved
        ? `Сдвиг: ${eveningClosedSummary.moved}.`
        : null,
  ]
    .filter(Boolean)
    .join(' ');

  const frictionParts: string[] = [];
  if (eveningTrigger.trim()) {
    frictionParts.push(eveningTrigger.trim());
  } else if (eveningClosedSummary?.trigger) {
    frictionParts.push(eveningClosedSummary.trigger);
  }
  if (state.owner.blackoutMode) {
    frictionParts.push('активен режим блэкаута (свет/сеть нестабильны, работаю по Плану Б)');
  }
  if (sleepInfo.isDebuff) {
    frictionParts.push(`недосып (${state.owner.sleepHours.toFixed(1)} ч, множитель ${sleepInfo.multiplier}×)`);
  }
  if (relapseInfo.isDebuff && activeRelapse) {
    frictionParts.push(`активен откат (${activeRelapse.categoryLabel}), держу фокус на квесте возврата`);
  }
  if (openPillarsList.length > 0) {
    frictionParts.push(
      `осталось дожать столпы: ${openPillarsList.map((p) => p.title).join(', ')}`
    );
  }
  const frame2Honest =
    frictionParts.length > 0
      ? `Без прикрас: ${frictionParts.join('; ')}.`
      : 'Без прикрас: день прошёл ровно, главное — не расслабиться вечером и лечь до 23:00.';

  const nextStepForFrame =
    eveningTomorrowStep.trim() ||
    eveningClosedSummary?.tomorrowStep ||
    tomorrowMainStepSaved.text;
  const frame3Next = `На завтра (${tomorrowLocalKey}) главный шаг: «${nextStepForFrame}».`;

  const fullFrameHookText = [
    `Кадр 1 (Факт): ${frame1Fact}`,
    `Кадр 2 (Честно): ${frame2Honest}`,
    `Кадр 3 (Следующий шаг): ${frame3Next}`,
  ].join('\n\n');

  const handleCopyFrameHook = async () => {
    soundEngine.playClick();
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(fullFrameHookText);
      } else {
        throw new Error('Clipboard unavailable');
      }
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = fullFrameHookText;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setHookCopied(true);
    window.setTimeout(() => setHookCopied(false), 2000);
  };

  const canCloseEveningReview =
    eveningMoved.trim().length >= 3 && eveningTomorrowStep.trim().length >= 3;

  const handleSubmitEveningReview = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canCloseEveningReview) return;

    const moved = eveningMoved.trim();
    const trigger = eveningTrigger.trim();
    const tomorrowStep = eveningTomorrowStep.trim();
    const tKey = getLocalDateKey();
    const tmKey = getTomorrowLocalDateKey();

    const submitBtn = e.currentTarget.querySelector<HTMLButtonElement>('button[type="submit"]');
    const rect = submitBtn?.getBoundingClientRect();
    const coords = rect
      ? { x: rect.left + rect.width / 2, y: rect.top }
      : { x: window.innerWidth / 2, y: window.innerHeight * 0.5 };

    onCloseDayEveningReview?.({
      movedForward: moved,
      triggerFatigue: trigger,
      tomorrowMainStep: tomorrowStep,
      coords,
    });

    const summary = {
      moved,
      trigger,
      tomorrowStep,
      tomorrowDateKey: tmKey,
    };
    setEveningClosedSummary(summary);
    setEveningMoved('');
    setEveningTrigger('');
    setEveningTomorrowStep('');
  };

  return (
    <div className="space-y-5">
      {/* Stitch html 6.html Top Cascade + Block 1: 4 Столпа дня + Главный шаг дня */}
      <DayPillarsSection
        state={state}
        onToggleBlackoutMode={onToggleBlackoutMode}
        onToggleMorale={onToggleMorale}
        onLogPillarToggle={onLogPillarToggle}
        onToggleMainStep={onToggleMainStep}
        onCompleteBlackoutAction={onCompleteBlackoutAction}
        onUpdateCustomPillarTasks={onUpdateCustomPillarTasks}
        onSaveMainStepText={onSaveMainStepText}
        onCyclePillarVariant={onCyclePillarVariant}
        onTogglePillarMicroMode={onTogglePillarMicroMode}
        onSavePillarArtifact={onSavePillarArtifact}
      />

      {/* Transparent Formula + Honest Point A Context Card */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <img
              src={`${import.meta.env.BASE_URL}logo-zhif-coin.png`}
              alt="Усатый ЖИФ"
              className="w-8 h-8 rounded-full border border-[#C88A3B] object-cover bg-[#0B2017] shrink-0"
            />
            <div className="min-w-0">
              <h2 className="font-display text-2xl font-bold text-[#E6B566]">День и Сезон</h2>
              <p className="text-xs text-[#CFE2D7]/75">
                Proof-of-Action (прогресс только по факту и выводу) · Старт {state.owner.startDate}
              </p>
              <p className="text-[10px] font-mono text-emerald-300/80 mt-0.5">
                Дата: {todayLocalKey} · Автосохранено
                {(() => {
                  const stampIso = state.dailyRecordedAtByDate?.[todayLocalKey] ?? state.lastSavedAt;
                  if (!stampIso) return '';
                  const d = new Date(stampIso);
                  if (Number.isNaN(d.getTime())) return '';
                  return ` (${d.toLocaleString('ru-RU', {
                    day: '2-digit',
                    month: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                  })})`;
                })()}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSyncPillarsCalendar}
              className={`rounded-lg px-3 min-h-[40px] text-xs flex items-center gap-1.5 transition-all ${
                icsExportedFile
                  ? 'bg-emerald-500/20 border border-emerald-400 text-emerald-200 font-semibold'
                  : 'btn-3d-gold'
              }`}
              title="Экспортировать 4 Столпа (07:30, 10:00, 12:00, 15:00) в файл .ics для импорта в Google Календарь"
            >
              {icsExportedFile ? (
                <>
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>Экспорт .ics готов</span>
                </>
              ) : (
                <>
                  <CalendarPlus className="w-3.5 h-3.5 shrink-0" />
                  <span>Календарь .ics</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                const res = onAdvanceDay();
                setDayAdvanceNotice({ ok: res.ok, text: res.message });
              }}
              className={`btn-3d-navy rounded-lg px-3 min-h-[40px] text-xs flex items-center gap-1.5 ${
                todayLocalKey > state.lastActiveDate
                  ? 'text-[#E6B566] border-[#C88A3B]/60'
                  : 'text-[#CFE2D7]'
              }`}
              title="Календарный переход на новый день (открывается после 00:00, без обхода анти-фарма)"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#C88A3B]" />
              <span>
                {todayLocalKey > state.lastActiveDate
                  ? 'Открыть новый день'
                  : `День ${todayLocalKey}`}
              </span>
            </button>
          </div>
        </div>

        {dayAdvanceNotice && (
          <div
            className={`rounded-lg px-3 py-2 text-[11px] leading-relaxed border ${
              dayAdvanceNotice.ok
                ? 'bg-emerald-950/45 border-emerald-500/45 text-emerald-200'
                : 'bg-amber-950/45 border-amber-500/45 text-amber-200'
            }`}
          >
            {dayAdvanceNotice.text}
          </div>
        )}

        {icsExportedFile && (
          <div className="rounded-lg bg-emerald-950/45 border border-emerald-500/45 px-3 py-2 text-[11px] text-emerald-200 leading-relaxed">
            Файл <span className="font-mono text-emerald-100">{icsExportedFile}</span> скачан (актуальные 4 Столпа на сегодня с напоминанием за 5 мин, без зацикливания одного текста на месяцы вперёд). Импорт: Google Календарь → Настройки → Импорт и экспорт.
          </div>
        )}

        {/* Honest Personal Reality Context & 7-Factor Formula Strip */}
        <div className="rounded-lg bg-[#0B2017]/75 border border-[#5C4018] px-3.5 py-2.5 text-xs text-[#CFE2D7] leading-relaxed space-y-1">
          <div className="text-[#E6B566] font-semibold">Контекст Точки А и приоритеты дня</div>
          <p>{state.personalProfile.pointASummary}</p>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#CFE2D7]/75 pt-0.5">
            {state.personalProfile.priorities.slice(0, 3).map((pr, idx) => (
              <span key={idx}>
                {idx + 1}. {pr}
              </span>
            ))}
          </div>
        </div>

        {/* Read-only Transparent 7-Factor Score Formula Strip */}
        <div className="rounded-lg bg-[#0B2017]/85 border border-[#C88A3B]/30 p-3.5 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#E6B566]">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Причинно-следственная математика (7 факторов, без пустых кликов)</span>
          </div>

          <div className="rounded-md bg-[#143528]/85 border border-[#5C4018] px-3 py-2.5 font-mono text-xs text-[#F4EFE6] tabular-nums leading-relaxed space-y-1">
            <div>
              Последний факт:{' '}
              <strong className="text-white">{state.lastAutoDifficulty.factSummary}</strong> → Авто-C:{' '}
              <strong className="text-[#E6B566]">
                {state.lastAutoDifficulty.c.toFixed(1)}× ({state.lastAutoDifficulty.tierLabel})
              </strong>
            </div>
            <div className="text-[11px] text-[#CFE2D7]">
              Сон:{' '}
              <strong className={sleepInfo.isDebuff ? 'text-rose-400' : 'text-emerald-400'}>
                {sleepInfo.multiplier.toFixed(2)}×
              </strong>{' '}
              · Мораль: <strong className="text-[#E6B566]">{moraleMult.toFixed(2)}×</strong> · Серия:{' '}
              <strong className="text-emerald-300">{streakMult.toFixed(2)}×</strong> · Срыв:{' '}
              <strong className={relapseInfo.isDebuff ? 'text-rose-400' : 'text-emerald-300'}>
                {relapseInfo.multiplier.toFixed(2)}×
              </strong>{' '}
              · Контур:{' '}
              <strong className="text-[#E6B566]">
                {systemCascade.contourLabel} (HP {systemCascade.effectiveHp} · Mana {systemCascade.effectiveMana} · Дух {systemCascade.effectiveSpirit})
              </strong>
            </div>
            {state.lastAutoDifficulty.formulaText && (
              <div className="text-[11px] text-[#CFE2D7]/75 pt-0.5 border-t border-[#5C4018]">
                {state.lastAutoDifficulty.formulaText}
              </div>
            )}
            {(systemCascade.activePenalties.length > 0 || systemCascade.activeBonuses.length > 0) && (
              <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[#5C4018] text-[10px]">
                {systemCascade.activePenalties.map((pen) => (
                  <span
                    key={pen}
                    className="px-1.5 py-0.5 rounded bg-rose-950/50 border border-rose-500/40 text-rose-200 font-sans"
                  >
                    {pen}
                  </span>
                ))}
                {systemCascade.activeBonuses.map((bon) => (
                  <span
                    key={bon}
                    className="px-1.5 py-0.5 rounded bg-emerald-950/45 border border-emerald-500/40 text-emerald-200 font-sans"
                  >
                    {bon}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Rules legend */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[11px] text-[#CFE2D7]/75 leading-relaxed pt-0.5">
            <div>
              <span className="text-[#F4EFE6]/90 font-semibold">Ходьба (DEC-8 сумма/день):</span>{' '}
              &lt;20м = 0.8× · 20–49м = 1.0× · 50–89м = 1.5× · 90+м = 2.0×
            </div>
            <div>
              <span className="text-[#F4EFE6]/90 font-semibold">Фокус / Учёба / English:</span>{' '}
              &lt;20м = 0.8× · 20–44м = 1.0× · 45–89м = 1.5× · 90+м = 2.0×
            </div>
            <div>
              <span className="text-[#F4EFE6]/90 font-semibold">Силовые (от личной базы):</span>{' '}
              &lt;70% = 0.8× · 70–105% = 1.0× · 106–135% = 1.5× · &gt;135% / рекорд = 2.0×
            </div>
          </div>
        </div>
      </div>

      {/* Unified Task & Attention Command Hub (replaces scattered Habits / Missed / Blind Spots / DEC-8 / Quick Facts / Quests) */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-xl font-bold text-[#E6B566]">
              Центр задач и внимания дня
            </h3>
            <p className="text-xs text-[#CFE2D7]/75">
              Квесты, ходьба DEC-8, привычки 21д, хвосты/слепые зоны и быстрые факты сгруппированы без потерь
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Разделы задач дня">
            {(
              [
                {
                  id: 'quests',
                  label: `Квесты (${state.quests.length})`,
                },
                {
                  id: 'habits',
                  label: `Привычки (${activeCycleHabits.filter((h) => computeHabitCycleMetrics(h, todayLocalKey).completedToday).length}/${activeCycleHabits.length})`,
                },
                {
                  id: 'blind_spots',
                  label: `Хвосты и зоны (${blindSpotsReport.missedItems.length + blindSpotsReport.blindSpots.length})`,
                },
                {
                  id: 'quick_facts',
                  label: 'Быстрые факты',
                },
              ] as const
            ).map((tab) => {
              const isSelected = taskHubTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => {
                    soundEngine.playClick();
                    setTaskHubTab(tab.id);
                  }}
                  className={`relative min-h-[34px] px-2.5 rounded-lg text-xs font-semibold border transition-colors ${
                    isSelected
                      ? 'border-[#E6B566] text-[#081711] font-bold'
                      : 'bg-[#143528] border-[#5C4018] text-[#CFE2D7] hover:border-[#C88A3B]'
                  }`}
                >
                  {isSelected && (
                    <motion.span
                      layoutId="day-taskhub-pill"
                      className="absolute inset-0 rounded-[7px] bg-[#C88A3B]"
                      transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Sub-view: Habits 21d */}
        {taskHubTab === 'habits' && (
          <div className="rounded-lg bg-[#0B2017]/85 border border-[#C88A3B]/30 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[#E6B566] flex items-center gap-1.5">
                <Flame className="w-4 h-4 text-[#C88A3B] shrink-0" />
                <span>Привычки цикла (21д · текущая неделя 7 ячеек)</span>
              </div>
              {onSelectTab && (
                <button
                  type="button"
                  onClick={() => onSelectTab('habits_streaks')}
                  className="text-[11px] text-[#E6B566] hover:text-[#F4EFE6] flex items-center gap-1 font-medium"
                >
                  <span>Все привычки и связки</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>

            {activeCycleHabits.length === 0 ? (
              <div className="text-xs text-[#CFE2D7]/75">
                Активных привычек пока нет — добавьте их во вкладке «Привычки и стрики».
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {activeCycleHabits.slice(0, 6).map((habit) => {
                  const m = computeHabitCycleMetrics(habit, todayLocalKey);
                  const weekCells = m.weeks[m.currentWeekNumber - 1];
                  return (
                    <div
                      key={habit.id}
                      className={`rounded-lg border px-2.5 py-2 space-y-1.5 transition-all ${
                        m.completedToday
                          ? 'bg-emerald-950/25 border-emerald-500/45'
                          : m.slipped
                            ? 'bg-amber-950/20 border-amber-500/45'
                            : 'bg-[#0E291E]/90 border-[#5C4018]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#F4EFE6] leading-snug truncate">
                            {habit.title}
                          </div>
                          <div className="text-[10px] font-mono text-[#CFE2D7]/75 tabular-nums">
                            Нед.{m.currentWeekNumber}: {m.currentWeekFilled}/7 · {m.totalCycleDays}/21 · Стрик {m.currentStreak}д
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={m.cycleCompleted}
                          onClick={(e) => handleQuickHabitToggle(habit.id, e)}
                          className={`min-h-[28px] px-2 rounded text-[10px] font-bold flex items-center gap-1 shrink-0 transition-all active:scale-95 ${
                            m.completedToday
                              ? 'bg-emerald-500/25 border border-emerald-400/65 text-emerald-200'
                              : 'btn-3d-gold'
                          }`}
                        >
                          <Check className="w-3 h-3" />
                          <span>{m.completedToday ? 'Готово' : 'Отметить'}</span>
                        </button>
                      </div>
                      <div className="grid grid-cols-7 gap-1">
                        {weekCells.map((cell) => (
                          <div
                            key={cell.dayNumber}
                            className={`h-4 rounded-sm flex items-center justify-center font-mono text-[9px] font-bold border ${
                              cell.filled
                                ? 'bg-emerald-500/80 border-emerald-300 text-[#0B2017]'
                                : cell.isNextSlot
                                  ? 'bg-[#C88A3B]/15 border-[#E6B566]/75 text-[#E6B566]'
                                  : 'bg-[#081711] border-[#5C4018] text-[#CFE2D7]/60'
                            }`}
                          >
                            {cell.filled ? '✓' : cell.dayInWeek}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Sub-view: Missed & Blind Spots (grouped) */}
        {taskHubTab === 'blind_spots' && (
          <div className="space-y-3">
            {blindSpotsReport.missedItems.length > 0 && (
              <div className="rounded-lg bg-amber-950/25 border border-amber-500/40 p-3 space-y-2">
                <div className="text-xs font-semibold text-amber-200 flex items-center gap-1.5">
                  <BellRing className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>Напоминание: не закрыто сегодня / со вчера ({blindSpotsReport.missedItems.length})</span>
                </div>
                <div className="space-y-1.5">
                  {blindSpotsReport.missedItems.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-md bg-[#0B2017]/80 border border-[#5C4018] px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-1.5 py-[1px] rounded border text-[9.5px] font-semibold ${
                              item.urgency === 'must_today'
                                ? 'bg-rose-950/70 border-rose-500/50 text-rose-200'
                                : 'bg-amber-950/70 border-amber-500/50 text-amber-200'
                            }`}
                          >
                            {item.urgency === 'must_today' ? 'Обязательно сегодня' : 'Со вчера'}
                          </span>
                          <span className="font-semibold text-[#F4EFE6]">{item.title}</span>
                        </div>
                        <div className="text-[11px] text-[#CFE2D7]/75 leading-snug mt-0.5">{item.detail}</div>
                      </div>
                      {item.actionTab && onSelectTab && (
                        <button
                          type="button"
                          onClick={() => onSelectTab(item.actionTab!)}
                          className="btn-3d-navy min-h-[28px] px-2.5 rounded text-[10px] text-[#E6B566] flex items-center gap-1 whitespace-nowrap shrink-0"
                        >
                          <span>{item.actionTabLabel ?? 'Открыть'}</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-lg bg-[#0B2017]/85 border border-[#C88A3B]/45 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[#E6B566] flex items-center gap-1.5">
                  <Eye className="w-4 h-4 shrink-0" />
                  <span>Слепые зоны, перекосы веток и торможение (по фактам за 7д)</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                  {blindSpotsReport.branchBalance.map((b) => (
                    <span
                      key={b.branch}
                      className={`px-1.5 py-0.5 rounded border ${
                        b.status === 'moving'
                          ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                          : 'bg-amber-950/45 border-amber-500/45 text-amber-200'
                      }`}
                    >
                      {b.label}: {b.recentEvents7d}
                    </span>
                  ))}
                </div>
              </div>

              {blindSpotsReport.blindSpots.length === 0 ? (
                <div className="text-xs text-emerald-200/90 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>Критичных слепых зон не найдено: ветки двигаются ровно, сон и срывы под контролем.</span>
                </div>
              ) : (
                <div className="space-y-2">
                  {blindSpotsReport.blindSpots.map((spot) => {
                    const isDeferring = deferringTargetId === spot.targetId;
                    const isMicroOpen = expandedMicroSpotId === spot.id;
                    return (
                      <div
                        key={spot.id}
                        className={`rounded-lg border p-2.5 space-y-2 text-xs ${
                          spot.deferredReason
                            ? 'bg-[#143528]/70 border-[#5C4018] opacity-85'
                            : spot.severity === 'high'
                              ? 'bg-rose-950/25 border-rose-500/45'
                              : 'bg-[#0E291E]/90 border-amber-500/35'
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="font-semibold text-[#F4EFE6]">{spot.title}</div>
                            <div className="text-[11px] text-[#CFE2D7]/75 leading-snug">{spot.detail}</div>
                            {spot.deferredReason && (
                              <div className="text-[11px] text-[#E6B566] flex items-center gap-1 pt-0.5">
                                <Clock className="w-3 h-3 shrink-0" />
                                <span>Честно перенесено сегодня: «{spot.deferredReason}»</span>
                              </div>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedMicroSpotId((prev) => (prev === spot.id ? null : spot.id))
                              }
                              className="min-h-[28px] px-2 rounded border border-[#C88A3B]/60 bg-[#143528] text-[10px] text-[#E6B566] hover:border-[#E6B566]"
                            >
                              {isMicroOpen ? 'Скрыть шаг' : 'Микро-шаг'}
                            </button>
                            {spot.actionTab && onSelectTab && (
                              <button
                                type="button"
                                onClick={() => onSelectTab(spot.actionTab!)}
                                className="btn-3d-gold min-h-[28px] px-2 rounded text-[10px]"
                              >
                                {spot.actionTabLabel ?? 'Закрыть'}
                              </button>
                            )}
                            {!spot.deferredReason && onDeferBlindSpotItem && (
                              <button
                                type="button"
                                onClick={() => {
                                  setDeferringTargetId((prev) =>
                                    prev === spot.targetId ? null : spot.targetId
                                  );
                                  setDeferReasonDraft('');
                                }}
                                className="min-h-[28px] px-2 rounded border border-[#5C4018] bg-[#0B2017] text-[10px] text-[#CFE2D7] hover:text-amber-200"
                              >
                                Перенести честно
                              </button>
                            )}
                          </div>
                        </div>

                        {isMicroOpen && (
                          <div className="rounded bg-[#143528] border border-[#C88A3B]/50 px-2.5 py-1.5 text-[11px] text-[#F4EFE6]">
                            <span className="font-semibold text-[#E6B566]">Посильный микро-шаг: </span>
                            {spot.microStepSuggestion}
                          </div>
                        )}

                        {isDeferring && (
                          <div className="flex flex-col sm:flex-row gap-1.5 pt-1 border-t border-[#5C4018]">
                            <input
                              type="text"
                              value={deferReasonDraft}
                              onChange={(e) => setDeferReasonDraft(e.target.value)}
                              placeholder="Честная причина переноса (напр.: блэкаут / срочный клиент / недосып)"
                              className="flex-1 min-h-[32px] rounded bg-[#081711] border border-amber-500/50 px-2.5 text-[11px] text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-amber-300"
                            />
                            <button
                              type="button"
                              disabled={deferReasonDraft.trim().length < 4}
                              onClick={() => {
                                if (deferReasonDraft.trim().length < 4) return;
                                onDeferBlindSpotItem?.({
                                  targetId: spot.targetId,
                                  title: spot.title,
                                  reason: deferReasonDraft.trim(),
                                });
                                setDeferringTargetId(null);
                                setDeferReasonDraft('');
                              }}
                              className="btn-3d-gold min-h-[32px] px-3 rounded text-[11px] font-bold disabled:opacity-45"
                            >
                              Зафиксировать перенос
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Sub-view: Quick Facts */}
        {taskHubTab === 'quick_facts' && (
          <QuickActionsPanel state={state} onLogQuickAction={onLogQuickAction} />
        )}

        {/* Sub-view: Quests + DEC-8 Walking */}
        {taskHubTab === 'quests' && (
          <div className="space-y-4">
            {/* DEC-8 Daily Walking Accumulator Bar (Proof-of-Action required) */}
            <div className="rounded-lg bg-[#0B2017]/75 border border-emerald-500/25 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                  <Footprints className="w-4 h-4 shrink-0" />
                  <span>Сумматор ходьбы за день (DEC-8)</span>
                </div>
                <div className="text-xs font-mono text-[#CFE2D7] tabular-nums">
                  Сегодня: <strong className="text-white">{walkingTotalToday} мин</strong>
                  {walkingParsedMinutes > 0 && (
                    <>
                      {' '}→ <strong className="text-emerald-300">{walkingPreviewTotal} мин</strong> (Авто-C{' '}
                      <strong className="text-[#E6B566]">{walkingAutoPreview.c.toFixed(1)}×</strong>)
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <div className="flex items-center gap-1.5 shrink-0">
                  <input
                    type="number"
                    min={1}
                    max={300}
                    value={walkInputMinutes}
                    onChange={(e) => setWalkInputMinutes(e.target.value)}
                    placeholder="мин"
                    className="w-20 min-h-[40px] rounded-lg bg-[#143528] border border-[#5C4018] px-2.5 text-sm font-mono text-[#F4EFE6] text-center placeholder:text-[#CFE2D7]/55"
                    aria-label="Фактические минуты ходьбы"
                  />
                  <span className="text-xs text-[#CFE2D7]/75">мин</span>
                </div>
                <input
                  type="text"
                  value={walkProofText}
                  onChange={(e) => setWalkProofText(e.target.value)}
                  placeholder="Факт: маршрут, куда дошёл, самочувствие (мин. 12 симв.)"
                  className="flex-1 min-h-[40px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-emerald-400"
                  aria-label="Подтверждение факта ходьбы"
                />
                <button
                  type="button"
                  disabled={!canLogWalking}
                  onClick={(e) => {
                    if (!canLogWalking) return;
                    const r = e.currentTarget.getBoundingClientRect();
                    onLogWalkingSession(walkingParsedMinutes, walkingProofCheck.trimmed, {
                      x: r.left + r.width / 2,
                      y: r.top,
                    });
                    setWalkInputMinutes('');
                    setWalkProofText('');
                  }}
                  className="btn-3d-emerald min-h-[40px] px-3.5 rounded-lg text-xs whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  + Зачесть ходьбу
                </button>
              </div>
              {walkingMissingHint && (
                <div className="text-[11px] text-amber-300/90">
                  Для зачёта: {walkingMissingHint}
                </div>
              )}
            </div>

            <div className="text-[11px] text-[#CFE2D7]/75">
              Активные квесты ниже: зачёт открывается после ввода ненулевого факта и вывода (≥ {MIN_PROOF_LENGTH} симв.).
            </div>
          </div>
        )}
      </div>

      {/* Anti-Relapse & Focus Shield Module */}
      <div
        className={`deco-panel rounded-xl p-4 sm:p-5 space-y-4 ${
          relapseInfo.isDebuff ? 'border-rose-500/60' : ''
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
              {relapseInfo.isDebuff ? (
                <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0" />
              ) : (
                <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
              )}
              Анти-срыв и контроль фокуса
            </h3>
            <p className="text-xs text-[#CFE2D7]/75">
              Честный учёт откатов без стирания накопленного XP и истории · Возврат в строй через факт
            </p>
          </div>

          <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#0B2017] border border-[#5C4018] shrink-0">
            <button
              type="button"
              onClick={() => setAntiRelapseTab('recovery')}
              className={`min-h-[38px] px-3 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                antiRelapseTab === 'recovery'
                  ? 'bg-[#C88A3B] text-[#0B2017]'
                  : 'text-[#CFE2D7] hover:text-[#E6B566]'
              }`}
            >
              {relapseInfo.isDebuff ? 'Квест возврата' : 'Чистый день'}
            </button>
            <button
              type="button"
              onClick={() => setAntiRelapseTab('relapse')}
              className={`min-h-[38px] px-3 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                antiRelapseTab === 'relapse'
                  ? 'bg-rose-600 text-white'
                  : 'text-rose-200 hover:text-rose-100'
              }`}
            >
              Зафиксировать срыв
            </button>
          </div>
        </div>

        {/* Status Summary Bar */}
        <div
          className={`rounded-lg border p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
            relapseInfo.isDebuff
              ? 'bg-rose-950/45 border-rose-500/50 text-rose-100'
              : 'bg-emerald-950/35 border-emerald-500/35 text-emerald-100'
          }`}
        >
          <div className="space-y-0.5">
            <div className="font-semibold flex items-center gap-1.5">
              {relapseInfo.isDebuff ? (
                <>
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>Активен дебафф срыва: множитель наград {relapseInfo.multiplier.toFixed(2)}×</span>
                </>
              ) : relapseInfo.isStabilizing ? (
                <>
                  <ShieldCheck className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>{relapseInfo.label}</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>Чистый контур активен: множитель срыва 1.00×</span>
                </>
              )}
            </div>
            <div className="text-[11px] opacity-90">
              {relapseInfo.isDebuff && activeRelapse
                ? `Категория: ${activeRelapse.categoryLabel} · Потери: ${activeRelapse.whatLost}`
                : 'Прошлый опыт никогда не обнуляется. Закрепляйте чистые дни, чтобы вытеснять отвлечения.'}
            </div>
          </div>
          <div className="font-mono text-xs tabular-nums whitespace-nowrap shrink-0">
            Чистых дней: <strong>{state.relapseControl.cleanDaysStreak}</strong> · Срывов:{' '}
            <strong>{state.relapseControl.totalRelapsesCount}</strong>
          </div>
        </div>

        {antiRelapseTab === 'relapse' ? (
          <form onSubmit={handleSubmitRelapse} className="rounded-lg bg-[#0B2017]/85 border border-rose-500/35 p-3.5 space-y-3">
            <div className="text-xs font-semibold text-rose-200">
              Честная фиксация срыва / отвлечения (XP и история сохраняются, включается штраф 0.75× до возврата)
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-[11px] text-[#CFE2D7]/75">Категория срыва</label>
                <select
                  value={relapseCategory}
                  onChange={(e) => setRelapseCategory(e.target.value as RelapseCategory)}
                  className="w-full min-h-[42px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6] focus:outline-none focus:border-rose-400"
                >
                  {(Object.keys(RELAPSE_CATEGORY_META) as RelapseCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {RELAPSE_CATEGORY_META[cat].label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-[#CFE2D7]/75">{RELAPSE_CATEGORY_META[relapseCategory].hint}</p>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-[#CFE2D7]/75">Что потеряно (время, деньги, энергия)</label>
                <input
                  type="text"
                  value={relapseWhatLost}
                  onChange={(e) => setRelapseWhatLost(e.target.value)}
                  placeholder="Напр.: 2 часа вечера, 300 грн, недосып"
                  className="w-full min-h-[42px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-rose-400"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-[#CFE2D7]/75">Что конкретно произошло и какой был триггер (мин. 12 симв.)</label>
              <textarea
                rows={2}
                value={relapseWhatHappened}
                onChange={(e) => setRelapseWhatHappened(e.target.value)}
                placeholder="Честно зафиксируй ситуацию без самооправданий..."
                className="w-full rounded-lg bg-[#143528] border border-[#5C4018] p-2.5 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-rose-400 resize-none"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-[#E6B566] font-semibold">
                Обязательный Квест возврата (конкретный шаг выхода из отката, мин. 12 симв.)
              </label>
              <input
                type="text"
                value={relapseRecoveryQuest}
                onChange={(e) => setRelapseRecoveryQuest(e.target.value)}
                placeholder="Напр.: Убрать телефон в другую комнату, сделать 30 мин AI-задачи и лечь до 22:50"
                className="w-full min-h-[42px] rounded-lg bg-[#143528] border border-[#C88A3B]/45 px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#E6B566]"
              />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
              <div className="text-[11px] text-amber-300/90">
                {relapseMissingHint ?? 'Готово: срыв запишется в Хронику, XP сохранится, включится штраф 0.75×.'}
              </div>
              <button
                type="submit"
                disabled={!canSubmitRelapse}
                className="min-h-[42px] px-4 rounded-lg bg-rose-700 hover:bg-rose-600 text-white text-xs font-bold transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
              >
                Зафиксировать срыв (0.75×)
              </button>
            </div>
          </form>
        ) : relapseInfo.isDebuff && activeRelapse ? (
          (() => {
            const rq = getRecoveryQuestProgressSummary(activeRelapse);
            const step3AlreadyLoggedToday = rq.progress.step3AnchorStreak.completedDates.includes(todayLocalKey);
            const activeStepLabel =
              rq.currentStep === 1
                ? 'Шаг 1/3 · Цифровая тишина / отсечение триггера + режим сна'
                : rq.currentStep === 2
                  ? 'Шаг 2/3 · Жёсткий разбор причин + физический разряд'
                  : `Шаг 3/3 · Серия базовой привычки / якоря (${rq.anchorDaysDone}/${rq.anchorDaysTarget} кал. дн.)`;
            const activeStepPlaceholder =
              rq.currentStep === 1
                ? 'Факт: что отключил/убрал (уведомления, телефон, вкладки) и во сколько лёг спать (мин. 12 симв.)'
                : rq.currentStep === 2
                  ? 'Факт: причина срыва → конкретный следующий шаг + какой физ. разряд сделал (мин. 12 симв.)'
                  : 'Факт: какая базовая привычка/якорь закрыта сегодня без срыва (мин. 12 симв.)';

            return (
              <div className="rounded-lg bg-[#0B2017]/85 border border-[#C88A3B]/40 p-3.5 space-y-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="text-[11px] text-rose-300 font-semibold flex flex-wrap items-center gap-1.5">
                      <span>Обязательный 3-шаговый Квест возврата ({rq.completedSteps}/3)</span>
                      <span className="px-1.5 py-0.5 rounded bg-rose-950/60 border border-rose-500/40 font-mono text-[10px]">
                        Сеты: 0%
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-rose-950/60 border border-rose-500/40 font-mono text-[10px]">
                        Ворота уровней: закрыты
                      </span>
                    </div>
                    <div className="text-sm font-bold text-[#F4EFE6]">{activeRelapse.recoveryQuest}</div>
                    <div className="text-xs text-[#CFE2D7]/75">
                      Срыв ({activeRelapse.timestamp}): {activeRelapse.whatHappened}
                    </div>
                  </div>
                </div>

                {/* 3 Sequential Steps Overview */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                  <div
                    className={`rounded-lg border p-2.5 space-y-1 ${
                      rq.progress.step1DigitalSilenceSleep.completed
                        ? 'bg-emerald-950/30 border-emerald-500/45 text-emerald-100'
                        : rq.currentStep === 1
                          ? 'bg-[#C88A3B]/10 border-[#E6B566]/60 text-[#F4EFE6]'
                          : 'bg-[#081711] border-[#5C4018] text-[#CFE2D7]/75'
                    }`}
                  >
                    <div className="font-semibold flex items-center justify-between gap-1">
                      <span>1. Тишина + сон</span>
                      <span className="font-mono text-[10px]">
                        {rq.progress.step1DigitalSilenceSleep.completed ? '✓' : 'активен'}
                      </span>
                    </div>
                    <div className="text-[10px] opacity-85 leading-snug">
                      {rq.progress.step1DigitalSilenceSleep.completed
                        ? rq.progress.step1DigitalSilenceSleep.proofText
                        : 'Отсечь триггер/шум и зафиксировать режим сна.'}
                    </div>
                  </div>

                  <div
                    className={`rounded-lg border p-2.5 space-y-1 ${
                      rq.progress.step2RootCausePhysical.completed
                        ? 'bg-emerald-950/30 border-emerald-500/45 text-emerald-100'
                        : rq.currentStep === 2
                          ? 'bg-[#C88A3B]/10 border-[#E6B566]/60 text-[#F4EFE6]'
                          : 'bg-[#081711] border-[#5C4018] text-[#CFE2D7]/60'
                    }`}
                  >
                    <div className="font-semibold flex items-center justify-between gap-1">
                      <span>2. Разбор + разряд</span>
                      <span className="font-mono text-[10px]">
                        {rq.progress.step2RootCausePhysical.completed
                          ? '✓'
                          : rq.currentStep === 2
                            ? 'активен'
                            : 'ждёт 1'}
                      </span>
                    </div>
                    <div className="text-[10px] opacity-85 leading-snug">
                      {rq.progress.step2RootCausePhysical.completed
                        ? rq.progress.step2RootCausePhysical.proofText
                        : 'Жёсткий разбор триггера/шага + физический разряд.'}
                    </div>
                  </div>

                  <div
                    className={`rounded-lg border p-2.5 space-y-1 ${
                      rq.progress.step3AnchorStreak.completed
                        ? 'bg-emerald-950/30 border-emerald-500/45 text-emerald-100'
                        : rq.currentStep === 3
                          ? 'bg-[#C88A3B]/10 border-[#E6B566]/60 text-[#F4EFE6]'
                          : 'bg-[#081711] border-[#5C4018] text-[#CFE2D7]/60'
                    }`}
                  >
                    <div className="font-semibold flex items-center justify-between gap-1">
                      <span>3. Серия якоря</span>
                      <span className="font-mono text-[10px]">
                        {rq.anchorDaysDone}/{rq.anchorDaysTarget} дн.
                      </span>
                    </div>
                    <div className="text-[10px] opacity-85 leading-snug">
                      {rq.anchorDaysDone > 0
                        ? `Закрыты даты: ${rq.progress.step3AnchorStreak.completedDates.join(', ')}`
                        : `Закрыть базовую привычку ${rq.anchorDaysTarget} разных календарных дня.`}
                    </div>
                  </div>
                </div>

                {/* Active Step Proof Submission */}
                <div className="space-y-2 pt-1 border-t border-[#5C4018]">
                  <label className="text-xs font-semibold text-[#E6B566] block">
                    {activeStepLabel}
                  </label>

                  {rq.currentStep === 3 && step3AlreadyLoggedToday ? (
                    <div className="rounded-lg bg-[#143528] border border-[#C88A3B]/55 px-3 py-2 text-xs text-[#E6B566]">
                      День якоря за сегодня ({todayLocalKey}) уже засчитан ({rq.anchorDaysDone}/{rq.anchorDaysTarget}). Следующий календарный день откроется после 00:00 — после него дебафф 0.75× и сет-бонусы разблокируются.
                    </div>
                  ) : (
                    <>
                      <textarea
                        rows={2}
                        value={recoveryProofInput}
                        onChange={(e) => setRecoveryProofInput(e.target.value)}
                        placeholder={activeStepPlaceholder}
                        className="w-full rounded-lg bg-[#143528] border border-[#5C4018] p-2.5 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#E6B566] resize-none"
                      />

                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="text-[11px] text-amber-300/90">
                          {!recoveryProofCheck.valid
                            ? recoveryProofCheck.reason
                            : rq.currentStep === 3 && rq.anchorDaysDone + 1 >= rq.anchorDaysTarget
                              ? 'Финальный шаг 3/3: после подтверждения дебафф 0.75× снимется, сеты и ворота уровней откроются.'
                              : `Готово к фиксации Шага ${rq.currentStep}/3 в Хронике.`}
                        </div>
                        <button
                          type="button"
                          disabled={!recoveryProofCheck.valid}
                          onClick={(e) => {
                            if (!recoveryProofCheck.valid) return;
                            const r = e.currentTarget.getBoundingClientRect();
                            const res = onAdvanceRecoveryQuestStep(
                              rq.currentStep,
                              recoveryProofCheck.trimmed,
                              {
                                x: r.left + r.width / 2,
                                y: r.top,
                              }
                            );
                            if (res.message) {
                              setRecoveryStepNotice({ ok: res.ok, text: res.message });
                            }
                            if (res.ok) {
                              setRecoveryProofInput('');
                            }
                          }}
                          className="btn-3d-emerald min-h-[40px] px-4 rounded-lg text-xs whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
                        >
                          {rq.currentStep === 3 && rq.anchorDaysDone + 1 >= rq.anchorDaysTarget
                            ? 'Завершить квест 3/3 (вернуть 1.00×)'
                            : rq.currentStep === 3
                              ? `Зачесть день якоря (${rq.anchorDaysDone + 1}/${rq.anchorDaysTarget})`
                              : `Закрыть Шаг ${rq.currentStep}/3`}
                        </button>
                      </div>
                    </>
                  )}

                  {recoveryStepNotice && (
                    <div
                      className={`rounded-lg px-3 py-2 text-[11px] border ${
                        recoveryStepNotice.ok
                          ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                          : 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                      }`}
                    >
                      {recoveryStepNotice.text}
                    </div>
                  )}
                </div>
              </div>
            );
          })()
        ) : (
          <div className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-3.5 space-y-2.5">
            <div className="text-xs font-semibold text-emerald-300">
              Фиксация Чистого дня (вытеснение отвлечений и срывов)
            </div>
            {cleanDayAlreadyLoggedToday ? (
              <p className="text-xs text-emerald-200">
                Чистый день за сегодня уже зафиксирован в Хронике. Серия чистых дней: {state.relapseControl.cleanDaysStreak}.
              </p>
            ) : (
              <>
                <input
                  type="text"
                  value={cleanDayProofInput}
                  onChange={(e) => setCleanDayProofInput(e.target.value)}
                  placeholder="Факт чистого дня: как удержал фокус и чем вытеснил соблазны (мин. 12 симв.)"
                  className="w-full min-h-[42px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-emerald-400"
                />
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="text-[11px] text-amber-300/90">
                    {!cleanDayProofCheck.valid
                      ? cleanDayProofCheck.reason
                      : 'Готово к фиксации: +1 к чистой серии и запись в Хронику.'}
                  </div>
                  <button
                    type="button"
                    disabled={!cleanDayProofCheck.valid}
                    onClick={(e) => {
                      if (!cleanDayProofCheck.valid) return;
                      const r = e.currentTarget.getBoundingClientRect();
                      onLogCleanDay(cleanDayProofCheck.trimmed, {
                        x: r.left + r.width / 2,
                        y: r.top,
                      });
                      setCleanDayProofInput('');
                    }}
                    className="btn-3d-emerald min-h-[40px] px-4 rounded-lg text-xs whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
                  >
                    Зафиксировать чистый день
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {state.relapseControl.history.length > 0 && (
          <div className="space-y-1.5 pt-1 border-t border-[#5C4018]">
            <div className="text-[11px] font-semibold text-[#CFE2D7]/75">Последние записи контура анти-срыва</div>
            {state.relapseControl.history.slice(0, 3).map((rec) => (
              <div
                key={rec.id}
                className="rounded-md bg-[#0B2017]/70 border border-[#5C4018] px-3 py-2 text-[11px] space-y-0.5"
              >
                <div className="flex items-center justify-between gap-2 font-mono text-[#CFE2D7]/75">
                  <span>
                    {rec.timestamp} · {rec.categoryLabel}
                  </span>
                  <span className={rec.resolved ? 'text-emerald-300 font-semibold' : 'text-rose-300 font-semibold'}>
                    {rec.resolved ? 'Возврат закрыт' : 'Дебафф 0.75×'}
                  </span>
                </div>
                <div className="text-[#F4EFE6]/90">
                  <strong>Срыв:</strong> {rec.whatHappened} (потери: {rec.whatLost})
                </div>
                <div className="text-[#CFE2D7]">
                  <strong>Квест возврата:</strong> {rec.recoveryQuest}
                  {rec.recoveryProof && (
                    <span className="text-emerald-300"> · Факт возврата: {rec.recoveryProof}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Auto-Quests with Strict Proof-of-Action (shown when Task Hub tab is 'quests') */}
      {taskHubTab === 'quests' && (
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-xl font-bold text-[#E6B566]">Активные квесты дня</h3>
            <p className="text-xs text-[#CFE2D7]/75">
              Зачёт открывается только после ввода ненулевого факта (минуты/повторы) и короткого вывода (≥ {MIN_PROOF_LENGTH} симв.)
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onGenerateQuest}
              className="btn-3d-gold rounded-lg px-3 min-h-[42px] text-xs flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Сгенерировать квест</span>
            </button>
            <button
              type="button"
              onClick={() => setShowCustomForm((v) => !v)}
              className="btn-3d-navy rounded-lg px-3 min-h-[42px] text-xs flex items-center gap-1 whitespace-nowrap"
            >
              <Plus className="w-4 h-4 text-[#E6B566]" />
              <span>Свой</span>
            </button>
          </div>
        </div>

        {showCustomForm && (
          <form
            onSubmit={handleCreateCustom}
            className="rounded-lg bg-[#0B2017]/90 border border-[#C88A3B]/35 p-3.5 space-y-3"
          >
            <input
              type="text"
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              placeholder="Название квеста (например: Записать Shorts про ИИ)"
              className="w-full min-h-[42px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-sm text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
              required
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                value={customCategory}
                onChange={(e) => setCustomCategory(e.target.value as ActionCategory)}
                className="min-h-[42px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6] focus:outline-none focus:border-[#C88A3B]"
              >
                {(Object.keys(CROSS_INFLUENCE) as ActionCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {CROSS_INFLUENCE[cat].label}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-2">
                <label className="text-xs text-[#CFE2D7]/75 whitespace-nowrap">База XP:</label>
                <input
                  type="number"
                  min={15}
                  max={120}
                  step={5}
                  value={customBaseXp}
                  onChange={(e) => setCustomBaseXp(Number(e.target.value) || 40)}
                  className="w-full min-h-[42px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-sm font-mono text-[#F4EFE6] focus:outline-none focus:border-[#C88A3B]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCustomForm(false)}
                className="btn-3d-navy rounded-lg px-3.5 min-h-[40px] text-xs"
              >
                Отмена
              </button>
              <button type="submit" className="btn-3d-gold rounded-lg px-4 min-h-[40px] text-xs">
                Добавить квест
              </button>
            </div>
          </form>
        )}

        <div className="divide-y divide-[#5C4018]">
          {sortedQuests.map((quest) => {
            const draft = getDraft(quest);
            const importance = resolveQuestImportance(quest, state);
            const impMeta = TASK_IMPORTANCE_META[importance];
            const { autoC, numericValue } = evaluateQuestAutoC(quest);
            const preview = calculateActionScore(state, quest.baseXp, quest.category, autoC.c, {
              title: quest.title,
              proofText: draft.proofText,
              hasTimerOrStructuredLog: numericValue > 0,
            });
            const antiFarm = preview.antiFarmMult;
            const crossWeights = CROSS_INFLUENCE[quest.category].weights;
            const isWalking = quest.category === 'road_3km';
            const isStrength = quest.category === 'strength_workout';
            const proofHint = getProofHintForTask({
              targetType: 'quest',
              targetId: quest.id,
              category: quest.category,
              title: `${quest.title} ${quest.subtitle}`,
            });
            const verifiedProof = findVerifiedProofForTarget(state, {
              dateKey: todayLocalKey,
              targetType: proofHint.targetType,
              targetId: quest.id,
              artifactUrl: draft.artifactUrl,
              proofText: draft.proofText,
            });
            const proofEval = evaluateProofEvidence({
              proofText: draft.proofText,
              artifactUrl: verifiedProof.proofRef,
              hasTimerOrStructuredLog: numericValue > 0,
              minRequiredTier: autoC.isRecord ? 'log_timer' : 'text_note',
              minLength: MIN_PROOF_LENGTH,
            });
            const proofCheck = {
              valid: proofEval.meetsRequirement,
              trimmed: draft.proofText.trim(),
              reason: proofEval.rejectionReason,
            };
            const currentBase = isStrength
              ? getExerciseBaseline(state.benchmarks, draft.exercise).base
              : 0;

            const canComplete =
              numericValue > 0 && autoC.c > 0 && proofCheck.valid && verifiedProof.verified;
            const missingHint =
              numericValue <= 0
                ? isStrength
                  ? 'Введите количество повторений (> 0)'
                  : 'Введите фактические минуты (> 0)'
                : !proofCheck.valid
                  ? proofCheck.reason
                  : !verifiedProof.verified
                    ? proofHint.hintText
                    : null;

            return (
              <div key={quest.id} className="py-4 first:pt-1 last:pb-1 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#CFE2D7]/75">
                      {onSetTaskImportance ? (
                        <select
                          value={importance}
                          onChange={(e) =>
                            onSetTaskImportance(quest.id, e.target.value as TaskImportance)
                          }
                          aria-label={`Важность задачи ${quest.title}`}
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold focus:outline-none ${impMeta.badgeClass}`}
                        >
                          <option value="must_today" className="bg-[#0B2017] text-rose-200">
                            Обязательно сегодня
                          </option>
                          <option value="important" className="bg-[#0B2017] text-[#E6B566]">
                            Важно, но не горит
                          </option>
                          <option value="background" className="bg-[#0B2017] text-[#CFE2D7]">
                            Фон / мелочи
                          </option>
                        </select>
                      ) : (
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${impMeta.badgeClass}`}
                        >
                          {impMeta.label}
                        </span>
                      )}
                      <span className="text-[#E6B566] font-medium">{quest.tag}</span>
                      <span aria-hidden="true">·</span>
                      <span>{CROSS_INFLUENCE[quest.category].label}</span>
                      {antiFarm < 1 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-300 font-mono tabular-nums">
                            {preview.antiFarmSummary}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="text-[#E6B566] font-mono tabular-nums">
                        {preview.proofTierLabel}
                      </span>
                    </div>
                    <h4 className="text-sm sm:text-base font-semibold text-[#F4EFE6] leading-snug">
                      {quest.title}
                    </h4>
                    <p className="text-xs text-[#CFE2D7]/75 leading-relaxed">{quest.subtitle}</p>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-[#CFE2D7]/75 font-mono tabular-nums pt-0.5">
                      {(Object.entries(crossWeights) as [StatKey, number][]).map(([st, w]) => (
                        <span key={st}>
                          {STAT_META[st].label} {Math.round(w * 100)}%
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="text-left sm:text-right font-mono tabular-nums shrink-0">
                    <div className={`text-base font-bold ${preview.finalXp > 0 ? 'text-[#E6B566]' : 'text-[#CFE2D7]/60'}`}>
                      {preview.finalXp > 0 ? `+${preview.finalXp} XP` : '0 XP'}
                    </div>
                    <div className="text-[11px] text-[#CFE2D7]/75">
                      Выполнено: {quest.completedCount}
                    </div>
                  </div>
                </div>

                {/* Factual Input + Proof-of-Action Input + Execute Button */}
                <div className="rounded-lg bg-[#0B2017]/75 border border-[#5C4018] p-3 flex flex-col gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {isStrength ? (
                      <>
                        <select
                          value={draft.exercise}
                          onChange={(e) => {
                            const ex = e.target.value as StrengthExerciseType;
                            updateDraft(quest, {
                              exercise: ex,
                              repsInput: '',
                              isRecord: false,
                            });
                          }}
                          className="min-h-[38px] rounded-md bg-[#143528] border border-[#5C4018] px-2 text-xs text-[#F4EFE6]"
                          aria-label="Упражнение для базы"
                        >
                          <option value="pushups">Отжимания (база {state.benchmarks.pushups})</option>
                          <option value="squats">Приседания (база {state.benchmarks.squats60s})</option>
                          <option value="pullups">Подтягивания (база {state.benchmarks.pullups})</option>
                        </select>

                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={1}
                            max={300}
                            value={draft.repsInput}
                            onChange={(e) =>
                              updateDraft(quest, { repsInput: e.target.value, isRecord: false })
                            }
                            placeholder="0"
                            className="w-16 min-h-[38px] rounded-md bg-[#143528] border border-[#5C4018] px-2 text-sm font-mono text-white text-center placeholder:text-[#CFE2D7]/55"
                            aria-label="Фактические повторы"
                          />
                          <span className="text-xs text-[#CFE2D7]/75">повт.</span>
                        </div>

                        <label
                          className={`min-h-[38px] px-2 rounded-md border border-[#5C4018] bg-[#143528]/70 flex items-center gap-1.5 text-xs select-none ${
                            numericValue > currentBase && numericValue > 0
                              ? 'text-[#F4EFE6]/90 cursor-pointer'
                              : 'text-[#CFE2D7]/60 opacity-60 cursor-not-allowed'
                          }`}
                          title={
                            numericValue > currentBase
                              ? 'Новый личный рекорд'
                              : `Доступно при повторах выше базы (${currentBase})`
                          }
                        >
                          <input
                            type="checkbox"
                            disabled={numericValue <= currentBase || numericValue <= 0}
                            checked={draft.isRecord && numericValue > currentBase}
                            onChange={(e) => updateDraft(quest, { isRecord: e.target.checked })}
                            className="accent-[#C88A3B]"
                          />
                          <span>Рекорд</span>
                        </label>
                      </>
                    ) : (
                      <div className="flex items-center gap-2">
                        <label className="text-xs text-[#CFE2D7] whitespace-nowrap">
                          {isWalking ? 'Ходьба (мин):' : 'Факт (мин):'}
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={360}
                          value={draft.minutesInput}
                          onChange={(e) => updateDraft(quest, { minutesInput: e.target.value })}
                          placeholder="0"
                          className="w-20 min-h-[38px] rounded-md bg-[#143528] border border-[#5C4018] px-2 text-sm font-mono text-white text-center placeholder:text-[#CFE2D7]/55"
                          aria-label={isWalking ? 'Минуты ходьбы' : 'Фактические минуты'}
                        />
                        {isWalking && numericValue > 0 && (
                          <span className="text-[11px] font-mono text-emerald-300 tabular-nums">
                            DEC-8: {state.todayWalkingMinutes}+{numericValue} ={' '}
                            {state.todayWalkingMinutes + numericValue} мин
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Mandatory Proof-of-Action Artifact URL / Telegram Proof + Text Field */}
                  <div className="space-y-2">
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <input
                        type="url"
                        value={draft.artifactUrl}
                        onChange={(e) => updateDraft(quest, { artifactUrl: e.target.value })}
                        placeholder={`Ссылка-артефакт (или подтвердите в Telegram: ${proofHint.primaryHashtag})`}
                        className="flex-1 min-h-[38px] rounded-md bg-[#143528] border border-[#C88A3B]/45 px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#E6B566]"
                        aria-label={`Ссылка-артефакт для ${quest.title}`}
                      />
                      <span
                        className={`px-2 py-1 rounded text-[10px] font-mono shrink-0 border ${
                          verifiedProof.verified
                            ? 'bg-emerald-950/50 border-emerald-500/50 text-emerald-200'
                            : 'bg-amber-950/45 border-amber-500/45 text-amber-200'
                        }`}
                      >
                        {verifiedProof.verified
                          ? `✓ Улика (${verifiedProof.hashtag ?? verifiedProof.proofType})`
                          : `TG: ${proofHint.primaryHashtag}`}
                      </span>
                    </div>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <input
                        type="text"
                        value={draft.proofText}
                        onChange={(e) => updateDraft(quest, { proofText: e.target.value })}
                        placeholder="Что конкретно сделано / главный вывод (минимум 12 символов)..."
                        className="flex-1 min-h-[40px] rounded-md bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                        aria-label={`Факт выполнения для ${quest.title}`}
                      />

                      <button
                        type="button"
                        disabled={!canComplete}
                        onClick={(e) => {
                          if (!canComplete) return;
                          const rect = e.currentTarget.getBoundingClientRect();
                          onCompleteQuest(
                            {
                              quest,
                              autoResult: autoC,
                              proofText: proofCheck.trimmed,
                              artifactUrl: verifiedProof.proofRef,
                              walkingMinutesAdded: isWalking ? numericValue : undefined,
                              strengthExercise: isStrength ? draft.exercise : undefined,
                              strengthReps: isStrength ? numericValue : undefined,
                            },
                            {
                              x: rect.left + rect.width / 2,
                              y: rect.top,
                            }
                          );
                          // Reset draft to empty to prevent duplicate empty clicks
                          setQuestDrafts((prev) => ({
                            ...prev,
                            [quest.id]: getDefaultDraftForQuest(quest),
                          }));
                        }}
                        className={`min-h-[40px] px-4 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed ${
                          quest.completedToday ? 'btn-3d-navy text-emerald-300' : 'btn-3d-gold'
                        }`}
                      >
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>{quest.completedToday ? 'Ещё подход' : 'Зачесть факт'}</span>
                      </button>
                    </div>
                  </div>

                  {missingHint && (
                    <div className="text-[11px] text-amber-300/90">
                      Для зачёта: {missingHint}
                    </div>
                  )}

                  {/* Transparent Read-Only Breakdown Line */}
                  <div className="text-[11px] font-mono text-[#CFE2D7] tabular-nums border-t border-[#5C4018] pt-2 leading-relaxed">
                    {preview.finalXp > 0 ? (
                      <>
                        Факт: <strong className="text-white">{autoC.factSummary}</strong> →{' '}
                        <span className="text-[#CFE2D7]">{preview.formulaText}</span>
                      </>
                    ) : (
                      <span className="text-[#CFE2D7]/75">
                        Ожидает ненулевой ввод факта · Активные множители: Сон {sleepInfo.multiplier.toFixed(2)}× · Мораль{' '}
                        {moraleMult.toFixed(2)}× · Серия {streakMult.toFixed(2)}× · Повтор {antiFarm.toFixed(2)}× · Срыв{' '}
                        {relapseInfo.multiplier.toFixed(2)}×
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      )}

      {/* Unified State, Focus & Reflection Hub (ONE shared mood selector + Psychologist + Thought Logger + Meditation + Evening Review) */}
      <div ref={medContainerRef} className="deco-panel rounded-xl p-4 sm:p-5 space-y-4 border-[#C88A3B]/50">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
              <Brain className="w-5 h-5 text-[#E6B566] shrink-0" />
              <span>Состояние, фокус и рефлексия</span>
            </h3>
            <p className="text-xs text-[#CFE2D7]/75">
              Единый выбор состояния для Психолога, логгера мыслей, таймера медитации и вечернего разбора
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Режимы состояния и рефлексии">
            <button
              type="button"
              role="tab"
              aria-selected={stateReflectTab === 'mind_thought'}
              onClick={() => {
                soundEngine.playClick();
                setStateReflectTab('mind_thought');
              }}
              className={`relative min-h-[34px] px-2.5 rounded-lg text-xs font-semibold border transition-colors flex items-center gap-1.5 ${
                stateReflectTab === 'mind_thought'
                  ? 'border-[#E6B566] text-[#081711] font-bold'
                  : 'bg-[#143528] border-[#5C4018] text-[#CFE2D7] hover:border-[#C88A3B]'
              }`}
            >
              {stateReflectTab === 'mind_thought' && (
                <motion.span
                  layoutId="day-reflect-pill"
                  className="absolute inset-0 rounded-[7px] bg-[#C88A3B]"
                  transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
                  aria-hidden="true"
                />
              )}
              <MessageSquarePlus className="relative z-10 w-3.5 h-3.5" />
              <span className="relative z-10">Опора и мысль</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={stateReflectTab === 'meditation'}
              onClick={() => {
                soundEngine.playClick();
                setStateReflectTab('meditation');
              }}
              className={`relative min-h-[34px] px-2.5 rounded-lg text-xs font-semibold border transition-colors flex items-center gap-1.5 ${
                stateReflectTab === 'meditation'
                  ? 'border-[#E6B566] text-[#081711] font-bold'
                  : 'bg-[#143528] border-[#5C4018] text-[#CFE2D7] hover:border-[#C88A3B]'
              }`}
            >
              {stateReflectTab === 'meditation' && (
                <motion.span
                  layoutId="day-reflect-pill"
                  className="absolute inset-0 rounded-[7px] bg-[#C88A3B]"
                  transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
                  aria-hidden="true"
                />
              )}
              <Timer className="relative z-10 w-3.5 h-3.5" />
              <span className="relative z-10">
                Медитация
                {medRunning
                  ? ` (${medDisplayMins}:${medDisplaySecs})`
                  : medPendingClaimMinutes !== null
                    ? ' · Зачёт!'
                    : ''}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={stateReflectTab === 'evening'}
              onClick={() => {
                soundEngine.playClick();
                setStateReflectTab('evening');
              }}
              className={`relative min-h-[34px] px-2.5 rounded-lg text-xs font-semibold border transition-colors flex items-center gap-1.5 ${
                stateReflectTab === 'evening'
                  ? 'border-[#E6B566] text-[#081711] font-bold'
                  : 'bg-[#143528] border-[#5C4018] text-[#CFE2D7] hover:border-[#C88A3B]'
              }`}
            >
              {stateReflectTab === 'evening' && (
                <motion.span
                  layoutId="day-reflect-pill"
                  className="absolute inset-0 rounded-[7px] bg-[#C88A3B]"
                  transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
                  aria-hidden="true"
                />
              )}
              <Moon className="relative z-10 w-3.5 h-3.5" />
              <span className="relative z-10">Вечерний разбор{eveningClosedSummary ? ' ✓' : ''}</span>
            </button>
          </div>
        </div>

        {/* Single Shared Mood / State Selector Bar */}
        <div className="rounded-lg bg-[#143528]/80 border border-[#C88A3B]/45 p-3 space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setManualMoodOverride(null)}
              className={`min-h-[34px] px-2.5 rounded-md text-[11px] font-semibold border transition-colors ${
                manualMoodOverride === null
                  ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                  : 'bg-[#0B2017]/75 border-[#5C4018] text-[#CFE2D7] hover:border-emerald-400/60'
              }`}
              title="Автоматически определять состояние по сну, срывам и шагам дня"
            >
              Авто ({autoMoodDetection.label})
            </button>
            {MOOD_OPTIONS.map((m) => {
              const isSelected = selectedMood === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setManualMoodOverride(m.id)}
                  className={`min-h-[34px] px-2.5 rounded-md text-[11px] font-semibold border transition-colors ${
                    isSelected
                      ? 'bg-[#C88A3B]/20 border-[#E6B566] text-[#E6B566]'
                      : 'bg-[#0B2017]/75 border-[#5C4018] text-[#CFE2D7] hover:border-[#C88A3B]'
                  }`}
                  title={m.effect}
                >
                  {m.label} <span className="text-[10px] opacity-75">· {m.effect}</span>
                </button>
              );
            })}
          </div>
          <div className="text-[11px] text-[#E6B566] leading-snug">
            <strong className="text-[#E6B566]">
              {manualMoodOverride === null
                ? `Автосостояние · ${autoMoodDetection.label}: `
                : `Режим выбран вручную (авторекомендация: ${autoMoodDetection.label}): `}
            </strong>
            {autoMoodDetection.reason}
          </div>
          <div className="flex flex-wrap gap-1.5 font-mono text-[10px] text-[#CFE2D7]">
            {autoMoodDetection.signals.map((sig) => (
              <span
                key={sig}
                className="px-1.5 py-0.5 rounded bg-[#0B2017]/85 border border-[#5C4018]"
              >
                {sig}
              </span>
            ))}
          </div>
        </div>

        {/* Sub-view 1: Psychologist Guidance + Thought/State Logger (sharing the single mood selector above) */}
        {stateReflectTab === 'mind_thought' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Psychologist Reality Anchor */}
            <div
              className={`rounded-lg border p-3.5 space-y-2.5 text-xs leading-relaxed flex flex-col justify-between ${
                relapseInfo.isDebuff
                  ? 'bg-rose-950/30 border-rose-500/45'
                  : 'bg-[#0B2017]/85 border-[#5C4018]'
              }`}
            >
              <div className="space-y-2">
                <div className="text-sm font-bold text-[#E6B566]">{psychGuidance.modeTitle}</div>
                <p className="text-[#F4EFE6]/90">
                  <strong className="text-[#E6B566]">Трезвая опора:</strong> {psychGuidance.realityAnchor}
                </p>
                <p className="text-[#F4EFE6]/90">
                  <strong className="text-emerald-300">Шаг под текущее состояние:</strong>{' '}
                  {psychGuidance.actionPrescription}
                </p>
              </div>
              <p className="text-[11px] text-[#CFE2D7] pt-2 border-t border-[#5C4018]">
                <strong className="text-[#E6B566]">Правило без самобичевания:</strong>{' '}
                {psychGuidance.antiShameRule}
              </p>
            </div>

            {/* Thought & State Logger (no duplicate MOOD_OPTIONS selector!) */}
            <div className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-3.5 flex flex-col gap-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-[#E6B566]">Логгер мыслей и состояний</div>
                  <p className="text-[11px] text-[#CFE2D7]/75">
                    Фокус 45% · Устойчивость 35% · Интеллект 20% (мин. {MIN_PROOF_LENGTH} симв.)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleToggleVoiceButton}
                  className={`min-h-[34px] px-2.5 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 shrink-0 transition-colors ${
                    isListeningVoice
                      ? 'bg-rose-600/85 border-rose-400 text-white animate-pulse'
                      : 'bg-[#0B2017]/85 border-[#5C4018] text-[#CFE2D7] hover:border-[#C88A3B] hover:text-[#E6B566]'
                  }`}
                  title="Голосовая диктовка мысли через микрофон"
                >
                  {isListeningVoice ? (
                    <>
                      <MicOff className="w-3.5 h-3.5" />
                      <span>Стоп</span>
                    </>
                  ) : (
                    <>
                      <Mic className="w-3.5 h-3.5 text-[#C88A3B]" />
                      <span>Голос</span>
                    </>
                  )}
                </button>
              </div>

              {pendingMicConfirm && (
                <div className="rounded-lg bg-[#0E291E] border border-[#C88A3B]/55 p-3 space-y-2 text-xs">
                  <div className="font-semibold text-[#E6B566]">
                    Подтвердить использование микрофона (однократно)
                  </div>
                  <p className="text-[#CFE2D7] leading-relaxed">
                    Микрофон используется только для голосовой диктовки заметок/мыслей в браузере. Подтверждение запомнится в приложении и Google Drive.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPendingMicConfirm(false);
                        onConfirmMediaPermission?.('mic');
                        startVoiceDictation();
                      }}
                      className="btn-3d-gold min-h-[32px] px-3 rounded-md text-xs font-bold"
                    >
                      Подтвердить и диктовать
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingMicConfirm(false)}
                      className="btn-3d-navy min-h-[32px] px-3 rounded-md text-xs text-[#CFE2D7]"
                    >
                      Отмена
                    </button>
                  </div>
                </div>
              )}

              {micError && (
                <div className="rounded-lg bg-amber-950/55 border border-amber-500/50 px-3 py-2 text-xs text-amber-200">
                  <strong>Микрофон:</strong> {micError}
                </div>
              )}

              <form onSubmit={handleLogThought} className="space-y-2.5">
                <textarea
                  rows={3}
                  value={thoughtText}
                  onChange={(e) => setThoughtText(e.target.value)}
                  placeholder="Зафиксируй реальную мысль, инсайт или состояние (мин. 12 симв.)..."
                  className="w-full rounded-lg bg-[#0B2017]/90 border border-[#5C4018] p-3 text-sm text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B] resize-none"
                />

                {!thoughtCheck.valid && (
                  <div className="text-[11px] text-amber-300/90">
                    Для зачёта: {thoughtCheck.reason}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={!thoughtCheck.valid}
                  className="btn-3d-gold w-full min-h-[40px] rounded-lg text-xs sm:text-sm flex items-center justify-center gap-2 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Записать состояние (+XP)</span>
                </button>
              </form>

              <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                {state.thoughts.slice(0, 5).map((th) => (
                  <div
                    key={th.id}
                    className="rounded-lg bg-[#0B2017]/70 border border-[#5C4018] px-3 py-2 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between text-[11px] text-[#CFE2D7]/75 font-mono">
                      <span>{th.timestamp}</span>
                      <span className="text-[#E6B566]">+{th.xpEarned} XP</span>
                    </div>
                    <p className="text-[#F4EFE6]/90 leading-relaxed">{th.text}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Sub-view 2: Interactive Meditation Timer (5, 10, 20 min) */}
        {stateReflectTab === 'meditation' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-[#CFE2D7]/75">
                После завершения таймера зафиксируйте короткое наблюдение — сработает полный 7-факторный расчёт
              </p>

              <div className="flex items-center gap-1.5" role="group" aria-label="Длительность медитации">
                {([5, 10, 20] as const).map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => handleSelectMedDuration(mins)}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-mono font-bold tabular-nums border transition-colors ${
                      medDurationMin === mins
                        ? 'bg-[#C88A3B] text-[#0B2017] border-[#E6B566]'
                        : 'bg-[#0B2017]/80 text-[#CFE2D7] border-[#5C4018] hover:border-[#C88A3B]/60'
                    }`}
                  >
                    {mins} мин
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
              <div className="sm:col-span-5 flex flex-col items-center justify-center py-1">
                <div className="relative w-40 h-40 flex items-center justify-center">
                  <svg viewBox="0 0 156 156" className="w-full h-full -rotate-90" aria-hidden="true">
                    <circle
                      cx="78"
                      cy="78"
                      r={medRingRadius + 8}
                      fill="none"
                      stroke="rgba(212,175,55,0.16)"
                      strokeWidth="1"
                      strokeDasharray="3 5"
                    />
                    <circle
                      cx="78"
                      cy="78"
                      r={medRingRadius}
                      fill="rgba(6,10,20,0.72)"
                      stroke="rgba(148,163,184,0.18)"
                      strokeWidth="7"
                    />
                    <circle
                      cx="78"
                      cy="78"
                      r={medRingRadius}
                      fill="none"
                      stroke={medRunning ? '#E6B566' : '#C88A3B'}
                      strokeWidth="7"
                      strokeLinecap="round"
                      strokeDasharray={medRingCircumference}
                      strokeDashoffset={medRingDashOffset}
                      style={{ transition: 'stroke-dashoffset 0.45s linear' }}
                    />
                  </svg>

                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="font-mono text-2xl sm:text-3xl font-bold text-white tabular-nums tracking-tight">
                      {medDisplayMins}:{medDisplaySecs}
                    </span>
                    <span className="text-[11px] font-mono text-[#E6B566] tabular-nums mt-0.5">
                      {Math.round(medProgress * 100)}%
                    </span>
                    <span className="text-[10px] text-[#CFE2D7]/75 mt-0.5 px-2 leading-tight">
                      {medBreathPhase}
                    </span>
                  </div>
                </div>
              </div>

              <div className="sm:col-span-7 space-y-3">
                <div className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#CFE2D7] font-medium">Награда при завершении</span>
                    <span className="font-mono text-sm font-bold text-[#E6B566] tabular-nums">
                      +{medScorePreview.finalXp} XP
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-[#CFE2D7] tabular-nums leading-relaxed">
                    {medScorePreview.formulaText}
                  </div>
                  <div className="text-[11px] text-[#CFE2D7]/75 font-mono tabular-nums">
                    Фокус 45% · Устойчивость 35% · Интеллект 20% · +6 Mana
                  </div>
                </div>

                {medPendingClaimMinutes !== null ? (
                  <form
                    onSubmit={handleClaimMeditation}
                    className="rounded-lg bg-emerald-950/40 border border-emerald-500/45 p-3 space-y-2"
                  >
                    <div className="text-xs font-semibold text-emerald-200">
                      Сессия {medPendingClaimMinutes} мин завершена! Подтвердите состояние/вывод для зачёта XP:
                    </div>
                    <input
                      type="text"
                      value={medClaimProof}
                      onChange={(e) => setMedClaimProof(e.target.value)}
                      placeholder="Напр.: Дыхание выровнял, ушла тревога, готов к блоку работы (мин. 12 симв.)"
                      className="w-full min-h-[40px] rounded-md bg-[#0B2017] border border-emerald-500/40 px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-amber-300">
                        {!medProofCheck.valid ? medProofCheck.reason : 'Готово к зачёту'}
                      </span>
                      <button
                        type="submit"
                        disabled={!medProofCheck.valid}
                        className="btn-3d-emerald min-h-[38px] px-3.5 rounded-lg text-xs disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                      >
                        Зачесть медитацию
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setMedJustCompleted(null);
                        setMedRunning((r) => !r);
                      }}
                      className={`flex-1 min-h-[44px] rounded-lg px-4 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 ${
                        medRunning ? 'btn-3d-navy text-[#E6B566]' : 'btn-3d-gold'
                      }`}
                    >
                      {medRunning ? (
                        <>
                          <Pause className="w-4 h-4" />
                          <span>Пауза</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-4 h-4" />
                          <span>{medElapsedSeconds > 0 ? 'Продолжить' : 'Начать медитацию'}</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleResetMedTimer}
                      className="btn-3d-navy min-h-[44px] px-3.5 rounded-lg text-xs text-[#CFE2D7] flex items-center justify-center gap-1.5"
                      title="Сбросить таймер"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>Сброс</span>
                    </button>
                  </div>
                )}

                {medJustCompleted && (
                  <div className="rounded-lg bg-emerald-950/55 border border-emerald-500/45 px-3 py-2 text-xs text-emerald-200 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{medJustCompleted}</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Sub-view 3: Evening Review (18:30–23:00) */}
        {stateReflectTab === 'evening' && (
          <div className="space-y-3">
            <p className="text-xs text-[#CFE2D7]/75">
              Закрывает день в Хронике (+30 XP один раз в сутки) и сразу ставит Главный шаг на завтра ({tomorrowLocalKey})
            </p>

            <form onSubmit={handleSubmitEveningReview} className="space-y-2.5">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-[#CFE2D7]">
                  1. Что реально сдвинулось сегодня
                </label>
                <input
                  type="text"
                  value={eveningMoved}
                  onChange={(e) => setEveningMoved(e.target.value)}
                  placeholder="Напр.: Отправил 3 отклика, закрыл тренировку и поправил код"
                  className="w-full min-h-[38px] rounded-lg bg-[#0B2017]/90 border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-[#CFE2D7]">
                  2. Где был триггер / усталость
                </label>
                <input
                  type="text"
                  value={eveningTrigger}
                  onChange={(e) => setEveningTrigger(e.target.value)}
                  placeholder="Напр.: Выключили свет в 14:00, просел по энергии после обеда"
                  className="w-full min-h-[38px] rounded-lg bg-[#0B2017]/90 border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-[#E6B566]">
                  3. Главный шаг на завтра (автоматически подставится в Главный шаг дня)
                </label>
                <input
                  type="text"
                  value={eveningTomorrowStep}
                  onChange={(e) => setEveningTomorrowStep(e.target.value)}
                  placeholder="Напр.: Собрать 1 AI мини-демо и отправить 5 текстовых откликов"
                  className="w-full min-h-[38px] rounded-lg bg-[#0B2017]/90 border border-[#C88A3B]/50 px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#E6B566]"
                />
              </div>

              {!canCloseEveningReview && (
                <div className="text-[11px] text-amber-300/90">
                  Заполните 1-е и 3-е поле (от 3 символов), чтобы закрыть день и задать шаг на завтра.
                </div>
              )}

              <button
                type="submit"
                disabled={!canCloseEveningReview}
                className="btn-3d-gold w-full min-h-[42px] rounded-lg text-xs sm:text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {eveningClosedSummary
                    ? 'Обновить вечерний разбор (без повторного XP)'
                    : 'Закрыть день (+30 XP)'}
                </span>
              </button>
            </form>

            {eveningClosedSummary && (
              <div className="rounded-lg bg-emerald-950/40 border border-emerald-500/45 px-3 py-2 text-[11px] text-emerald-200 space-y-0.5 leading-snug">
                <div className="font-semibold text-emerald-300">
                  Вечерний разбор зафиксирован · Шаг на {eveningClosedSummary.tomorrowDateKey} сохранён:
                </div>
                <div>«{eveningClosedSummary.tomorrowStep}»</div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom 2-column split: Seasonal Calendar + 30-sec Frame Hook */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Seasonal Calendar & Blackout Reminders */}
        <div className="deco-panel rounded-xl p-4 sm:p-5 flex flex-col gap-3.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
                <CloudSnow className="w-5 h-5 text-[#E6B566]" />
                Сезонный календарь
              </h3>
              <p className="text-xs text-[#CFE2D7]/75">Зимний режим · Возможные отключения света</p>
            </div>
            <button
              type="button"
              onClick={onToggleBlackoutMode}
              className={`min-h-[38px] px-2.5 rounded-lg text-[11px] font-semibold border flex items-center gap-1.5 whitespace-nowrap ${
                state.owner.blackoutMode
                  ? 'bg-amber-500/15 border-amber-400/60 text-amber-200'
                  : 'bg-[#0B2017]/70 border-[#5C4018] text-[#CFE2D7]/75'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              <span>{state.owner.blackoutMode ? 'Режим света: ВКЛ' : 'Режим света: ВЫКЛ'}</span>
            </button>
          </div>

          <div className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-3 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[#CFE2D7] flex items-center gap-1.5">
                <Sun className="w-4 h-4 text-amber-300" />
                Световой день (конец ноября / зима)
              </span>
              <span className="font-mono font-bold text-amber-200 tabular-nums">~8 ч 35 мин</span>
            </div>
            <p className="text-[#CFE2D7]/75 leading-relaxed">
              Пик энергии — с 08:00 до 15:30. Съёмку для «Усатый.ЖиФ» на iPhone SE и маршрут 3 км на площадку лучше ставить на светлое окно до 15:00.
            </p>
          </div>

          <div className="space-y-2 text-xs">
            <div className="font-semibold text-[#F4EFE6]/90 flex items-center gap-1.5">
              <Flame className="w-4 h-4 text-[#C88A3B]" />
              Офлайн-протокол и ограничения старта:
            </div>
            <ul className="space-y-1.5 text-[#CFE2D7] leading-relaxed">
              {state.personalProfile.constraints.map((c, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="text-[#C88A3B] font-mono">0{idx + 1}.</span>
                  <span>{c}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-auto pt-2 border-t border-[#5C4018] grid grid-cols-3 gap-2 text-center font-mono text-[11px] tabular-nums">
            <div className="rounded bg-[#0B2017]/75 p-2 border border-[#5C4018]">
              <div className="text-[#E6B566] font-bold">24.11</div>
              <div className="text-[#CFE2D7]/75 font-sans">Старт YouTube</div>
            </div>
            <div className="rounded bg-[#0B2017]/75 p-2 border border-[#5C4018]">
              <div className="text-[#E6B566] font-bold">01.12</div>
              <div className="text-[#CFE2D7]/75 font-sans">Зимний цикл</div>
            </div>
            <div className="rounded bg-[#0B2017]/75 p-2 border border-[#5C4018]">
              <div className="text-emerald-300 font-bold">01.02.27</div>
              <div className="text-[#CFE2D7]/75 font-sans">1000 подп.</div>
            </div>
          </div>
        </div>

        {/* 30-sec Frame Hook for YouTube / Shorts */}
        <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3 border-[#C88A3B]/40 flex flex-col">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-display text-lg sm:text-xl font-bold text-[#E6B566] flex items-center gap-2">
                <Clapperboard className="w-5 h-5 text-rose-400 shrink-0" />
                <span>Крючок для кадра (30 сек)</span>
              </h3>
              <p className="text-xs text-[#CFE2D7]/75">
                Автосборка для YouTube / Shorts из сегодняшних столпов, Главного шага и чистых дней
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyFrameHook}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all ${
                hookCopied
                  ? 'bg-emerald-500/20 border border-emerald-400 text-emerald-200'
                  : 'btn-3d-gold'
              }`}
            >
              {hookCopied ? (
                <>
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>Скопировано</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 shrink-0" />
                  <span>Скопировать текст для кадра</span>
                </>
              )}
            </button>
          </div>

          <div className="space-y-2 text-xs leading-relaxed flex-1">
            <div className="rounded-lg bg-[#0B2017]/85 border border-emerald-500/30 p-3 space-y-1">
              <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-emerald-300">
                Кадр 1 · Факт
              </div>
              <p className="text-[#F4EFE6]">{frame1Fact}</p>
            </div>

            <div className="rounded-lg bg-[#0B2017]/85 border border-amber-500/30 p-3 space-y-1">
              <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-amber-300">
                Кадр 2 · Честно
              </div>
              <p className="text-[#F4EFE6]/90">{frame2Honest}</p>
            </div>

            <div className="rounded-lg bg-[#0B2017]/85 border border-[#C88A3B]/35 p-3 space-y-1">
              <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#E6B566]">
                Кадр 3 · Следующий шаг
              </div>
              <p className="text-[#F4EFE6]">{frame3Next}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Compact YouTube Producer «Усатый.ЖиФ» Daily Angle Card */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3 border-[#C88A3B]/35">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-lg sm:text-xl font-bold text-[#E6B566] flex items-center gap-2">
              <Clapperboard className="w-5 h-5 text-rose-400 shrink-0" />
              Продюсер «{state.youtube.channelName}» · Что снять сегодня
            </h3>
            <p className="text-xs text-[#CFE2D7]/75">{youtubeProducer.headline}</p>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {youtubeProducer.ideas.slice(0, 2).map((idea, idx) => (
            <div
              key={idx}
              className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-3 space-y-1.5 text-xs"
            >
              <div className="text-[11px] font-mono font-semibold text-rose-300">{idea.format}</div>
              <div className="font-semibold text-[#F4EFE6] leading-snug">{idea.hook}</div>
              <p className="text-[#CFE2D7]/75 leading-relaxed">{idea.angle}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
