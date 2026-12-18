import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Apple,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Dumbbell,
  Edit3,
  Flame,
  ImagePlus,
  Loader2,
  Minus,
  Moon,
  Play,
  Plus,
  RefreshCw,
  Scale,
  Send,
  Sparkles,
  Square,
  Sun,
  Timer,
  Trash2,
  Utensils,
  X,
} from 'lucide-react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  ActionProofMediaType,
  FoodEntry,
  PlayerState,
  WorkoutExercisePlan,
  WorkoutFeeling,
  WorkoutProgramDay,
} from '../../types/rpg';
import { FOOD_PRESETS } from '../../data/initialState';
import {
  calculateActionScore,
  calculateFocusAutoC,
  calculateNutritionTargets,
  calculateWalkingAutoC,
  getSleepMultiplier,
  MIN_PROOF_LENGTH,
  validateProofText,
} from '../../utils/engine';
import { analyzeNutritionDay, buildCoachRecommendation } from '../../utils/advisors';
import { evaluateProofEvidence } from '../../utils/proofTiers';
import { compressImageFile, sanitizePhotoForStorage } from '../../utils/imageCompress';
import { getLocalDateKey, resolveFoodEntryDateKey } from '../../utils/pillarsCalendar';
import {
  calculateSleepDuration,
  inferSleepTimesFromFallback,
} from '../../utils/adaptiveSteps';
import { formatMediaPermissionError } from '../../utils/habitsAndBlindSpots';
import {
  evaluateWorkoutDayConfirmations,
  formatSetHashtag,
  MIN_WORKOUT_SET_INTERVAL_SECONDS,
} from '../../utils/proofContract';

type BenchmarkField = 'pullups' | 'pushups' | 'squats60s';

export interface StructuredWorkoutPayload {
  programDay: WorkoutProgramDay;
  actualMinutes: number;
  actualSummary: string;
  missedDetails: string;
  feeling: WorkoutFeeling;
  proofText: string;
}

export interface SleepSaveResult {
  ok: boolean;
  hours: number;
  bedtime?: string;
  wakeTime?: string;
  dateKey?: string;
  error?: string;
}

export interface SleepSaveMeta {
  bedtime?: string;
  wakeTime?: string;
  dateKey?: string;
}

interface TrainerFoodTabProps {
  state: PlayerState;
  onSetSleepHours: (
    hours: number,
    commitToLog?: boolean,
    meta?: SleepSaveMeta
  ) => SleepSaveResult;
  onSetWeightKg: (weight: number) => void;
  onRecordWeightMeasurement: (
    weightKg: number,
    caloriesToday: number,
    note: string,
    photoDataUrl: string | undefined,
    coords: { x: number; y: number }
  ) => void;
  onDeleteWeightPhoto: (measurementId: string) => void;
  onUpdateBenchmark: (
    field: BenchmarkField,
    delta: number,
    proofText: string,
    coords: { x: number; y: number }
  ) => void;
  onUpdateWorkoutProgram: (program: WorkoutProgramDay[]) => void;
  onStartWorkoutSession?: (day: WorkoutProgramDay) => void;
  onCancelWorkoutSession?: () => void;
  onConfirmWorkoutSet?: (payload: {
    dateKey: string;
    programId: string;
    exerciseId: string;
    setIndex: number;
    proofType: ActionProofMediaType;
    proofRef: string;
    hashtag: string;
  }) => { ok: boolean; reason?: string; waitSecondsRemaining?: number };
  onLogStructuredWorkout: (
    payload: StructuredWorkoutPayload,
    coords: { x: number; y: number }
  ) => void;
  onAddFood: (entry: Omit<FoodEntry, 'id' | 'timestamp'>, coords: { x: number; y: number }) => void;
  onAddFoodBatch?: (
    entries: Omit<FoodEntry, 'id' | 'timestamp'>[],
    coords: { x: number; y: number }
  ) => void;
  onRemoveFood: (id: string) => void;
  onClearTodayFood: (dateKey?: string) => void;
  onPlayScanSound: () => void;
  onPlayErrorSound: () => void;
  onConfirmMediaPermission?: (kind: 'camera' | 'mic') => void;
  driveAutoSyncActive?: boolean;
}

const FEELING_OPTIONS: { id: WorkoutFeeling; label: string; hint: string }[] = [
  { id: 'easy', label: 'Лёгкая', hint: 'Есть запас' },
  { id: 'solid', label: 'Рабочая', hint: 'В точку' },
  { id: 'hard', label: 'Тяжёлая', hint: 'На пределе' },
  { id: 'exhausted', label: 'Выжат', hint: 'Нужен разгруз' },
];

interface WeightChartPoint {
  date: string;
  weightKg: number | null;
  projectedKg: number | null;
  calories?: number;
  note?: string;
}

interface WorkoutFormDraft {
  minutes: string;
  actualSummary: string;
  missedDetails: string;
  feeling: WorkoutFeeling;
  proofText: string;
}

const DEFAULT_WORKOUT_DRAFT: WorkoutFormDraft = {
  minutes: '',
  actualSummary: '',
  missedDetails: '',
  feeling: 'solid',
  proofText: '',
};

const ZERO_CAL_DRINK_RE =
  /(вод[аыу]|минералк|чай без сахара|ч[её]рный чай|зел[её]ный чай|эспрессо|американо без молока|ч[её]рный кофе)/i;

function formatNutritionErrorMessage(status: number, rawMessage: string): string {
  const trimmed = rawMessage.trim();
  if (trimmed && !trimmed.startsWith('{') && !trimmed.startsWith('[') && !trimmed.startsWith('<')) {
    return trimmed;
  }
  if (status === 503) {
    return 'Сервер ИИ сейчас перегружен (503). Каскад резервных моделей тоже занят — повторите через 15–30 секунд или выберите пресет ниже.';
  }
  if (status === 429) {
    return 'Достигнут временный лимит бесплатного API (429). Подождите 20–40 секунд и повторите запрос.';
  }
  if (status === 504 || status === 408) {
    return 'Превышено время ожидания ответа от ИИ. Проверьте интернет и повторите.';
  }
  if (status === 401 || status === 403) {
    return 'Ключ API отклонён сервером (401/403). Проверьте настройки API-ключа.';
  }
  return 'Не удалось распознать питание (временный сбой ответа). Запись с 0 ккал не создана — повторите запрос или выберите пресет.';
}

function extractValidNutritionEntries(
  data: Record<string, unknown>,
  targetDateKey: string
): Omit<FoodEntry, 'id' | 'timestamp'>[] {
  const rawList: unknown[] = Array.isArray(data.items)
    ? data.items
    : typeof data.name === 'string'
      ? [data]
      : [];

  const entries: Omit<FoodEntry, 'id' | 'timestamp'>[] = [];
  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    if (name.length < 2) continue;
    const grams = Math.max(10, Math.min(3000, Math.round(Number(rec.grams) || 0)));
    const calories = Math.max(0, Math.min(5000, Math.round(Number(rec.calories) || 0)));
    const protein = Math.max(0, Math.min(400, Math.round(Number(rec.protein) || 0)));
    const fat = Math.max(0, Math.min(400, Math.round(Number(rec.fat) || 0)));
    const carbs = Math.max(0, Math.min(600, Math.round(Number(rec.carbs) || 0)));

    if (calories === 0 && protein === 0 && fat === 0 && carbs === 0 && !ZERO_CAL_DRINK_RE.test(name)) {
      continue;
    }

    entries.push({
      name,
      grams: grams >= 10 ? grams : 100,
      calories,
      protein,
      fat,
      carbs,
      isEstimated: typeof rec.isEstimated === 'boolean' ? rec.isEstimated : true,
      coachNote:
        typeof rec.coachNote === 'string' && rec.coachNote.trim().length > 0
          ? rec.coachNote.trim()
          : undefined,
      photoDataUrl: undefined,
      isoDate: targetDateKey,
    });
  }
  return entries;
}

function formatRecordedStamp(iso?: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const TrainerFoodTab: React.FC<TrainerFoodTabProps> = ({
  state,
  onSetSleepHours,
  onSetWeightKg,
  onRecordWeightMeasurement,
  onDeleteWeightPhoto,
  onUpdateBenchmark,
  onUpdateWorkoutProgram,
  onStartWorkoutSession,
  onCancelWorkoutSession,
  onConfirmWorkoutSet,
  onLogStructuredWorkout,
  onAddFood,
  onAddFoodBatch,
  onRemoveFood,
  onClearTodayFood,
  onPlayScanSound,
  onPlayErrorSound,
  onConfirmMediaPermission,
  driveAutoSyncActive = false,
}) => {
  const [isScanningFood, setIsScanningFood] = useState(false);
  const [foodScanStatus, setFoodScanStatus] = useState<string | null>(null);
  const [foodNoteInput, setFoodNoteInput] = useState('');
  const foodAbortRef = useRef<AbortController | null>(null);
  const foodInFlightRef = useRef(false);

  useEffect(() => {
    return () => {
      foodAbortRef.current?.abort();
    };
  }, []);
  const [foodError, setFoodError] = useState<string | null>(null);
  const [lastScannedNote, setLastScannedNote] = useState<string | null>(null);
  const [pendingCameraConfirm, setPendingCameraConfirm] = useState(false);
  const [cameraPermissionError, setCameraPermissionError] = useState<string | null>(null);
  const [sleepManualUnlock, setSleepManualUnlock] = useState(false);
  const [weightPhotoError, setWeightPhotoError] = useState<string | null>(null);
  const [todayDateKey, setTodayDateKey] = useState<string>(() => getLocalDateKey());
  const prevTodayRef = useRef<string>(todayDateKey);
  const [selectedFoodDate, setSelectedFoodDate] = useState<string>(() => getLocalDateKey());
  const [sleepDateKey, setSleepDateKey] = useState<string>(() => getLocalDateKey());

  // Keep today's sleep & food dates in sync across midnight / Safari background-to-foreground resume
  useEffect(() => {
    const syncCalendarDate = () => {
      const nextToday = getLocalDateKey();
      const oldToday = prevTodayRef.current;
      if (nextToday === oldToday) return;
      prevTodayRef.current = nextToday;
      setTodayDateKey(nextToday);
      setSelectedFoodDate((curr) => (curr === oldToday ? nextToday : curr));
      setSleepDateKey((curr) => (curr === oldToday ? nextToday : curr));
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncCalendarDate();
      }
    };
    syncCalendarDate();
    window.addEventListener('focus', syncCalendarDate);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', syncCalendarDate);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  const initialSleepTimes = useMemo(() => {
    const tKey = getLocalDateKey();
    const saved = state.sleepLogByDate?.[tKey] ?? null;
    return inferSleepTimesFromFallback(
      state.sleepByDate?.[tKey] ?? state.owner.sleepHours,
      state.owner.sleepWindow,
      saved
    );
  }, []);

  const [bedtimeInput, setBedtimeInput] = useState<string>(initialSleepTimes.bedtime);
  const [wakeTimeInput, setWakeTimeInput] = useState<string>(initialSleepTimes.wakeTime);
  const [sleepSavedNotice, setSleepSavedNotice] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);
  const foodCameraInputRef = useRef<HTMLInputElement | null>(null);
  const foodGalleryInputRef = useRef<HTMLInputElement | null>(null);

  // Reset manual sleep edit unlock whenever the user switches to another date
  useEffect(() => {
    setSleepManualUnlock(false);
  }, [sleepDateKey]);

  // Sync bedtime/wakeTime inputs when user changes sleep date or external restore updates sleepLogByDate
  useEffect(() => {
    const savedForDate = state.sleepLogByDate?.[sleepDateKey] ?? null;
    if (savedForDate) {
      setBedtimeInput(savedForDate.bedtime);
      setWakeTimeInput(savedForDate.wakeTime);
      return;
    }
    const hoursForDate = state.sleepByDate?.[sleepDateKey];
    if (typeof hoursForDate === 'number' && Number.isFinite(hoursForDate) && hoursForDate > 0) {
      const inferred = inferSleepTimesFromFallback(
        hoursForDate,
        sleepDateKey === todayDateKey ? state.owner.sleepWindow : undefined,
        null
      );
      setBedtimeInput(inferred.bedtime);
      setWakeTimeInput(inferred.wakeTime);
    }
  }, [sleepDateKey, state.sleepLogByDate, state.sleepByDate, state.owner.sleepWindow, todayDateKey]);

  // Weight & progress photo states
  const [weightNote, setWeightNote] = useState('');
  const [pendingWeightPhoto, setPendingWeightPhoto] = useState<string | undefined>(undefined);
  const [isProcessingWeightPhoto, setIsProcessingWeightPhoto] = useState(false);
  const [previewProgressPhotoId, setPreviewProgressPhotoId] = useState<string | null>(null);
  const weightPhotoInputRef = useRef<HTMLInputElement | null>(null);

  // Benchmark Proof-of-Action states
  const [activeBenchmarkField, setActiveBenchmarkField] = useState<BenchmarkField | null>(null);
  const [benchmarkProof, setBenchmarkProof] = useState('');

  // Personal Trainer Program Editor & Structured Logger
  const [editingDayId, setEditingDayId] = useState<string | null>(null);
  const [dayDraftExercises, setDayDraftExercises] = useState<WorkoutExercisePlan[]>([]);
  const [newExName, setNewExName] = useState('');
  const [newExSets, setNewExSets] = useState('');
  const [newExReps, setNewExReps] = useState('');
  const [newExEquip, setNewExEquip] = useState('');

  const [workoutDrafts, setWorkoutDrafts] = useState<Record<string, WorkoutFormDraft>>({});
  const [activeSetPrompt, setActiveSetPrompt] = useState<{
    programId: string;
    exerciseId: string;
    exerciseName: string;
    setIndex: number;
  } | null>(null);
  const [setProofType, setSetProofType] = useState<ActionProofMediaType>('link');
  const [setProofRef, setSetProofRef] = useState('');
  const [setProofNotice, setSetProofNotice] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [workoutTimerNowMs, setWorkoutTimerNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!state.activeWorkoutSession?.startedAt) return;
    setWorkoutTimerNowMs(Date.now());
    const id = window.setInterval(() => {
      setWorkoutTimerNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [state.activeWorkoutSession?.startedAt]);

  const formatElapsedClock = (totalSeconds: number): string => {
    const safe = Math.max(0, Math.floor(totalSeconds));
    const hrs = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    const secs = safe % 60;
    if (hrs > 0) {
      return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const targets = calculateNutritionTargets(
    state.owner.weightKg,
    state.owner.heightCm,
    state.owner.age
  );
  const sleepCalc = useMemo(
    () => calculateSleepDuration(bedtimeInput, wakeTimeInput),
    [bedtimeInput, wakeTimeInput]
  );
  const sleepInfo = getSleepMultiplier(state.owner.sleepHours);
  const previewSleepInfo = useMemo(
    () => getSleepMultiplier(sleepCalc.valid ? sleepCalc.hours : state.owner.sleepHours),
    [sleepCalc.valid, sleepCalc.hours, state.owner.sleepHours]
  );
  const savedSleepForSelectedDate = state.sleepLogByDate?.[sleepDateKey] ?? null;
  const savedHoursForSelectedDate = state.sleepByDate?.[sleepDateKey];
  const isSleepCommittedForCurrentInputs = Boolean(
    !sleepManualUnlock &&
      sleepCalc.valid &&
      ((savedSleepForSelectedDate &&
        savedSleepForSelectedDate.bedtime === sleepCalc.bedtime &&
        savedSleepForSelectedDate.wakeTime === sleepCalc.wakeTime &&
        Math.abs(savedSleepForSelectedDate.hours - sleepCalc.hours) < 0.05) ||
        (!savedSleepForSelectedDate &&
          typeof savedHoursForSelectedDate === 'number' &&
          Number.isFinite(savedHoursForSelectedDate) &&
          savedHoursForSelectedDate > 0 &&
          Math.abs(savedHoursForSelectedDate - sleepCalc.hours) < 0.05))
  );

  const handleOpenFoodCamera = () => {
    setCameraPermissionError(null);
    if (state.mediaPermissions?.cameraConfirmed) {
      try {
        foodCameraInputRef.current?.click();
      } catch (err) {
        onPlayErrorSound();
        setCameraPermissionError(formatMediaPermissionError('camera', err));
      }
      return;
    }
    setPendingCameraConfirm(true);
  };

  const handleConfirmAndOpenFoodCamera = () => {
    setPendingCameraConfirm(false);
    setCameraPermissionError(null);
    onConfirmMediaPermission?.('camera');
    try {
      foodCameraInputRef.current?.click();
    } catch (err) {
      onPlayErrorSound();
      setCameraPermissionError(formatMediaPermissionError('camera', err));
    }
  };

  const availableFoodDates = useMemo(() => {
    const dateSet = new Set<string>([todayDateKey]);
    for (const item of state.foodLog) {
      const dk = resolveFoodEntryDateKey(item);
      if (dk) {
        dateSet.add(dk);
      }
    }
    return Array.from(dateSet).sort((a, b) => b.localeCompare(a)).slice(0, 14);
  }, [state.foodLog, todayDateKey]);

  const activeFoodDate = availableFoodDates.includes(selectedFoodDate)
    ? selectedFoodDate
    : todayDateKey;
  const isViewingTodayFood = activeFoodDate === todayDateKey;

  const dayFoodLog = useMemo(
    () => state.foodLog.filter((item) => resolveFoodEntryDateKey(item) === activeFoodDate),
    [state.foodLog, activeFoodDate]
  );

  const totals = useMemo(
    () =>
      dayFoodLog.reduce(
        (acc, item) => ({
          calories: acc.calories + item.calories,
          protein: acc.protein + item.protein,
          fat: acc.fat + item.fat,
          carbs: acc.carbs + item.carbs,
        }),
        { calories: 0, protein: 0, fat: 0, carbs: 0 }
      ),
    [dayFoodLog]
  );

  // Embedded Nutritionist live analysis
  const nutritionAdvice = useMemo(
    () => analyzeNutritionDay(state, targets, totals),
    [state, targets, totals]
  );

  // Maintenance TDEE (~1.45 * BMR) vs logged foodLog calories -> projected 7-day body mass change
  const maintenanceKcal = Math.round(targets.bmr * 1.45);
  const effectiveTodayKcal = totals.calories > 0 ? totals.calories : maintenanceKcal;
  const dailyCalBalance = totals.calories > 0 ? totals.calories - maintenanceKcal : 0;
  const weeklyProjectedDeltaKg = Number(((dailyCalBalance * 7) / 7700).toFixed(2));
  const projected7dWeight = Number((state.owner.weightKg + weeklyProjectedDeltaKg).toFixed(2));

  const weightChartData: WeightChartPoint[] = useMemo(() => {
    const history =
      state.weightHistory.length > 0
        ? state.weightHistory
        : [
            {
              id: 'wh_base',
              date: state.owner.startDate || '2026-12-18',
              weightKg: state.owner.weightKg,
              caloriesLogged: totals.calories,
              note: 'Точка А',
            },
          ];

    const points: WeightChartPoint[] = history.map((m, idx) => {
      const isLast = idx === history.length - 1;
      return {
        date: m.date,
        weightKg: m.weightKg,
        projectedKg: isLast ? m.weightKg : null,
        calories: isLast && totals.calories > 0 ? totals.calories : m.caloriesLogged,
        note: m.note,
      };
    });

    const lastRecorded = points[points.length - 1];
    if (
      lastRecorded &&
      Math.abs((lastRecorded.weightKg ?? state.owner.weightKg) - state.owner.weightKg) >= 0.05
    ) {
      lastRecorded.projectedKg = null;
      points.push({
        date: 'Сейчас',
        weightKg: state.owner.weightKg,
        projectedKg: state.owner.weightKg,
        calories: effectiveTodayKcal,
        note: 'Текущий вес (не сохранён в историю)',
      });
    }

    points.push({
      date: '+7д (КБЖУ)',
      weightKg: null,
      projectedKg: projected7dWeight,
      calories: effectiveTodayKcal,
      note:
        totals.calories > 0
          ? `Прогноз по foodLog (${totals.calories} ккал/день, баланс ${dailyCalBalance >= 0 ? '+' : ''}${dailyCalBalance} ккал)`
          : 'Добавьте приёмы пищи в foodLog для прогноза массы',
    });

    return points;
  }, [
    state.weightHistory,
    state.owner.weightKg,
    totals.calories,
    effectiveTodayKcal,
    dailyCalBalance,
    projected7dWeight,
  ]);

  const yBounds = useMemo(() => {
    const vals = weightChartData
      .flatMap((p) => [p.weightKg, p.projectedKg])
      .filter((v): v is number => typeof v === 'number');
    const minVal = Math.min(...vals, 74.5);
    const maxVal = Math.max(...vals, 76.5);
    return [Number((minVal - 0.6).toFixed(1)), Number((maxVal + 0.8).toFixed(1))];
  }, [weightChartData]);

  const savedProgressPhotos = useMemo(
    () => [...state.weightHistory].filter((m) => Boolean(m.photoDataUrl)).reverse(),
    [state.weightHistory]
  );

  const calPct = Math.min(100, Math.round((totals.calories / targets.bulkCalories) * 100));
  const proPct = Math.min(100, Math.round((totals.protein / targets.proteinGrams) * 100));
  const pullupPct = Math.min(
    100,
    Math.round((state.benchmarks.pullups / state.benchmarks.pullupsGoal) * 100)
  );

  const weightNoteCheck = validateProofText(weightNote);
  const benchmarkProofEval = evaluateProofEvidence({
    proofText: benchmarkProof,
    minRequiredTier: 'log_timer',
    minLength: MIN_PROOF_LENGTH,
  });
  const benchmarkProofCheck = {
    valid: benchmarkProofEval.meetsRequirement,
    trimmed: benchmarkProof.trim(),
    reason: benchmarkProofEval.rejectionReason,
  };

  const benchmarkLabels: Record<BenchmarkField, string> = {
    pullups: 'Подтягивания (чистые)',
    pushups: 'Отжимания (макс)',
    squats60s: 'Приседания за 60 сек',
  };

  const getWorkoutDraft = (dayId: string): WorkoutFormDraft =>
    workoutDrafts[dayId] ?? DEFAULT_WORKOUT_DRAFT;

  const updateWorkoutDraft = (dayId: string, patch: Partial<WorkoutFormDraft>) => {
    setWorkoutDrafts((prev) => ({
      ...prev,
      [dayId]: { ...(prev[dayId] ?? DEFAULT_WORKOUT_DRAFT), ...patch },
    }));
  };

  const openProgramEditor = (day: WorkoutProgramDay) => {
    setEditingDayId(day.id);
    setDayDraftExercises(day.exercises.map((e) => ({ ...e })));
    setNewExName('');
    setNewExSets('');
    setNewExReps('');
    setNewExEquip('');
  };

  const handleSaveProgramDay = (dayId: string) => {
    const cleaned = dayDraftExercises.filter((e) => e.name.trim().length > 0);
    if (cleaned.length === 0) return;
    onUpdateWorkoutProgram(
      state.workoutProgram.map((d) => (d.id === dayId ? { ...d, exercises: cleaned } : d))
    );
    setEditingDayId(null);
  };

  const handleWeightPhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsProcessingWeightPhoto(true);
    setWeightPhotoError(null);
    try {
      const compressed = await compressImageFile(file, 760, 0.72);
      const safePhoto = sanitizePhotoForStorage(compressed.dataUrl);
      if (safePhoto.dropped || !safePhoto.photoDataUrl) {
        onPlayErrorSound();
        setWeightPhotoError('Фото слишком тяжёлое для синхронизации — замер можно сохранить без фото или выбрать другое изображение.');
        return;
      }
      setPendingWeightPhoto(safePhoto.photoDataUrl);
    } catch (err) {
      onPlayErrorSound();
      setWeightPhotoError(
        err instanceof Error ? err.message : 'Не удалось прочитать фото прогресса.'
      );
    } finally {
      setIsProcessingWeightPhoto(false);
    }
  };

  const handleCancelFoodAnalysis = () => {
    foodAbortRef.current?.abort();
    foodAbortRef.current = null;
    foodInFlightRef.current = false;
    setIsScanningFood(false);
    setFoodScanStatus(null);
  };

  const commitParsedFoodEntries = (
    entries: Omit<FoodEntry, 'id' | 'timestamp'>[],
    dayNote: string | undefined,
    sourceLabel: string
  ) => {
    const sumCal = entries.reduce((s, e) => s + e.calories, 0);
    const sumPro = entries.reduce((s, e) => s + e.protein, 0);
    const sumFat = entries.reduce((s, e) => s + e.fat, 0);
    const sumCarb = entries.reduce((s, e) => s + e.carbs, 0);
    const syncSuffix = driveAutoSyncActive ? ' · отправлено в Drive' : '';
    const summaryPrefix =
      entries.length > 1
        ? `Добавлено ${entries.length} поз. (${sumCal} ккал, Б:${sumPro}г, Ж:${sumFat}г, У:${sumCarb}г)`
        : `${entries[0].name} (${sumCal} ккал, Б:${sumPro}г, Ж:${sumFat}г, У:${sumCarb}г)`;
    setLastScannedNote(
      `${summaryPrefix}${dayNote ? `: ${dayNote}` : ''} · ${sourceLabel}${syncSuffix}`
    );

    const coords = {
      x: window.innerWidth / 2,
      y: window.innerHeight * 0.35,
    };
    if (onAddFoodBatch) {
      onAddFoodBatch(entries, coords);
    } else {
      for (const item of entries) {
        onAddFood(item, coords);
      }
    }
  };

  const handleFoodPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || foodInFlightRef.current || isScanningFood) return;

    foodInFlightRef.current = true;
    setIsScanningFood(true);
    setFoodScanStatus('Сжимаем фото и оцениваем КБЖУ...');
    setFoodError(null);
    setLastScannedNote(null);
    onPlayScanSound();

    foodAbortRef.current?.abort();
    const controller = new AbortController();
    foodAbortRef.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 65_000);

    let requestPayload = '';
    const caption = foodNoteInput.trim();
    try {
      let compressed: Awaited<ReturnType<typeof compressImageFile>> | null =
        await compressImageFile(file, 800, 0.72);
      requestPayload = JSON.stringify({
        imageBase64: compressed.base64,
        mimeType: compressed.mimeType,
        ...(caption ? { caption } : {}),
      });
      // Release raw dataUrl/base64 wrapper early so large image buffers don't linger in memory
      compressed = null;

      setFoodScanStatus(
        caption ? 'Анализ фото с вашей подписью (без весов)...' : 'Анализ фото (каскад моделей)...'
      );

      const response = await fetch('/api/vision/food', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: requestPayload,
        signal: controller.signal,
      });

      const rawText = await response.text();
      let parsedBody: Record<string, unknown> = {};
      if (rawText.trim()) {
        try {
          parsedBody = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsedBody = { error: rawText };
        }
      }

      if (!response.ok) {
        const msg =
          typeof parsedBody.error === 'string' && parsedBody.error.trim().length > 0
            ? parsedBody.error
            : rawText;
        throw new Error(formatNutritionErrorMessage(response.status, msg));
      }

      const entries = extractValidNutritionEntries(parsedBody, activeFoodDate);
      if (entries.length === 0) {
        throw new Error(
          'Не удалось определить состав и калорийность блюда (запись с 0 ккал не создана). Добавьте короткую подпись к фото или запишите текстом.'
        );
      }

      const dayNote =
        typeof parsedBody.dayNote === 'string' && parsedBody.dayNote.trim()
          ? parsedBody.dayNote.trim()
          : entries[0].coachNote;

      commitParsedFoodEntries(entries, dayNote, 'фото очищено из памяти');
      if (caption) {
        setFoodNoteInput('');
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (timedOut) {
          onPlayErrorSound();
          setFoodError(
            'Превышено время ожидания ответа (65 сек). Запись с 0 ккал не создана — повторите запрос или запишите текстом.'
          );
        }
        return;
      }
      onPlayErrorSound();
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const raw = err instanceof Error ? err.message : 'Ошибка анализа фото еды.';
      setFoodError(
        offline
          ? 'Нет подключения к интернету. Запись не создана — проверьте сеть и повторите.'
          : formatNutritionErrorMessage(0, raw)
      );
    } finally {
      window.clearTimeout(timeoutId);
      // Immediately clear serialized base64 image buffer and abort handle from memory
      requestPayload = '';
      if (foodAbortRef.current === controller) {
        foodAbortRef.current = null;
      }
      foodInFlightRef.current = false;
      setIsScanningFood(false);
      setFoodScanStatus(null);
    }
  };

  const handleAnalyzeFoodText = async () => {
    if (foodInFlightRef.current || isScanningFood) return;
    const text = foodNoteInput.trim();
    if (text.length < 2) {
      onPlayErrorSound();
      setFoodError(
        'Напишите, что вы съели или выпили (например: тарелка макарон с 4 говяжьими котлетами, Snickers и кофе с молоком).'
      );
      return;
    }

    foodInFlightRef.current = true;
    setIsScanningFood(true);
    setFoodScanStatus('Оцениваем блюда и напитки по бытовым порциям (без весов)...');
    setFoodError(null);
    setLastScannedNote(null);
    onPlayScanSound();

    foodAbortRef.current?.abort();
    const controller = new AbortController();
    foodAbortRef.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 65_000);

    try {
      const response = await fetch('/api/nutrition/parse-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
        signal: controller.signal,
      });

      const rawText = await response.text();
      let parsedBody: Record<string, unknown> = {};
      if (rawText.trim()) {
        try {
          parsedBody = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsedBody = { error: rawText };
        }
      }

      if (!response.ok) {
        const msg =
          typeof parsedBody.error === 'string' && parsedBody.error.trim().length > 0
            ? parsedBody.error
            : rawText;
        throw new Error(formatNutritionErrorMessage(response.status, msg));
      }

      const entries = extractValidNutritionEntries(parsedBody, activeFoodDate);
      if (entries.length === 0) {
        throw new Error(
          'Не удалось выделить продукты и КБЖУ из текста (запись с 0 ккал не создана). Уточните названия блюд или напитков.'
        );
      }

      const dayNote =
        typeof parsedBody.dayNote === 'string' && parsedBody.dayNote.trim()
          ? parsedBody.dayNote.trim()
          : entries[0].coachNote;

      commitParsedFoodEntries(entries, dayNote, 'оценка по тексту без весов');
      setFoodNoteInput('');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (timedOut) {
          onPlayErrorSound();
          setFoodError(
            'Превышено время ожидания ответа (65 сек). Запись с 0 ккал не создана — повторите запрос.'
          );
        }
        return;
      }
      onPlayErrorSound();
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const raw = err instanceof Error ? err.message : 'Ошибка оценки питания по тексту.';
      setFoodError(
        offline
          ? 'Нет подключения к интернету. Запись не создана — проверьте сеть и повторите.'
          : formatNutritionErrorMessage(0, raw)
      );
    } finally {
      window.clearTimeout(timeoutId);
      if (foodAbortRef.current === controller) {
        foodAbortRef.current = null;
      }
      foodInFlightRef.current = false;
      setIsScanningFood(false);
      setFoodScanStatus(null);
    }
  };

  const latestWorkout = state.workoutHistory[0] ?? null;

  return (
    <div className="space-y-5">
      {/* Sleep Slider + BMR / Lean Bulk Header */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#E6B566]">Тренер и Еда</h2>
            <p className="text-xs text-[#CFE2D7]/75">
              Формула Миффлина — Сан-Жеора · Рост {state.owner.heightCm} см · Возраст {state.owner.age} лет · Данные синхронизированы с блоком «Реальная форма и замеры»
            </p>
          </div>
          <div className="flex items-center gap-2 bg-[#0B2017]/80 border border-[#C88A3B]/30 rounded-lg px-2.5 py-1.5">
            <span className="text-xs text-[#CFE2D7]/75">Вес (кг):</span>
            <button
              type="button"
              onClick={() => onSetWeightKg(Number((state.owner.weightKg - 0.2).toFixed(1)))}
              className="w-8 h-8 rounded bg-[#143528] text-[#F4EFE6]/90 flex items-center justify-center hover:bg-[#1B3F30]"
              aria-label="Уменьшить вес"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono text-sm font-bold text-[#E6B566] tabular-nums w-11 text-center">
              {state.owner.weightKg.toFixed(1)}
            </span>
            <button
              type="button"
              onClick={() => onSetWeightKg(Number((state.owner.weightKg + 0.2).toFixed(1)))}
              className="w-8 h-8 rounded bg-[#143528] text-[#F4EFE6]/90 flex items-center justify-center hover:bg-[#1B3F30]"
              aria-label="Увеличить вес"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* BMR & Bulk KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums">
          <div className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-3">
            <div className="text-[11px] font-sans text-[#CFE2D7]/75">BMR (база покоя)</div>
            <div className="text-lg font-bold text-[#F4EFE6]">{targets.bmr} ккал</div>
          </div>
          <div className="rounded-lg bg-[#0B2017]/80 border border-[#C88A3B]/35 p-3">
            <div className="text-[11px] font-sans text-[#CFE2D7]/75">Цель (сухая масса)</div>
            <div className="text-lg font-bold text-[#E6B566]">~{targets.bulkCalories} ккал</div>
          </div>
          <div className="rounded-lg bg-[#0B2017]/80 border border-emerald-500/35 p-3">
            <div className="text-[11px] font-sans text-[#CFE2D7]/75">Цель белка</div>
            <div className="text-lg font-bold text-emerald-300">{targets.proteinGrams} г</div>
          </div>
          <div className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-3">
            <div className="text-[11px] font-sans text-[#CFE2D7]/75">Ж / У ориентир</div>
            <div className="text-sm font-bold text-[#E6B566] pt-1">
              {targets.fatGrams}г / {targets.carbsGrams}г
            </div>
          </div>
        </div>

        {/* Sleep Tracker by Bedtime & Wake Time (auto-calculates duration across midnight) */}
        <div className="rounded-lg bg-[#0B2017]/80 border border-[#C88A3B]/25 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs sm:text-sm font-semibold text-[#F4EFE6] flex items-center gap-1.5">
              <Moon className="w-4 h-4 text-[#E6B566] shrink-0" />
              <span>Сон по времени отбоя и подъёма</span>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <label htmlFor="sleep-date-input" className="text-[11px] text-[#CFE2D7]/75">
                Дата:
              </label>
              <input
                id="sleep-date-input"
                type="date"
                value={sleepDateKey}
                max={todayDateKey}
                onChange={(e) => {
                  const val = e.target.value;
                  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
                    setSleepDateKey(val);
                    setSleepManualUnlock(false);
                  }
                }}
                className="min-h-[30px] rounded-md bg-[#143528] border border-[#5C4018] px-2 text-xs font-mono text-[#F4EFE6] focus:outline-none focus:border-[#C88A3B]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
            <div className="sm:col-span-4 space-y-1">
              <label
                htmlFor="sleep-bedtime"
                className="text-[11px] font-medium text-[#CFE2D7] flex items-center gap-1"
              >
                <Moon className="w-3.5 h-3.5 text-[#E6B566]" />
                <span>Лёг спать</span>
              </label>
              <input
                id="sleep-bedtime"
                type="time"
                value={bedtimeInput}
                onChange={(e) => setBedtimeInput(e.target.value)}
                className="w-full min-h-[40px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-sm font-mono text-[#F4EFE6] tabular-nums focus:outline-none focus:border-[#C88A3B]"
              />
            </div>

            <div className="sm:col-span-4 space-y-1">
              <label
                htmlFor="sleep-waketime"
                className="text-[11px] font-medium text-[#CFE2D7] flex items-center gap-1"
              >
                <Sun className="w-3.5 h-3.5 text-amber-300" />
                <span>Проснулся</span>
              </label>
              <input
                id="sleep-waketime"
                type="time"
                value={wakeTimeInput}
                onChange={(e) => setWakeTimeInput(e.target.value)}
                className="w-full min-h-[40px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-sm font-mono text-[#F4EFE6] tabular-nums focus:outline-none focus:border-[#C88A3B]"
              />
            </div>

            <div className="sm:col-span-4 rounded-lg bg-[#143528]/85 border border-[#5C4018] px-3 py-2 min-h-[40px] flex flex-col justify-center">
              <div className="text-[10px] text-[#CFE2D7]/75 flex items-center justify-between gap-1">
                <span className="flex items-center gap-1">
                  <Clock className="w-3 h-3 text-[#C88A3B]" />
                  Расчёт сна
                </span>
                {sleepCalc.valid && sleepCalc.crossedMidnight && (
                  <span className="text-[9px] font-mono text-[#E6B566]">через полночь</span>
                )}
              </div>
              {sleepCalc.valid ? (
                <div className="flex items-baseline justify-between gap-1.5 font-mono tabular-nums mt-0.5">
                  <span className="text-sm font-bold text-white">
                    {sleepCalc.formattedDuration}{' '}
                    <span className="text-xs text-[#E6B566]">({sleepCalc.hours.toFixed(1)} ч)</span>
                  </span>
                  <span
                    className={
                      previewSleepInfo.isDebuff
                        ? 'text-xs text-rose-400 font-bold'
                        : 'text-xs text-emerald-300 font-bold'
                    }
                  >
                    {previewSleepInfo.multiplier}×
                  </span>
                </div>
              ) : (
                <div className="text-[11px] text-rose-300 mt-0.5">Проверьте время</div>
              )}
            </div>
          </div>

          {!sleepCalc.valid && sleepCalc.error && (
            <div className="rounded-md bg-amber-950/50 border border-amber-500/45 px-2.5 py-1.5 text-[11px] text-amber-200 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{sleepCalc.error}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between text-[11px] text-[#CFE2D7]/75 gap-2">
            <div className="space-y-0.5">
              <div>
                {sleepCalc.valid ? previewSleepInfo.label : sleepInfo.label} ·{' '}
                <span className="font-mono tabular-nums text-[#CFE2D7]">
                  {sleepCalc.windowLabel}
                </span>
              </div>
              <div className="text-[10px] text-[#CFE2D7]/60 font-mono tabular-nums">
                {savedSleepForSelectedDate
                  ? `Зафиксировано за ${sleepDateKey}: ${savedSleepForSelectedDate.bedtime} → ${savedSleepForSelectedDate.wakeTime} (${savedSleepForSelectedDate.hours.toFixed(1)} ч)${
                      formatRecordedStamp(savedSleepForSelectedDate.recordedAt)
                        ? ` · ${formatRecordedStamp(savedSleepForSelectedDate.recordedAt)}`
                        : ''
                    } · Автосохранено`
                  : typeof savedHoursForSelectedDate === 'number'
                    ? `Сохранено за ${sleepDateKey}: ${savedHoursForSelectedDate.toFixed(1)} ч · Автосохранено`
                    : `Активный сон дня: ${state.owner.sleepHours.toFixed(1)} ч (${state.owner.sleepWindow})`}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isSleepCommittedForCurrentInputs && (
                <button
                  type="button"
                  onClick={() => setSleepManualUnlock(true)}
                  className="btn-3d-navy min-h-[34px] px-2.5 rounded-md text-[11px] text-[#CFE2D7] hover:text-[#E6B566] flex items-center gap-1 whitespace-nowrap"
                >
                  <Edit3 className="w-3 h-3" />
                  <span>Изменить / пересчитать</span>
                </button>
              )}
              <button
                type="button"
                disabled={!sleepCalc.valid || isSleepCommittedForCurrentInputs}
                onClick={() => {
                  if (!sleepCalc.valid || isSleepCommittedForCurrentInputs) return;
                  const saveResult = onSetSleepHours(sleepCalc.hours, true, {
                    bedtime: sleepCalc.bedtime,
                    wakeTime: sleepCalc.wakeTime,
                    dateKey: sleepDateKey,
                  });
                  const committedMeta = getSleepMultiplier(saveResult.hours);
                  if (saveResult.ok) {
                    setSleepManualUnlock(false);
                    setSleepSavedNotice({
                      kind: 'ok',
                      text: `Зафиксировано за ${sleepDateKey}: ${sleepCalc.bedtime} → ${sleepCalc.wakeTime} (${saveResult.hours.toFixed(1)} ч · ${committedMeta.multiplier}×) · сохранено в IndexedDB`,
                    });
                  } else {
                    setSleepSavedNotice({
                      kind: 'err',
                      text:
                        saveResult.error ??
                        `Сон ${saveResult.hours.toFixed(1)} ч обновлён в текущей сессии, но не удалось записать в IndexedDB.`,
                    });
                  }
                  window.setTimeout(() => {
                    setSleepSavedNotice(null);
                  }, 4500);
                }}
                className={
                  isSleepCommittedForCurrentInputs
                    ? 'min-h-[34px] px-3.5 rounded-md text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap bg-[#143528] border border-[#5C4018] text-[#CFE2D7]/75 cursor-not-allowed'
                    : 'btn-3d-gold min-h-[34px] px-3.5 rounded-md text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed'
                }
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>
                  {isSleepCommittedForCurrentInputs
                    ? `Сон зафиксирован (${sleepCalc.hours.toFixed(1)} ч)`
                    : sleepCalc.valid
                      ? `Зафиксировать сон (${sleepCalc.hours.toFixed(1)} ч)`
                      : 'Зафиксировать сон'}
                </span>
              </button>
            </div>
          </div>
          {sleepSavedNotice && (
            <div
              className={
                sleepSavedNotice.kind === 'ok'
                  ? 'rounded-md bg-emerald-950/50 border border-emerald-500/45 px-2.5 py-1.5 text-[11px] text-emerald-200'
                  : 'rounded-md bg-rose-950/60 border border-rose-500/50 px-2.5 py-1.5 text-[11px] text-rose-200'
              }
            >
              {sleepSavedNotice.text}
            </div>
          )}
        </div>
      </div>

      {/* Recharts Weight Progress Chart + Optional Progress Photo Upload & Gallery */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
        <div className="space-y-3">
          <div>
            <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
              <Scale className="w-5 h-5 text-[#C88A3B]" />
              Замеры веса, фото прогресса и прогноз КБЖУ
            </h3>
            <p className="text-xs text-[#CFE2D7]/75">
              К каждому замеру можно прикрепить реальное фото прогресса — оно сразу появится в центральном блоке «Реальная форма и замеры»
            </p>
          </div>

          {/* Proof-gated weight measurement + optional progress photo */}
          <div className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-3 space-y-2.5">
            <input
              ref={weightPhotoInputRef}
              type="file"
              accept="image/*"
              onChange={handleWeightPhotoSelected}
              className="hidden"
            />
            {weightPhotoError && (
              <div className="rounded-md bg-rose-950/60 border border-rose-500/45 px-2.5 py-1.5 text-[11px] text-rose-200 flex items-center justify-between gap-2">
                <span>{weightPhotoError}</span>
                <button
                  type="button"
                  onClick={() => setWeightPhotoError(null)}
                  className="text-rose-300 hover:text-white shrink-0 font-bold"
                  aria-label="Скрыть ошибку фото замера"
                >
                  ✕
                </button>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={weightNote}
                onChange={(e) => setWeightNote(e.target.value)}
                placeholder={`Условия замера: натощак, время, самочувствие (мин. ${MIN_PROOF_LENGTH} симв.)`}
                className="flex-1 min-h-[42px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                aria-label="Условия замера веса"
              />
              <button
                type="button"
                disabled={isProcessingWeightPhoto}
                onClick={() => weightPhotoInputRef.current?.click()}
                className="btn-3d-navy min-h-[42px] px-3 rounded-lg text-xs text-[#F4EFE6]/90 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {isProcessingWeightPhoto ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ImagePlus className="w-4 h-4 text-[#C88A3B]" />
                )}
                <span>{pendingWeightPhoto ? 'Фото готово' : '+ Фото прогресса'}</span>
              </button>
              <button
                type="button"
                disabled={!weightNoteCheck.valid}
                onClick={(e) => {
                  if (!weightNoteCheck.valid) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  onRecordWeightMeasurement(
                    state.owner.weightKg,
                    totals.calories,
                    weightNoteCheck.trimmed,
                    pendingWeightPhoto,
                    {
                      x: r.left + r.width / 2,
                      y: r.top,
                    }
                  );
                  setWeightNote('');
                  setPendingWeightPhoto(undefined);
                }}
                className="btn-3d-gold min-h-[42px] px-4 rounded-lg text-xs whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
              >
                Зафиксировать ({state.owner.weightKg.toFixed(1)} кг)
              </button>
            </div>

            {pendingWeightPhoto && (
              <div className="flex items-center gap-2.5 rounded-md bg-[#143528]/85 border border-emerald-500/40 px-2.5 py-2">
                <img
                  src={pendingWeightPhoto}
                  alt="Предпросмотр фото прогресса"
                  className="w-12 h-12 rounded object-cover border border-emerald-400/50"
                />
                <div className="text-xs text-emerald-200 flex-1">
                  Фото прогресса прикреплено к этому замеру.
                </div>
                <button
                  type="button"
                  onClick={() => setPendingWeightPhoto(undefined)}
                  className="text-xs text-[#CFE2D7]/75 hover:text-rose-300"
                >
                  Убрать
                </button>
              </div>
            )}

            {!weightNoteCheck.valid && (
              <div className="text-[11px] text-amber-300/90 flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{weightNoteCheck.reason} — укажите контекст взвешивания</span>
              </div>
            )}
          </div>
        </div>

        {/* Summary Metrics Strip */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-[#CFE2D7]">
          <span>
            Замеров: <strong className="text-white">{state.weightHistory.length}</strong>
          </span>
          <span className="text-[#CFE2D7]/50">·</span>
          <span>
            Поддержка TDEE: <strong className="text-[#F4EFE6]/90">{maintenanceKcal} ккал</strong>
          </span>
          <span className="text-[#CFE2D7]/50">·</span>
          <span>
            Баланс foodLog:{' '}
            <strong
              className={
                totals.calories === 0
                  ? 'text-[#CFE2D7]/75'
                  : dailyCalBalance >= 0
                    ? 'text-emerald-300'
                    : 'text-rose-300'
              }
            >
              {totals.calories === 0
                ? 'нет записей'
                : `${dailyCalBalance >= 0 ? '+' : ''}${dailyCalBalance} ккал`}
            </strong>
          </span>
          <span className="text-[#CFE2D7]/50">·</span>
          <span>
            Прогноз +7д:{' '}
            <strong className="text-emerald-300">
              {projected7dWeight.toFixed(2)} кг ({weeklyProjectedDeltaKg >= 0 ? '+' : ''}
              {weeklyProjectedDeltaKg.toFixed(2)} кг)
            </strong>
          </span>
        </div>

        {/* Responsive Recharts Container */}
        <div className="w-full h-56 sm:h-64 rounded-lg bg-[#081711] border border-[#C88A3B]/25 p-2 sm:p-3">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={weightChartData}
              margin={{ top: 10, right: 16, left: -12, bottom: 2 }}
            >
              <defs>
                <linearGradient id="weightGoldFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#C88A3B" stopOpacity={0.38} />
                  <stop offset="95%" stopColor="#C88A3B" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid
                strokeDasharray="3 4"
                stroke="rgba(148,163,184,0.14)"
                vertical={false}
              />
              <XAxis
                dataKey="date"
                stroke="#CFE2D7"
                tick={{ fill: '#CFE2D7', fontSize: 11, fontFamily: 'Manrope, sans-serif' }}
                tickLine={false}
                axisLine={{ stroke: 'rgba(212,175,55,0.25)' }}
              />
              <YAxis
                domain={yBounds}
                stroke="#CFE2D7"
                tick={{ fill: '#CFE2D7', fontSize: 11, fontFamily: 'Manrope, sans-serif' }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v: number) => `${v.toFixed(1)}`}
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
                formatter={(value: unknown, name: unknown) => {
                  if (typeof value !== 'number') return ['—', String(name)];
                  const label = name === 'weightKg' ? 'Факт. вес' : 'Прогноз (foodLog)';
                  return [`${value.toFixed(2)} кг`, label];
                }}
                labelFormatter={(label, payload) => {
                  const pt = payload?.[0]?.payload as WeightChartPoint | undefined;
                  const kcalText = pt?.calories ? ` · ${pt.calories} ккал` : '';
                  const noteText = pt?.note ? ` — ${pt.note}` : '';
                  return `${label}${kcalText}${noteText}`;
                }}
              />
              <ReferenceLine y={75.3} stroke="rgba(148,163,184,0.35)" strokeDasharray="2 4" />
              <Area
                type="monotone"
                dataKey="weightKg"
                name="weightKg"
                stroke="#E6B566"
                strokeWidth={2.5}
                fill="url(#weightGoldFill)"
                connectNulls={false}
                dot={{ r: 4, fill: '#E6B566', stroke: '#0B2017', strokeWidth: 2 }}
                activeDot={{ r: 6, fill: '#E6B566', stroke: '#ffffff', strokeWidth: 1.5 }}
              />
              <Line
                type="monotone"
                dataKey="projectedKg"
                name="projectedKg"
                stroke="#34d399"
                strokeWidth={2.5}
                strokeDasharray="6 4"
                connectNulls
                dot={{ r: 4, fill: '#34d399', stroke: '#0B2017', strokeWidth: 2 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>

        {/* Saved Progress Photos Gallery */}
        {savedProgressPhotos.length > 0 && (
          <div className="space-y-2 pt-1">
            <div className="text-xs font-semibold text-[#F4EFE6]/90 flex items-center gap-1.5">
              <Camera className="w-3.5 h-3.5 text-emerald-400" />
              <span>Сохранённые фото прогресса ({savedProgressPhotos.length})</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {savedProgressPhotos.map((m) => (
                <div
                  key={m.id}
                  className="rounded-lg bg-[#0B2017]/85 border border-[#5C4018] overflow-hidden flex flex-col"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewProgressPhotoId((cur) => (cur === m.id ? null : m.id))
                    }
                    className="relative aspect-[3/4] w-full overflow-hidden bg-[#081711]"
                  >
                    <img
                      src={m.photoDataUrl}
                      alt={`Замер ${m.date}`}
                      className="w-full h-full object-cover"
                    />
                  </button>
                  <div className="p-2 flex items-center justify-between gap-1 text-[11px] font-mono">
                    <span className="text-[#E6B566] truncate">
                      {m.date} · {m.weightKg.toFixed(1)}кг
                    </span>
                    <button
                      type="button"
                      onClick={() => onDeleteWeightPhoto(m.id)}
                      className="text-[#CFE2D7]/75 hover:text-rose-300"
                      aria-label={`Удалить фото замера ${m.date}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {previewProgressPhotoId && (() => {
              const target = savedProgressPhotos.find((m) => m.id === previewProgressPhotoId);
              if (!target?.photoDataUrl) return null;
              return (
                <div className="rounded-lg bg-[#0B2017] border border-emerald-400/50 p-3 flex flex-col sm:flex-row gap-3 items-start">
                  <img
                    src={target.photoDataUrl}
                    alt={`Увеличенное фото ${target.date}`}
                    className="w-full sm:w-44 rounded-lg object-cover border border-[#5C4018]"
                  />
                  <div className="space-y-1 text-xs flex-1">
                    <div className="font-mono font-bold text-emerald-300">
                      {target.date} · {target.weightKg.toFixed(1)} кг
                      {target.caloriesLogged ? ` · ${target.caloriesLogged} ккал` : ''}
                    </div>
                    <p className="text-[#CFE2D7] leading-relaxed">{target.note}</p>
                    <button
                      type="button"
                      onClick={() => setPreviewProgressPhotoId(null)}
                      className="text-[#CFE2D7]/75 hover:text-white underline pt-1"
                    >
                      Скрыть просмотр
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        )}
      </div>

      {/* Embedded «Личный тренер» Module (Benchmarks + Editable Program + Plan vs Fact + Next-Session Recommendation) */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="font-display text-2xl font-bold text-[#E6B566] flex items-center gap-2">
              <Dumbbell className="w-5 h-5 text-[#C88A3B]" />
              Личный тренер · Программа, факт и недоделки
            </h3>
            <p className="text-xs text-[#CFE2D7]/75">
              Прогрессия 0 → 5 чистых подтягиваний (турник/резинки/негативы) + отжимания/приседания/маршрут 3 км · План можно редактировать под себя
            </p>
          </div>
        </div>

        {/* Latest Coach Recommendation Banner */}
        {latestWorkout ? (
          <div className="rounded-lg bg-emerald-950/30 border border-emerald-500/40 p-3.5 space-y-1.5">
            <div className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
              <ClipboardCheck className="w-4 h-4 shrink-0" />
              <span>Рекомендация тренера после последней сессии ({latestWorkout.timestamp})</span>
            </div>
            <p className="text-xs sm:text-sm text-[#F4EFE6] leading-relaxed">
              {latestWorkout.coachRecommendation}
            </p>
            {latestWorkout.missedDetails && (
              <div className="text-[11px] text-amber-300">
                Зафиксированная недоделка: {latestWorkout.missedDetails}
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-lg bg-[#0B2017]/80 border border-[#C88A3B]/30 p-3 text-xs text-[#CFE2D7] leading-relaxed">
            <span className="text-[#E6B566] font-semibold">Ориентир тренера на старт: </span>
            при 0 подтягиваний главный рычаг — 4×4 медленных негативных спуска (5 сек) + подтягивания с резинкой №5. Заполните «План vs Факт» ниже, чтобы получить персональную правку на следующую тренировку.
          </div>
        )}

        {/* Benchmarks 3-card row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {/* Pullups 0/5 */}
          <div className="rounded-lg bg-[#0B2017]/85 border border-[#C88A3B]/40 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#E6B566]">Подтягивания</span>
              <span className="font-mono font-bold text-white tabular-nums">
                {state.benchmarks.pullups} / {state.benchmarks.pullupsGoal}
              </span>
            </div>
            <div className="h-2 rounded-sm bg-[#0B2017] border border-[#5C4018] overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#5C4018] to-[#E6B566] transition-all"
                style={{ width: `${pullupPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  onUpdateBenchmark('pullups', -1, '', { x: r.left, y: r.top });
                }}
                className="btn-3d-navy min-h-[40px] flex-1 rounded-md flex items-center justify-center"
                aria-label="Уменьшить подтягивания"
              >
                <Minus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveBenchmarkField((prev) => (prev === 'pullups' ? null : 'pullups'));
                  setBenchmarkProof('');
                }}
                className="btn-3d-gold min-h-[40px] flex-1 rounded-md flex items-center justify-center text-xs"
              >
                +1 рекорд
              </button>
            </div>
          </div>

          {/* Pushups */}
          <div className="rounded-lg bg-[#0B2017]/85 border border-[#5C4018] p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#F4EFE6]/90">Отжимания (макс)</span>
              <span className="font-mono font-bold text-emerald-300 tabular-nums">
                {state.benchmarks.pushups}
              </span>
            </div>
            <div className="text-[11px] text-[#CFE2D7]/75">Старт Точки А: 8 раз</div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  onUpdateBenchmark('pushups', -1, '', { x: r.left, y: r.top });
                }}
                className="btn-3d-navy min-h-[40px] flex-1 rounded-md flex items-center justify-center"
                aria-label="Уменьшить отжимания"
              >
                <Minus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveBenchmarkField((prev) => (prev === 'pushups' ? null : 'pushups'));
                  setBenchmarkProof('');
                }}
                className="btn-3d-navy min-h-[40px] flex-1 rounded-md text-[#E6B566] text-xs font-semibold"
              >
                +1 рекорд
              </button>
            </div>
          </div>

          {/* Squats 60s */}
          <div className="rounded-lg bg-[#0B2017]/85 border border-[#5C4018] p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#F4EFE6]/90">Приседания / 60с</span>
              <span className="font-mono font-bold text-[#E6B566] tabular-nums">
                {state.benchmarks.squats60s}
              </span>
            </div>
            <div className="text-[11px] text-[#CFE2D7]/75">Старт Точки А: 25 за 60 сек</div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  onUpdateBenchmark('squats60s', -1, '', { x: r.left, y: r.top });
                }}
                className="btn-3d-navy min-h-[40px] flex-1 rounded-md flex items-center justify-center"
                aria-label="Уменьшить приседания"
              >
                <Minus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveBenchmarkField((prev) => (prev === 'squats60s' ? null : 'squats60s'));
                  setBenchmarkProof('');
                }}
                className="btn-3d-navy min-h-[40px] flex-1 rounded-md text-[#E6B566] text-xs font-semibold"
              >
                +1 рекорд
              </button>
            </div>
          </div>
        </div>

        {/* Inline Proof Confirmation for Benchmark +1 */}
        {activeBenchmarkField && (
          <div className="rounded-lg bg-[#0B2017]/90 border border-[#C88A3B]/45 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[#E6B566]">
                Подтверждение нового рекорда: {benchmarkLabels[activeBenchmarkField]} (→{' '}
                {state.benchmarks[activeBenchmarkField] + 1})
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveBenchmarkField(null);
                  setBenchmarkProof('');
                }}
                className="text-xs text-[#CFE2D7]/75 hover:text-[#F4EFE6]"
              >
                Отмена
              </button>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={benchmarkProof}
                onChange={(e) => setBenchmarkProof(e.target.value)}
                placeholder={`Опишите технику и подход (напр.: чистый хват, подбородок выше перекладины, мин. ${MIN_PROOF_LENGTH} симв.)`}
                className="flex-1 min-h-[42px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
              />
              <button
                type="button"
                disabled={!benchmarkProofCheck.valid}
                onClick={(e) => {
                  if (!benchmarkProofCheck.valid) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  onUpdateBenchmark(activeBenchmarkField, 1, benchmarkProofCheck.trimmed, {
                    x: r.left + r.width / 2,
                    y: r.top,
                  });
                  setBenchmarkProof('');
                  setActiveBenchmarkField(null);
                }}
                className="btn-3d-gold min-h-[42px] px-4 rounded-lg text-xs whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
              >
                Подтвердить +1 (+XP)
              </button>
            </div>
            {!benchmarkProofCheck.valid && (
              <div className="text-[11px] text-amber-300/90 flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{benchmarkProofCheck.reason}</span>
              </div>
            )}
          </div>
        )}

        {/* Editable Program Days + Plan vs Fact Workout Logger */}
        <div className="space-y-4">
          {state.workoutProgram.map((day) => {
            const isEditing = editingDayId === day.id;
            const draft = getWorkoutDraft(day.id);
            const activeSession =
              state.activeWorkoutSession?.programId === day.id ? state.activeWorkoutSession : null;
            const activeElapsedSec = activeSession
              ? Math.max(0, Math.floor((workoutTimerNowMs - Date.parse(activeSession.startedAt)) / 1000))
              : 0;
            const activeElapsedMin = activeSession ? Math.max(1, Math.round(activeElapsedSec / 60)) : 0;
            const parsedManualMin =
              draft.minutes.trim() === '' ? 0 : Math.max(0, Math.round(Number(draft.minutes) || 0));
            const parsedMin = parsedManualMin > 0 ? parsedManualMin : activeElapsedMin;
            const proofCheck = validateProofText(draft.proofText);
            const actualSummaryValid = draft.actualSummary.trim().length >= 4;

            const autoRes =
              day.category === 'road_3km'
                ? parsedMin > 0
                  ? calculateWalkingAutoC(state.todayWalkingMinutes + parsedMin)
                  : calculateWalkingAutoC(0)
                : calculateFocusAutoC(parsedMin);
            const scorePreview = calculateActionScore(state, day.baseXp, day.category, autoRes.c);
            const setProgress = evaluateWorkoutDayConfirmations(
              day,
              todayDateKey,
              state.workoutSetConfirmations
            );
            const canSubmit =
              setProgress.allConfirmed && parsedMin > 0 && actualSummaryValid && proofCheck.valid;

            const coachPreview =
              parsedMin > 0
                ? buildCoachRecommendation({
                    programDay: day,
                    actualMinutes: parsedMin,
                    missedDetails: draft.missedDetails,
                    feeling: draft.feeling,
                    sleepHours: state.owner.sleepHours,
                    relapseDebuff: state.relapseControl.debuffActive,
                    pullupsBenchmark: state.benchmarks.pullups,
                  })
                : null;

            const missing: string[] = [];
            if (!activeSession && parsedManualMin <= 0) {
              missing.push('нажмите «Начать тренировку» (или укажите фактические минуты > 0)');
            }
            if (!setProgress.allConfirmed) {
              missing.push(
                `подтвердить все подходы (${setProgress.confirmedSets}/${setProgress.totalSets} кубиков: кружочек/видео в Telegram #подход1..#подходN или #треня, пауза ≥${MIN_WORKOUT_SET_INTERVAL_SECONDS}с)`
              );
            }
            if (!actualSummaryValid) missing.push('факт подходов/повторов');
            if (!proofCheck.valid) missing.push(`ощущения/факт (ещё ${proofCheck.remaining} симв.)`);

            return (
              <div
                key={day.id}
                className={`rounded-xl bg-[#0B2017]/80 border p-3.5 sm:p-4 space-y-3 ${
                  activeSession ? 'border-emerald-400/75' : 'border-[#5C4018]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-[11px] text-[#E6B566] font-medium">{day.gear}</div>
                    <h4 className="text-sm sm:text-base font-bold text-[#F4EFE6]">{day.title}</h4>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {!isEditing && onStartWorkoutSession && !activeSession && (
                      <button
                        type="button"
                        onClick={() => onStartWorkoutSession(day)}
                        className="btn-3d-emerald min-h-[36px] px-3 rounded-md text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Начать тренировку</span>
                      </button>
                    )}
                    {!isEditing && activeSession && (
                      <div className="flex items-center gap-1.5">
                        <span className="min-h-[36px] px-2.5 rounded-md bg-emerald-950/75 border border-emerald-400/70 text-emerald-200 font-mono text-xs font-bold tabular-nums flex items-center gap-1.5">
                          <Timer className="w-3.5 h-3.5 animate-pulse" />
                          <span>{formatElapsedClock(activeElapsedSec)}</span>
                        </span>
                        {onCancelWorkoutSession && (
                          <button
                            type="button"
                            onClick={onCancelWorkoutSession}
                            className="min-h-[36px] px-2 rounded-md bg-[#143528] border border-[#5C4018] hover:border-rose-400 text-[11px] text-[#CFE2D7] hover:text-rose-200 flex items-center gap-1"
                            title="Отменить текущий таймер тренировки без начисления XP"
                          >
                            <Square className="w-3 h-3" />
                            <span>Стоп</span>
                          </button>
                        )}
                      </div>
                    )}
                    {!isEditing ? (
                    <button
                      type="button"
                      onClick={() => openProgramEditor(day)}
                      className="btn-3d-navy min-h-[36px] px-2.5 rounded-md text-[11px] text-[#F4EFE6]/90 flex items-center gap-1 whitespace-nowrap"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-[#C88A3B]" />
                      <span>Редактировать план</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingDayId(null)}
                        className="btn-3d-navy min-h-[36px] px-2.5 rounded-md text-[11px] text-[#CFE2D7]"
                      >
                        Отмена
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSaveProgramDay(day.id)}
                        className="btn-3d-gold min-h-[36px] px-3 rounded-md text-[11px]"
                      >
                        Сохранить план
                      </button>
                    </div>
                  )}
                  </div>
                </div>

                {activeSession && !isEditing && (
                  <div className="rounded-lg bg-emerald-950/40 border border-emerald-500/45 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-emerald-100">
                    <span>
                      Тренировка идёт с{' '}
                      <strong className="font-mono">
                        {new Date(activeSession.startedAt).toLocaleTimeString('ru-RU', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </strong>{' '}
                      · Факт: <strong className="font-mono">{formatElapsedClock(activeElapsedSec)}</strong> ({activeElapsedMin} мин)
                    </span>
                    <span className="font-mono text-emerald-300">
                      Шли кружочки в бот: #подход1..#подходN или #треня (в любом порядке с тегом)
                    </span>
                  </div>
                )}

                {/* Plan Exercise List with Strict Set Confirmation Cubes OR Inline Editor */}
                {!isEditing ? (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="text-[#CFE2D7]/80">
                        Подтверждение подходов (кружочек/видео в Telegram{' '}
                        <code className="font-mono text-[#E6B566]">#подход1..#подходN</code> или{' '}
                        <code className="font-mono text-[#E6B566]">#треня</code>, пауза ≥ {MIN_WORKOUT_SET_INTERVAL_SECONDS}с):
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded font-mono font-bold tabular-nums border ${
                          setProgress.allConfirmed
                            ? 'bg-emerald-950/60 border-emerald-400/70 text-emerald-200'
                            : 'bg-amber-950/50 border-amber-500/50 text-amber-200'
                        }`}
                      >
                        Подходы: {setProgress.confirmedSets}/{setProgress.totalSets}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      {day.exercises.map((ex) => {
                        const exProg = setProgress.byExercise[ex.id];
                        const setCount = exProg?.targetCount ?? 3;
                        const confirmedMap = exProg?.confirmedMap ?? {};
                        return (
                          <div
                            key={ex.id}
                            className="rounded-md bg-[#143528]/70 border border-[#5C4018] px-2.5 py-2 space-y-2"
                          >
                            <div>
                              <div className="font-semibold text-[#F4EFE6]">{ex.name}</div>
                              <div className="font-mono text-[11px] text-[#E6B566] tabular-nums">
                                {ex.targetSets} × {ex.targetReps} ·{' '}
                                <span className="font-sans text-[#CFE2D7]/75">{ex.equipment}</span>
                              </div>
                            </div>

                            {/* Set Confirmation Cubes */}
                            <div className="flex flex-wrap items-center gap-1.5">
                              {Array.from({ length: setCount }, (_, idx) => {
                                const setIndex = idx + 1;
                                const conf = confirmedMap[setIndex];
                                const tag = formatSetHashtag(setIndex);
                                const isSelected =
                                  activeSetPrompt?.programId === day.id &&
                                  activeSetPrompt?.exerciseId === ex.id &&
                                  activeSetPrompt?.setIndex === setIndex;
                                return (
                                  <button
                                    key={`${ex.id}_set_${setIndex}`}
                                    type="button"
                                    onClick={() => {
                                      setSetProofNotice(null);
                                      if (conf) {
                                        setSetProofNotice({
                                          kind: 'ok',
                                          text: `${ex.name} ${tag} подтверждён (${conf.proofType} · ${new Date(conf.timestamp).toLocaleTimeString('ru-RU')})`,
                                        });
                                        return;
                                      }
                                      setActiveSetPrompt(
                                        isSelected
                                          ? null
                                          : {
                                              programId: day.id,
                                              exerciseId: ex.id,
                                              exerciseName: ex.name,
                                              setIndex,
                                            }
                                      );
                                      setSetProofRef('');
                                    }}
                                    title={
                                      conf
                                        ? `Подтверждён ${tag} (${conf.proofType}, ${new Date(conf.timestamp).toLocaleTimeString('ru-RU')})`
                                        : `Подход ${tag} не подтверждён — нажмите для инструкции Telegram / ссылки`
                                    }
                                    className={`min-w-[44px] h-7 px-1.5 rounded border font-mono text-[10px] font-bold flex items-center justify-center gap-1 transition-colors ${
                                      conf
                                        ? 'bg-emerald-500/85 border-emerald-300 text-[#081711]'
                                        : isSelected
                                          ? 'bg-amber-950/70 border-[#E6B566] text-[#E6B566]'
                                          : 'bg-[#081711] border-[#5C4018] text-[#CFE2D7]/70 hover:border-amber-400'
                                    }`}
                                  >
                                    <span>{conf ? '✓' : '□'}</span>
                                    <span>{tag}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Inline Set Proof Panel (shows Telegram hashtag + link/proof confirmation with 45s check) */}
                    {activeSetPrompt && activeSetPrompt.programId === day.id && (
                      <div className="rounded-lg bg-[#081711]/95 border border-amber-500/55 p-3 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div className="font-semibold text-amber-200">
                            Подтверждение подхода {formatSetHashtag(activeSetPrompt.setIndex)} ·{' '}
                            {activeSetPrompt.exerciseName}
                          </div>
                          <button
                            type="button"
                            onClick={() => setActiveSetPrompt(null)}
                            className="text-[#CFE2D7]/70 hover:text-white"
                            aria-label="Закрыть панель подтверждения подхода"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <p className="text-[11px] text-[#CFE2D7]/85 leading-snug">
                          Пустой клик не засчитывает подход. Отправьте кружочек/видео в Telegram-бот с тегом{' '}
                          <code className="font-mono text-[#E6B566]">
                            {formatSetHashtag(activeSetPrompt.setIndex)}
                          </code>{' '}
                          (или прикрепите ссылку на видео/фото подхода ниже). Между подходами проверяется интервал минимум{' '}
                          <strong className="text-[#E6B566]">{MIN_WORKOUT_SET_INTERVAL_SECONDS} сек</strong>.
                        </p>
                        {onConfirmWorkoutSet && (
                          <div className="flex flex-col sm:flex-row gap-1.5">
                            <select
                              value={setProofType}
                              onChange={(e) =>
                                setSetProofType(e.target.value as ActionProofMediaType)
                              }
                              className="min-h-[36px] rounded bg-[#143528] border border-[#5C4018] px-2 text-xs text-[#F4EFE6]"
                              aria-label="Тип доказательства подхода"
                            >
                              <option value="link">Ссылка (видео/фото)</option>
                              <option value="video_note">Кружочек (TG ref)</option>
                              <option value="video">Видео (TG ref)</option>
                              <option value="photo">Фото (TG ref)</option>
                            </select>
                            <input
                              type="text"
                              value={setProofRef}
                              onChange={(e) => setSetProofRef(e.target.value)}
                              placeholder={
                                setProofType === 'link'
                                  ? 'https://... (ссылка на видео/фото подхода)'
                                  : 'ID сообщения Telegram (напр. tg_12345) или ссылка'
                              }
                              className="flex-1 min-h-[36px] rounded bg-[#143528] border border-[#5C4018] px-2.5 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#E6B566]"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const res = onConfirmWorkoutSet({
                                  dateKey: todayDateKey,
                                  programId: activeSetPrompt.programId,
                                  exerciseId: activeSetPrompt.exerciseId,
                                  setIndex: activeSetPrompt.setIndex,
                                  proofType: setProofType,
                                  proofRef: setProofRef,
                                  hashtag: formatSetHashtag(activeSetPrompt.setIndex),
                                });
                                if (res.ok) {
                                  setSetProofNotice({
                                    kind: 'ok',
                                    text: `Подход ${formatSetHashtag(activeSetPrompt.setIndex)} (${activeSetPrompt.exerciseName}) подтверждён.`,
                                  });
                                  setSetProofRef('');
                                  setActiveSetPrompt(null);
                                } else {
                                  onPlayErrorSound();
                                  setSetProofNotice({
                                    kind: 'err',
                                    text: res.reason ?? 'Не удалось подтвердить подход.',
                                  });
                                }
                              }}
                              className="btn-3d-gold min-h-[36px] px-3 rounded text-xs shrink-0 whitespace-nowrap"
                            >
                              Подтвердить {formatSetHashtag(activeSetPrompt.setIndex)}
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {setProofNotice && (
                      <div
                        className={`rounded-md px-2.5 py-1.5 text-[11px] border ${
                          setProofNotice.kind === 'ok'
                            ? 'bg-emerald-950/45 border-emerald-500/45 text-emerald-200'
                            : 'bg-rose-950/50 border-rose-500/45 text-rose-200'
                        }`}
                      >
                        {setProofNotice.text}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2 rounded-lg bg-[#143528]/80 border border-[#C88A3B]/35 p-3">
                    {dayDraftExercises.map((ex, idx) => (
                      <div
                        key={ex.id}
                        className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-center"
                      >
                        <input
                          type="text"
                          value={ex.name}
                          onChange={(e) =>
                            setDayDraftExercises((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x))
                            )
                          }
                          placeholder="Упражнение"
                          className="sm:col-span-5 min-h-[36px] rounded bg-[#0B2017] border border-[#5C4018] px-2 text-xs text-[#F4EFE6]"
                        />
                        <input
                          type="text"
                          value={ex.targetSets}
                          onChange={(e) =>
                            setDayDraftExercises((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, targetSets: e.target.value } : x
                              )
                            )
                          }
                          placeholder="Подх."
                          className="sm:col-span-2 min-h-[36px] rounded bg-[#0B2017] border border-[#5C4018] px-2 text-xs font-mono text-[#F4EFE6]"
                        />
                        <input
                          type="text"
                          value={ex.targetReps}
                          onChange={(e) =>
                            setDayDraftExercises((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, targetReps: e.target.value } : x
                              )
                            )
                          }
                          placeholder="Повт./время"
                          className="sm:col-span-2 min-h-[36px] rounded bg-[#0B2017] border border-[#5C4018] px-2 text-xs font-mono text-[#F4EFE6]"
                        />
                        <input
                          type="text"
                          value={ex.equipment}
                          onChange={(e) =>
                            setDayDraftExercises((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, equipment: e.target.value } : x
                              )
                            )
                          }
                          placeholder="Снаряд"
                          className="sm:col-span-2 min-h-[36px] rounded bg-[#0B2017] border border-[#5C4018] px-2 text-xs text-[#CFE2D7]"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setDayDraftExercises((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="sm:col-span-1 min-h-[36px] rounded bg-rose-950/50 text-rose-300 flex items-center justify-center"
                          aria-label="Удалить упражнение"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 pt-2 border-t border-[#5C4018]">
                      <input
                        type="text"
                        value={newExName}
                        onChange={(e) => setNewExName(e.target.value)}
                        placeholder="Новое упражнение"
                        className="sm:col-span-5 min-h-[36px] rounded bg-[#0B2017] border border-[#5C4018] px-2 text-xs text-[#F4EFE6]"
                      />
                      <input
                        type="text"
                        value={newExSets}
                        onChange={(e) => setNewExSets(e.target.value)}
                        placeholder="3"
                        className="sm:col-span-2 min-h-[36px] rounded bg-[#0B2017] border border-[#5C4018] px-2 text-xs font-mono text-[#F4EFE6]"
                      />
                      <input
                        type="text"
                        value={newExReps}
                        onChange={(e) => setNewExReps(e.target.value)}
                        placeholder="10 повт."
                        className="sm:col-span-2 min-h-[36px] rounded bg-[#0B2017] border border-[#5C4018] px-2 text-xs font-mono text-[#F4EFE6]"
                      />
                      <input
                        type="text"
                        value={newExEquip}
                        onChange={(e) => setNewExEquip(e.target.value)}
                        placeholder="Турник/пол"
                        className="sm:col-span-2 min-h-[36px] rounded bg-[#0B2017] border border-[#5C4018] px-2 text-xs text-[#CFE2D7]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!newExName.trim()) return;
                          setDayDraftExercises((prev) => [
                            ...prev,
                            {
                              id: `ex_${Date.now()}`,
                              name: newExName.trim(),
                              targetSets: newExSets.trim() || '3',
                              targetReps: newExReps.trim() || '10 повт.',
                              equipment: newExEquip.trim() || 'Свой вес',
                            },
                          ]);
                          setNewExName('');
                          setNewExSets('');
                          setNewExReps('');
                          setNewExEquip('');
                        }}
                        className="sm:col-span-1 btn-3d-navy min-h-[36px] rounded text-xs text-[#E6B566] flex items-center justify-center"
                        aria-label="Добавить упражнение"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}

                {/* Plan vs Fact Execution Form */}
                <div className="space-y-2.5 pt-2 border-t border-[#5C4018]">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <input
                      type="number"
                      min={1}
                      max={300}
                      inputMode="numeric"
                      value={draft.minutes}
                      onChange={(e) => updateWorkoutDraft(day.id, { minutes: e.target.value })}
                      placeholder={activeSession ? `Авто: ${activeElapsedMin} мин` : 'Факт мин'}
                      className="sm:col-span-2 min-h-[40px] rounded-lg bg-[#143528] border border-[#5C4018] px-2.5 text-xs font-mono text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                    />
                    <input
                      type="text"
                      value={draft.actualSummary}
                      onChange={(e) =>
                        updateWorkoutDraft(day.id, { actualSummary: e.target.value })
                      }
                      placeholder="Факт: подходы/повторы (напр.: вис 3×30с, негативы 4×3, отж. 3×8)"
                      className="sm:col-span-5 min-h-[40px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                    />
                    <input
                      type="text"
                      value={draft.missedDetails}
                      onChange={(e) =>
                        updateWorkoutDraft(day.id, { missedDetails: e.target.value })
                      }
                      placeholder="Что не доделал и почему (если всё по плану — пусто)"
                      className="sm:col-span-5 min-h-[40px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                    />
                  </div>

                  {/* Feeling / Load Selector */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-[#CFE2D7]/75 mr-1">Ощущения/нагрузка:</span>
                    {FEELING_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateWorkoutDraft(day.id, { feeling: opt.id })}
                        className={`min-h-[34px] px-2.5 rounded-md border text-[11px] font-medium transition-colors ${
                          draft.feeling === opt.id
                            ? 'bg-[#C88A3B]/25 border-[#E6B566] text-[#E6B566] font-semibold'
                            : 'bg-[#143528] border-[#5C4018] text-[#CFE2D7] hover:border-[#C88A3B]'
                        }`}
                      >
                        {opt.label} · {opt.hint}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={draft.proofText}
                      onChange={(e) => updateWorkoutDraft(day.id, { proofText: e.target.value })}
                      placeholder={`Обязательный факт и самочувствие после сессии (мин. ${MIN_PROOF_LENGTH} симв.)`}
                      className="flex-1 min-h-[40px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                    />
                    <button
                      type="button"
                      disabled={!canSubmit}
                      onClick={(e) => {
                        if (!canSubmit) return;
                        const r = e.currentTarget.getBoundingClientRect();
                        onLogStructuredWorkout(
                          {
                            programDay: day,
                            actualMinutes: parsedMin,
                            actualSummary: draft.actualSummary.trim(),
                            missedDetails: draft.missedDetails.trim(),
                            feeling: draft.feeling,
                            proofText: proofCheck.trimmed,
                          },
                          { x: r.left + r.width / 2, y: r.top }
                        );
                        setWorkoutDrafts((prev) => ({ ...prev, [day.id]: DEFAULT_WORKOUT_DRAFT }));
                      }}
                      className="btn-3d-gold min-h-[42px] px-4 rounded-lg text-xs flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {canSubmit
                          ? `Завершить тренировку (+${scorePreview.finalXp} XP)`
                          : 'Завершить тренировку'}
                      </span>
                    </button>
                  </div>

                  {parsedMin > 0 && coachPreview && (
                    <div className="rounded-md bg-[#143528]/70 border border-[#5C4018] px-3 py-2 text-[11px] space-y-0.5">
                      <div className="font-mono text-[#CFE2D7] tabular-nums">
                        Факт: {autoRes.factSummary} → Авто-C {autoRes.c.toFixed(1)}× ({autoRes.tierLabel}) · +{scorePreview.finalXp} XP
                      </div>
                      <div className="text-emerald-300">
                        Прогноз тренера на следующий раз: {coachPreview.headline}
                      </div>
                    </div>
                  )}

                  {!canSubmit && (
                    <div className="text-[11px] text-amber-300/90 flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>Чтобы зачесть: {missing.join(' · ')}</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Recent Structured Workout History */}
        {state.workoutHistory.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-[#5C4018]">
            <div className="text-xs font-semibold text-[#CFE2D7]">
              Журнал тренировок ({state.workoutHistory.length})
            </div>
            <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
              {state.workoutHistory.slice(0, 6).map((rec) => (
                <div
                  key={rec.id}
                  className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] px-3 py-2 text-xs space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                    <span className="text-[#CFE2D7]/75">
                      {rec.timestamp} · {rec.actualMinutes} мин
                    </span>
                    <span className="text-[#E6B566] font-bold">+{rec.xpEarned} XP</span>
                  </div>
                  <div className="font-semibold text-[#F4EFE6]">{rec.programTitle}</div>
                  <div className="text-[#CFE2D7]">Факт: {rec.actualSummary}</div>
                  {rec.missedDetails && (
                    <div className="text-amber-300">Недоделка: {rec.missedDetails}</div>
                  )}
                  <div className="text-emerald-300 text-[11px]">
                    Тренер: {rec.coachRecommendation}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Food Diary + Embedded «Нутрициолог» Panel + Quick Presets + Gemini Vision Food Scanner */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
              <Utensils className="w-5 h-5 text-[#C88A3B]" />
              Питание, КБЖУ и Нутрициолог
            </h3>
            <p className="text-xs text-[#CFE2D7]/75">
              Ввод еды и напитков текстом без весов/фото, фото из галереи с подписью или быстрые пресеты
            </p>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2">
            <input
              ref={foodCameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFoodPhoto}
              className="hidden"
            />
            <input
              ref={foodGalleryInputRef}
              type="file"
              accept="image/*"
              onChange={handleFoodPhoto}
              className="hidden"
            />
            <button
              type="button"
              disabled={isScanningFood}
              onClick={handleOpenFoodCamera}
              className="btn-3d-gold min-h-[44px] px-3 sm:px-3.5 rounded-lg text-xs sm:text-sm flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-60"
            >
              {isScanningFood ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>Считаем...</span>
                </>
              ) : (
                <>
                  <Camera className="w-4 h-4 shrink-0" />
                  <span>Снять фото</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={isScanningFood}
              onClick={() => foodGalleryInputRef.current?.click()}
              className="btn-3d-navy min-h-[44px] px-3 sm:px-3.5 rounded-lg text-xs sm:text-sm text-[#E6B566] flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-60"
            >
              {isScanningFood ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>Анализ...</span>
                </>
              ) : (
                <>
                  <ImagePlus className="w-4 h-4 shrink-0 text-[#E6B566]" />
                  <span>Из галереи</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Text Meal Entry (no photo / no scales) + Optional Photo Caption */}
        <div className="rounded-xl bg-[#0B2017]/85 border border-[#C88A3B]/30 p-3 sm:p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="food-text-or-caption"
              className="text-xs font-semibold text-[#E6B566]"
            >
              Еда и напитки текстом (без весов и фото) или подпись к фото
            </label>
            <span className="text-[10px] font-mono text-[#CFE2D7]/75">
              Дата: {activeFoodDate}
            </span>
          </div>
          <textarea
            id="food-text-or-caption"
            value={foodNoteInput}
            onChange={(e) => setFoodNoteInput(e.target.value)}
            rows={2}
            maxLength={1500}
            disabled={isScanningFood}
            placeholder="Например: тарелка макарон и 4 котлеты из говяжьего фарша; Snickers, кофе американо с молоком и чай с лимоном..."
            className="w-full rounded-lg bg-[#0E291E] border border-[#5C4018] focus:border-[#C88A3B] focus:outline-none px-3 py-2 text-xs sm:text-sm text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 resize-y disabled:opacity-60"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-[#CFE2D7]/75 leading-snug">
              Можно перечислить всё одним текстом и нажать «Посчитать текстом» — или сначала написать подпись, а потом выбрать фото «Из галереи».
            </span>
            <div className="flex items-center gap-2 shrink-0">
              {isScanningFood && (
                <button
                  type="button"
                  onClick={handleCancelFoodAnalysis}
                  className="btn-3d-navy min-h-[36px] px-3 rounded-lg text-xs text-[#F4EFE6]/90 flex items-center gap-1"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Отменить</span>
                </button>
              )}
              <button
                type="button"
                disabled={isScanningFood || foodNoteInput.trim().length < 2}
                onClick={() => void handleAnalyzeFoodText()}
                className="btn-3d-gold min-h-[36px] px-3.5 rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {isScanningFood ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Считаем...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-3.5 h-3.5" />
                    <span>Посчитать текстом</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Embedded «Нутрициолог» Advisor Panel */}
        <div className="rounded-xl bg-[#0B2017]/90 border border-emerald-500/35 p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-bold text-emerald-300 flex items-center gap-2">
              <Apple className="w-4 h-4 shrink-0" />
              <span>
                Нутрициолог ·{' '}
                {isViewingTodayFood
                  ? 'Баланс дня и что добрать до конца дня'
                  : `Итог за ${activeFoodDate.split('-').reverse().join('.')}`}
              </span>
            </div>
            <span
              className={`text-[11px] font-semibold font-mono ${
                nutritionAdvice.statusTone === 'emerald'
                  ? 'text-emerald-300'
                  : nutritionAdvice.statusTone === 'amber'
                    ? 'text-amber-300'
                    : nutritionAdvice.statusTone === 'rose'
                      ? 'text-rose-300'
                      : 'text-[#E6B566]'
              }`}
            >
              {nutritionAdvice.statusLabel}
            </span>
          </div>

          {/* Remaining / Deficit to Daily Targets */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono tabular-nums text-xs">
            <div className="rounded-lg bg-[#143528]/85 border border-[#5C4018] px-2.5 py-2">
              <div className="text-[10px] font-sans text-[#CFE2D7]/75">
                {totals.calories >= targets.bulkCalories ? 'Калории (цель закрыта)' : 'Не добрал ккал'}
              </div>
              <div className="text-sm font-bold text-[#E6B566]">
                {totals.calories >= targets.bulkCalories
                  ? `+${totals.calories - targets.bulkCalories} ккал`
                  : `${nutritionAdvice.remainingCalories} ккал`}
              </div>
              <div className="text-[10px] text-[#CFE2D7]/60">
                {totals.calories} / {targets.bulkCalories}
              </div>
            </div>
            <div className="rounded-lg bg-[#143528]/85 border border-[#5C4018] px-2.5 py-2">
              <div className="text-[10px] font-sans text-[#CFE2D7]/75">
                {totals.protein >= targets.proteinGrams ? 'Белок (цель закрыта)' : 'Не добрал белка'}
              </div>
              <div className="text-sm font-bold text-emerald-300">
                {totals.protein >= targets.proteinGrams
                  ? `+${totals.protein - targets.proteinGrams} г`
                  : `${nutritionAdvice.remainingProtein} г`}
              </div>
              <div className="text-[10px] text-[#CFE2D7]/60">
                {totals.protein} / {targets.proteinGrams} г
              </div>
            </div>
            <div className="rounded-lg bg-[#143528]/85 border border-[#5C4018] px-2.5 py-2">
              <div className="text-[10px] font-sans text-[#CFE2D7]/75">
                {totals.fat >= targets.fatGrams ? 'Жиры (цель закрыта)' : 'Не добрал жиров'}
              </div>
              <div className="text-sm font-bold text-amber-200">
                {totals.fat >= targets.fatGrams
                  ? `+${totals.fat - targets.fatGrams} г`
                  : `${nutritionAdvice.remainingFat} г`}
              </div>
              <div className="text-[10px] text-[#CFE2D7]/60">
                {totals.fat} / {targets.fatGrams} г
              </div>
            </div>
            <div className="rounded-lg bg-[#143528]/85 border border-[#5C4018] px-2.5 py-2">
              <div className="text-[10px] font-sans text-[#CFE2D7]/75">
                {totals.carbs >= targets.carbsGrams ? 'Углеводы (цель закрыта)' : 'Не добрал углеводов'}
              </div>
              <div className="text-sm font-bold text-[#E6B566]">
                {totals.carbs >= targets.carbsGrams
                  ? `+${totals.carbs - targets.carbsGrams} г`
                  : `${nutritionAdvice.remainingCarbs} г`}
              </div>
              <div className="text-[10px] text-[#CFE2D7]/60">
                {totals.carbs} / {targets.carbsGrams} г
              </div>
            </div>
          </div>

          <div className="space-y-1.5 text-xs leading-relaxed">
            <p className="text-[#F4EFE6]/90">{nutritionAdvice.summary}</p>
            <p className={sleepInfo.isDebuff ? 'text-rose-300' : 'text-[#CFE2D7]/75'}>
              {nutritionAdvice.sleepImpactNote}
            </p>
            <div className="rounded-lg bg-emerald-950/35 border border-emerald-500/30 px-3 py-2 text-emerald-200 flex items-start gap-2">
              <Sparkles className="w-4 h-4 shrink-0 mt-0.5 text-emerald-300" />
              <span>
                <strong>Ориентир на следующий приём:</strong> {nutritionAdvice.nextMealGuide}
              </span>
            </div>
          </div>
        </div>

        {pendingCameraConfirm && (
          <div className="rounded-lg bg-[#0E291E] border border-[#C88A3B]/55 p-3 space-y-2 text-xs">
            <div className="font-semibold text-[#E6B566]">
              Подтвердить использование камеры (однократно)
            </div>
            <p className="text-[#CFE2D7] leading-relaxed">
              Камера нужна только для распознавания порции еды (исходное фото удаляется из памяти сразу после расчёта КБЖУ). Подтверждение запомнится в приложении и Google Drive.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleConfirmAndOpenFoodCamera}
                className="btn-3d-gold min-h-[34px] px-3 rounded-md text-xs font-bold"
              >
                Подтвердить и открыть камеру
              </button>
              <button
                type="button"
                onClick={() => setPendingCameraConfirm(false)}
                className="btn-3d-navy min-h-[34px] px-3 rounded-md text-xs text-[#CFE2D7]"
              >
                Отмена
              </button>
            </div>
          </div>
        )}

        {cameraPermissionError && (
          <div className="rounded-lg bg-amber-950/55 border border-amber-500/50 px-3.5 py-2.5 text-xs text-amber-200">
            <strong>Камера:</strong> {cameraPermissionError}
          </div>
        )}

        {isScanningFood && foodScanStatus && (
          <div className="rounded-lg bg-[#143528] border border-[#C88A3B]/55 px-3.5 py-2 text-xs text-[#E6B566] flex items-center gap-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span>{foodScanStatus}</span>
          </div>
        )}

        {foodError && (
          <div className="rounded-lg bg-rose-950/60 border border-rose-500/50 px-3.5 py-2.5 text-xs text-rose-200">
            <strong>Ошибка распознавания еды:</strong> {foodError}
          </div>
        )}

        {lastScannedNote && (
          <div className="rounded-lg bg-emerald-950/50 border border-emerald-500/45 px-3.5 py-2.5 text-xs text-emerald-200">
            <strong>Нутрициолог (ИИ):</strong> {lastScannedNote}
          </div>
        )}

        {/* Daily Progress Bars */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-3 space-y-1.5">
            <div className="flex justify-between text-xs">
              <span className="text-[#CFE2D7] flex items-center gap-1">
                <Flame className="w-3.5 h-3.5 text-[#E6B566]" />
                Калории сегодня
              </span>
              <span className="font-mono font-bold text-[#E6B566] tabular-nums">
                {totals.calories} / {targets.bulkCalories} ккал
              </span>
            </div>
            <div className="h-2.5 rounded-sm bg-[#0B2017] border border-[#5C4018] overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#5C4018] to-[#E6B566] transition-all"
                style={{ width: `${calPct}%` }}
              />
            </div>
          </div>

          <div className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-3 space-y-1.5">
            <div className="flex justify-between text-xs">
              <span className="text-[#CFE2D7]">Белок сегодня</span>
              <span className="font-mono font-bold text-emerald-300 tabular-nums">
                {totals.protein} / {targets.proteinGrams} г
              </span>
            </div>
            <div className="h-2.5 rounded-sm bg-[#0B2017] border border-[#5C4018] overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-emerald-600 to-emerald-300 transition-all"
                style={{ width: `${proPct}%` }}
              />
            </div>
            <div className="text-[11px] font-mono text-[#CFE2D7]/75 tabular-nums">
              Жиры: {totals.fat} г · Углеводы: {totals.carbs} г
            </div>
          </div>
        </div>

        {/* Quick Food Presets */}
        <div className="space-y-2">
          <div className="text-xs font-semibold text-[#CFE2D7]">Быстрые пресеты (1 тап):</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
            {FOOD_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  onAddFood(
                    {
                      name: preset.name,
                      grams: preset.grams,
                      calories: preset.calories,
                      protein: preset.protein,
                      fat: preset.fat,
                      carbs: preset.carbs,
                      coachNote: preset.note,
                      isoDate: activeFoodDate,
                    },
                    { x: r.left + r.width / 2, y: r.top }
                  );
                }}
                className="btn-3d-navy min-h-[54px] rounded-lg px-2.5 py-2 text-left flex flex-col justify-between"
              >
                <span className="text-xs font-semibold text-[#F4EFE6] leading-tight line-clamp-1">
                  {preset.name.split(' (')[0]}
                </span>
                <span className="text-[10px] font-mono text-[#E6B566] tabular-nums">
                  {preset.calories} ккал · Б {preset.protein}г
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Selected Day's Food Log (scoped strictly by isoDate — never wipes other days) */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[#CFE2D7]">
                {isViewingTodayFood
                  ? `Съедено сегодня (${dayFoodLog.length})`
                  : `Рацион за ${activeFoodDate.split('-').reverse().join('.')} (${dayFoodLog.length})`}
              </span>
              <span className="text-[10px] font-mono text-emerald-300/80">
                · Автосохранено
                {dayFoodLog[0]?.recordedAt && formatRecordedStamp(dayFoodLog[0].recordedAt)
                  ? ` (${formatRecordedStamp(dayFoodLog[0].recordedAt)})`
                  : formatRecordedStamp(state.lastSavedAt)
                    ? ` (${formatRecordedStamp(state.lastSavedAt)})`
                    : ''}
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              {dayFoodLog.length > 0 && (
                <button
                  type="button"
                  onClick={() => onClearTodayFood(activeFoodDate)}
                  className="text-xs text-[#CFE2D7]/75 hover:text-rose-300 underline"
                >
                  {isViewingTodayFood
                    ? 'Очистить сегодня'
                    : `Очистить ${activeFoodDate.split('-').reverse().join('.')}`}
                </button>
              )}
            </div>
          </div>

          {availableFoodDates.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {availableFoodDates.map((dk) => {
                const active = dk === activeFoodDate;
                const label =
                  dk === todayDateKey
                    ? `Сегодня (${dk.slice(8, 10)}.${dk.slice(5, 7)})`
                    : `${dk.slice(8, 10)}.${dk.slice(5, 7)}.${dk.slice(0, 4)}`;
                const count = state.foodLog.filter((f) => resolveFoodEntryDateKey(f) === dk).length;
                return (
                  <button
                    key={dk}
                    type="button"
                    onClick={() => setSelectedFoodDate(dk)}
                    className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-mono border transition-colors ${
                      active
                        ? 'bg-[#C88A3B]/20 border-[#E6B566] text-[#E6B566] font-bold'
                        : 'bg-[#0B2017]/70 border-[#5C4018] text-[#CFE2D7]/75 hover:text-[#F4EFE6] hover:border-[#C88A3B]'
                    }`}
                  >
                    {label} ({count})
                  </button>
                );
              })}
            </div>
          )}

          {dayFoodLog.length === 0 ? (
            <div className="rounded-lg bg-[#0B2017]/60 border border-[#5C4018] p-4 text-center text-xs text-[#CFE2D7]/75">
              {isViewingTodayFood
                ? 'Рацион за сегодня пока пуст. Нажмите на быстрый пресет выше или добавьте фото через «Снять фото» / «Из галереи».'
                : `За ${activeFoodDate.split('-').reverse().join('.')} записей питания нет.`}
            </div>
          ) : (
            <div className="divide-y divide-[#5C4018] rounded-lg bg-[#0B2017]/70 border border-[#5C4018] px-3">
              {dayFoodLog.map((item) => (
                <div key={item.id} className="py-2.5 flex items-center justify-between gap-2.5">
                  <div className="flex items-start gap-2.5 min-w-0">
                    {item.photoDataUrl && (
                      <img
                        src={item.photoDataUrl}
                        alt={item.name}
                        referrerPolicy="no-referrer"
                        className="w-10 h-10 rounded-md object-cover border border-[#5C4018] shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#F4EFE6]">
                        <span className="truncate">{item.name}</span>
                        <span className="text-[11px] font-mono text-[#CFE2D7]/75">
                          ({item.grams}г)
                        </span>
                        {item.isEstimated && (
                          <span className="px-1.5 py-[1px] rounded border border-amber-400/50 bg-amber-950/50 text-[10px] font-mono text-amber-200 whitespace-nowrap">
                            ~оценочно
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-[#CFE2D7]/75 tabular-nums">
                        {item.isEstimated ? '~' : ''}
                        {item.calories} ккал · Б {item.protein}г · Ж {item.fat}г · У {item.carbs}г ·{' '}
                        {item.timestamp}
                      </div>
                      {item.isEstimated && item.coachNote && (
                        <div className="text-[10px] text-amber-200/85 mt-0.5 leading-snug">
                          {item.coachNote}
                        </div>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemoveFood(item.id)}
                    className="min-w-[36px] min-h-[36px] rounded-md text-[#CFE2D7]/75 hover:text-rose-300 hover:bg-rose-950/40 flex items-center justify-center shrink-0"
                    aria-label={`Удалить ${item.name}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
