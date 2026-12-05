import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  BellOff,
  BookOpen,
  Box,
  Brain,
  Calendar,
  CalendarPlus,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Dumbbell,
  Edit3,
  ExternalLink,
  FileText,
  Flame,
  ImageOff,
  ImagePlus,
  Link2,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  Package,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  ShieldCheck,
  Shirt,
  Sparkles,
  Star,
  Target,
  Trash2,
  TrendingUp,
  User,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import type { AvatarMode, AvatarViewMode, PlayerState, StatKey, TabId } from '../types/rpg';
import {
  computeEffectiveStats,
  evaluateSystemCascade,
  getLevelInfo,
  getRecoveryQuestProgressSummary,
  getRelapseMultiplier,
  getSleepMultiplier,
  STAT_META,
} from '../utils/engine';
import { compressImageFile, sanitizePhotoForStorage } from '../utils/imageCompress';
import {
  buildDailyPlanReportText,
  DAILY_PILLARS,
  type DailyPillarItem,
  DEFAULT_MAIN_STEP_TEXT,
  downloadPillarsIcs,
  downloadSinglePillarIcs,
  getLocalDateKey,
  getPillarMicroAction,
  type MainStepState,
  notifyDailyStorageChanged,
} from '../utils/pillarsCalendar';
import {
  formatArtifactLabel,
  normalizeArtifactUrl,
  resolveAdaptiveMainStep,
  resolveAdaptivePillarStep,
  resolveAllAdaptivePillars,
} from '../utils/adaptiveSteps';
import { soundEngine } from '../utils/sound';

const PUBLIC_BASE =
  typeof import.meta !== 'undefined' &&
  typeof import.meta.env !== 'undefined' &&
  typeof import.meta.env.BASE_URL === 'string'
    ? import.meta.env.BASE_URL.endsWith('/')
      ? import.meta.env.BASE_URL
      : `${import.meta.env.BASE_URL}/`
    : '/';

export const STARTER_AVATAR_IMG = `${PUBLIC_BASE}assets/aistudio/IMG_2189_4fc0070d.jpeg`;
export const EQUIPPED_AVATAR_IMG = `${PUBLIC_BASE}hero-stage-emerald.jpg`;

const BASELINE_HEIGHT_CM = 183;
const BASELINE_WEIGHT_KG = 75.3;
const START_DEBT_UAH = 1050;

function getCurrentLocalMinutes(): number {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

interface PriorityPillarInfo {
  pillarId: DailyPillarItem['id'];
  label: string;
  tone: 'gold' | 'amber' | 'sky';
}

function getPriorityPillarInfo(
  currentMinutes: number,
  completed: Record<string, boolean>
): PriorityPillarInfo | null {
  let scheduledIdx = 0;
  const isBeforeFirst = currentMinutes < DAILY_PILLARS[0].startMinutes;

  if (!isBeforeFirst) {
    for (let i = DAILY_PILLARS.length - 1; i >= 0; i -= 1) {
      if (currentMinutes >= DAILY_PILLARS[i].startMinutes) {
        scheduledIdx = i;
        break;
      }
    }
  }

  const scheduled = DAILY_PILLARS[scheduledIdx];
  if (!completed[scheduled.id]) {
    return {
      pillarId: scheduled.id,
      label: isBeforeFirst ? 'Скоро' : 'Сейчас',
      tone: 'gold',
    };
  }

  // Current time slot is already done: point to earliest unfinished earlier slot, else next upcoming slot
  const earlierUnfinished = DAILY_PILLARS.slice(0, scheduledIdx).find((p) => !completed[p.id]);
  if (earlierUnfinished) {
    return {
      pillarId: earlierUnfinished.id,
      label: 'Догнать',
      tone: 'amber',
    };
  }

  const nextUnfinished = DAILY_PILLARS.slice(scheduledIdx + 1).find((p) => !completed[p.id]);
  if (nextUnfinished) {
    return {
      pillarId: nextUnfinished.id,
      label: 'Далее',
      tone: 'sky',
    };
  }

  return null;
}

const PILLARS_NOTIFY_PREF_KEY = 'rpg_os_pillars_notify_enabled';

function getPillarsNotifiedStorageKey(dateKey: string): string {
  return `rpg_os_pillars_notified_${dateKey}`;
}

function loadNotifiedPillars(dateKey: string): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(getPillarsNotifiedStorageKey(dateKey));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      const result: Record<string, boolean> = {};
      for (const pillar of DAILY_PILLARS) {
        result[pillar.id] = Boolean((parsed as Record<string, unknown>)[pillar.id]);
      }
      return result;
    }
  } catch {
    // Ignore storage access or malformed JSON errors
  }
  return {};
}

function saveNotifiedPillars(dateKey: string, map: Record<string, boolean>): void {
  try {
    localStorage.setItem(getPillarsNotifiedStorageKey(dateKey), JSON.stringify(map));
  } catch {
    // Ignore storage quota/privacy mode failures
  }
}

function getNotificationPermissionSafe(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return window.Notification.permission;
}

function loadNotifyEnabledPref(): boolean {
  try {
    return localStorage.getItem(PILLARS_NOTIFY_PREF_KEY) !== 'false';
  } catch {
    return true;
  }
}

function saveNotifyEnabledPref(enabled: boolean): void {
  try {
    localStorage.setItem(PILLARS_NOTIFY_PREF_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota/privacy mode failures
  }
}

interface DailyScheduleWindow {
  id: string;
  time: string;
  startMinutes: number;
  endMinutes: number;
  label: string;
  hint: string;
  tab?: TabId;
  tabLabel?: string;
}

const DAILY_SCHEDULE_WINDOWS: DailyScheduleWindow[] = [
  {
    id: 'wake_body',
    time: '06:30',
    startMinutes: 6 * 60 + 30,
    endMinutes: 8 * 60 + 30,
    label: 'Подъём и тело',
    hint: 'Вода и утренний адаптивный блок на тело по текущим целям дня',
    tab: 'trainer_food',
    tabLabel: 'Тренер',
  },
  {
    id: 'money_focus',
    time: '08:30',
    startMinutes: 8 * 60 + 30,
    endMinutes: 11 * 60 + 30,
    label: 'Фокус на деньгах',
    hint: 'Главный блок на доход, клиентов и закрытие долга',
    tab: 'finance',
    tabLabel: 'Финансы',
  },
  {
    id: 'home_mom',
    time: '11:30',
    startMinutes: 11 * 60 + 30,
    endMinutes: 13 * 60,
    label: 'Быт / помощь маме',
    hint: 'Домашние дела, обед и поддержка семьи',
  },
  {
    id: 'walk_voice_frame',
    time: '13:00',
    startMinutes: 13 * 60,
    endMinutes: 14 * 60 + 30,
    label: 'Прогулка / голос / кадр',
    hint: 'Ходьба DEC-8, разминка речи и запись кадра для канала',
    tab: 'day_season',
    tabLabel: 'День',
  },
  {
    id: 'money_english',
    time: '14:30',
    startMinutes: 14 * 60 + 30,
    endMinutes: 16 * 60 + 30,
    label: 'Деньги / английский',
    hint: 'Дожим коммерческих задач + IT-английский вслух',
    tab: 'profession_books',
    tabLabel: 'Книги',
  },
  {
    id: 'greedy_games',
    time: '16:30',
    startMinutes: 16 * 60 + 30,
    endMinutes: 18 * 60 + 30,
    label: '«Жадные Игры»',
    hint: 'Вайб-кодинг, продукт и контент «Усатый.ЖиФ»',
    tab: 'goals_lore',
    tabLabel: 'Цели',
  },
  {
    id: 'day_summary',
    time: '18:30',
    startMinutes: 18 * 60 + 30,
    endMinutes: 19 * 60 + 30,
    label: 'Итог дня',
    hint: 'Хроника, 4 Столпа, чистый день и отчёт без прикрас',
    tab: 'day_season',
    tabLabel: 'День',
  },
  {
    id: 'free_rest',
    time: '19:30',
    startMinutes: 19 * 60 + 30,
    endMinutes: 23 * 60,
    label: 'Свободное окно / отдых',
    hint: 'Восстановление, ужин, чтение и разгрузка головы',
  },
  {
    id: 'sleep',
    time: '23:00',
    startMinutes: 23 * 60,
    endMinutes: 24 * 60,
    label: 'Сон',
    hint: 'Отбой ради 7.5–8 ч сна и множителя 1.08× на завтра',
  },
];

function getActiveScheduleWindowId(currentMinutes: number): string | null {
  for (const w of DAILY_SCHEDULE_WINDOWS) {
    if (currentMinutes >= w.startMinutes && currentMinutes < w.endMinutes) {
      return w.id;
    }
  }
  return null;
}

interface BlackoutPlanBAction {
  id: string;
  title: string;
  category: 'road_3km' | 'youtube' | 'strength_workout';
  metaLabel: string;
}

const BLACKOUT_PLAN_B_ACTIONS: BlackoutPlanBAction[] = [
  {
    id: 'blackout_walk_voice',
    title: 'Ходьба 20–30 мин + наговор мыслей в диктофон',
    category: 'road_3km',
    metaLabel: 'Дорога · +25 XP',
  },
  {
    id: 'blackout_script_offer',
    title: 'Черновик сценария / текстового оффера в заметках',
    category: 'youtube',
    metaLabel: 'Продукт · +25 XP',
  },
  {
    id: 'blackout_body_base',
    title: 'Базовый подход на тело (отжимания / приседания / планка)',
    category: 'strength_workout',
    metaLabel: 'Тело · +25 XP',
  },
];

interface AvatarPedestalProps {
  state: PlayerState;
  activeTab: TabId;
  hideNavTabs?: boolean;
  onSelectTab: (tab: TabId) => void;
  onSetAvatarMode: (mode: AvatarMode) => void;
  onSetAvatarViewMode: (viewMode: AvatarViewMode) => void;
  onSelectActiveEquippedItem: (itemId: string) => void;
  onSetItemPhoto: (itemId: string, photoDataUrl: string | undefined) => void;
  onQuickAddProgressPhoto: (photoDataUrl: string) => void;
  onDeleteWeightPhoto: (measurementId: string) => void;
  onToggleGoalPreview: () => void;
  onToggleMorale: () => void;
  onToggleBlackoutMode?: () => void;
  onLogPillarToggle?: (payload: {
    pillarId: DailyPillarItem['id'];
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
    pillarId: DailyPillarItem['id'];
    dateKey: string;
    nextOffset: number;
  }) => void;
  onTogglePillarMicroMode?: (payload: {
    pillarId: DailyPillarItem['id'];
    dateKey: string;
    microMode: boolean;
  }) => void;
  onSavePillarArtifact?: (payload: {
    pillarId: DailyPillarItem['id'];
    dateKey: string;
    url: string | undefined;
    title: string;
    goalRef?: string;
  }) => void;
}

export const NAV_TABS: {
  id: TabId;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'day_season', label: 'День и Сезон', shortLabel: 'День', icon: Calendar },
  { id: 'habits_streaks', label: 'Привычки и стрики', shortLabel: 'Привычки', icon: Flame },
  { id: 'tree_stats', label: 'Дерево и Статы', shortLabel: 'Статы', icon: Brain },
  { id: 'inventory', label: 'Инвентарь', shortLabel: 'Вещи', icon: Package },
  { id: 'profession_books', label: 'Профессия и Книги', shortLabel: 'Книги', icon: BookOpen },
  { id: 'trainer_food', label: 'Тренер и Еда', shortLabel: 'Тренер', icon: Dumbbell },
  { id: 'finance', label: 'Финансы', shortLabel: 'Финансы', icon: Wallet },
  { id: 'goals_lore', label: 'Цели и Лор', shortLabel: 'Цели', icon: Target },
  { id: 'ai_hq', label: 'AI-Штаб / Советники', shortLabel: 'AI-Штаб', icon: Sparkles },
  { id: 'avatar_3d', label: '3D-Аватар', shortLabel: '3D-Аватар', icon: Box },
];

export const AvatarPedestal: React.FC<AvatarPedestalProps> = ({
  state,
  activeTab,
  hideNavTabs = false,
  onSelectTab,
  onSetAvatarMode,
  onSetAvatarViewMode,
  onSelectActiveEquippedItem,
  onSetItemPhoto,
  onQuickAddProgressPhoto,
  onDeleteWeightPhoto,
  onToggleGoalPreview,
  onToggleMorale,
  onToggleBlackoutMode,
  onLogPillarToggle,
  onToggleMainStep,
  onCompleteBlackoutAction,
  onUpdateCustomPillarTasks,
  onSaveMainStepText,
  onCyclePillarVariant,
  onTogglePillarMicroMode,
  onSavePillarArtifact,
}) => {
  const [mobileExpanded, setMobileExpanded] = useState(true);
  const [pillarsDrawerOpen, setPillarsDrawerOpen] = useState(false);
  const [outfitDrawerOpen, setOutfitDrawerOpen] = useState(false);
  const [resourcesDrawerOpen, setResourcesDrawerOpen] = useState(true);
  const [activeBuffDetail, setActiveBuffDetail] = useState<string | null>(null);
  const [selectedProgressIdx, setSelectedProgressIdx] = useState(0);
  const [showReportPreview, setShowReportPreview] = useState(false);
  const [reportCopied, setReportCopied] = useState(false);
  const [uploadingProgress, setUploadingProgress] = useState(false);
  const [uploadingItemPhoto, setUploadingItemPhoto] = useState(false);
  const [photoUploadError, setPhotoUploadError] = useState<string | null>(null);
  const [isAvatarFullscreen, setIsAvatarFullscreen] = useState(false);
  const [pillarsDateKey, setPillarsDateKey] = useState<string>(() => getLocalDateKey());
  const [currentLocalMinutes, setCurrentLocalMinutes] = useState<number>(() =>
    getCurrentLocalMinutes()
  );
  const [completedPillars, setCompletedPillars] = useState<Record<string, boolean>>(() => {
    const todayKey = getLocalDateKey();
    const fromState = state.dailyPillarsByDate?.[todayKey] ?? {};
    const merged: Record<string, boolean> = {};
    for (const p of DAILY_PILLARS) {
      merged[p.id] = Boolean(fromState[p.id]);
    }
    return merged;
  });
  const [customMicroActions, setCustomMicroActions] = useState<Record<string, string>>(() => ({
    ...(state.customPillarTasks ?? {}),
  }));
  const [isEditingPillars, setIsEditingPillars] = useState(false);
  const [microActionDrafts, setMicroActionDrafts] = useState<Record<string, string>>({});
  const [pillarsPanelTab, setPillarsPanelTab] = useState<'pillars' | 'schedule'>('pillars');
  const [icsDownloaded, setIcsDownloaded] = useState(false);
  const [singleIcsDownloadedId, setSingleIcsDownloadedId] = useState<string | null>(null);
  const [dailyReportCopied, setDailyReportCopied] = useState(false);
  const [mainStep, setMainStep] = useState<MainStepState>(() => {
    const todayKey = getLocalDateKey();
    const fromState = state.mainStepByDate?.[todayKey];
    if (fromState) {
      return {
        text: fromState.text?.trim() ? fromState.text.trim() : DEFAULT_MAIN_STEP_TEXT,
        completed: Boolean(fromState.completed),
        artifactUrl: fromState.artifactUrl,
      };
    }
    return { text: DEFAULT_MAIN_STEP_TEXT, completed: false };
  });
  const [isEditingMainStep, setIsEditingMainStep] = useState(false);
  const [mainStepDraft, setMainStepDraft] = useState('');
  const [mainStepVariantOffset, setMainStepVariantOffset] = useState(0);
  const [pillarVariantOffsets, setPillarVariantOffsets] = useState<Record<string, number>>(
    () => ({ ...(state.pillarVariantsByDate?.[getLocalDateKey()] ?? {}) })
  );
  const [pillarMicroModes, setPillarMicroModes] = useState<Record<string, boolean>>(
    () => ({ ...(state.pillarMicroModeByDate?.[getLocalDateKey()] ?? {}) })
  );
  const [editingArtifactTarget, setEditingArtifactTarget] = useState<
    'main_step' | DailyPillarItem['id'] | null
  >(null);
  const [artifactUrlDraft, setArtifactUrlDraft] = useState('');
  const [artifactUrlError, setArtifactUrlError] = useState<string | null>(null);
  const [showMainStepNudge, setShowMainStepNudge] = useState(false);
  const [localBlackoutFallback, setLocalBlackoutFallback] = useState(false);
  const [lastBlackoutDoneId, setLastBlackoutDoneId] = useState<string | null>(null);
  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() => getNotificationPermissionSafe());
  const [notifyEnabled, setNotifyEnabled] = useState<boolean>(() => loadNotifyEnabledPref());

  const progressFileInputRef = useRef<HTMLInputElement | null>(null);
  const itemFileInputRef = useRef<HTMLInputElement | null>(null);

  const checkAndSendPillarNotification = useCallback(
    (dateKey: string, nowMinutes: number, forceEnabled?: boolean): boolean => {
      if (typeof window === 'undefined' || !('Notification' in window)) {
        return false;
      }
      if (window.Notification.permission !== 'granted') {
        return false;
      }
      if (!(forceEnabled ?? notifyEnabled)) {
        return false;
      }

      // Find the latest Pillar whose scheduled time has arrived today
      let duePillar: DailyPillarItem | null = null;
      for (let i = DAILY_PILLARS.length - 1; i >= 0; i -= 1) {
        if (nowMinutes >= DAILY_PILLARS[i].startMinutes) {
          duePillar = DAILY_PILLARS[i];
          break;
        }
      }
      if (!duePillar) {
        return false;
      }

      // Verify completion state directly from PlayerState for the current date
      const completedInState = state.dailyPillarsByDate?.[dateKey] ?? {};
      if (completedInState[duePillar.id]) {
        return false;
      }

      // Send at most once per Pillar per calendar day
      const notifiedToday = loadNotifiedPillars(dateKey);
      if (notifiedToday[duePillar.id]) {
        return false;
      }

      try {
        const targetTab = duePillar.tab;
        const customTasks = state.customPillarTasks ?? {};
        const microActionText = resolveAdaptivePillarStep(state, duePillar, dateKey, {
          customTasks,
        }).text;
        const notification = new window.Notification(
          `4 Столпа · ${duePillar.time} — ${duePillar.title}`,
          {
            body: `${microActionText} · Ещё не отмечено выполненным`,
            tag: `rpg-os-pillar-${dateKey}-${duePillar.id}`,
            icon: STARTER_AVATAR_IMG,
          }
        );
        notification.onclick = () => {
          window.focus();
          if (targetTab) {
            onSelectTab(targetTab);
          }
          notification.close();
        };
        saveNotifiedPillars(dateKey, {
          ...notifiedToday,
          [duePillar.id]: true,
        });
        soundEngine.playClick();
        return true;
      } catch {
        // Gracefully ignore restricted Notification constructor environments (e.g. sandboxed iframes)
        return false;
      }
    },
    [notifyEnabled, onSelectTab, state]
  );

  const handleToggleNotifications = async () => {
    const currentPerm = getNotificationPermissionSafe();
    setNotificationPermission(currentPerm);

    if (currentPerm === 'unsupported' || currentPerm === 'denied') {
      return;
    }

    if (currentPerm === 'default') {
      try {
        const result = await window.Notification.requestPermission();
        setNotificationPermission(result);
        if (result === 'granted') {
          setNotifyEnabled(true);
          saveNotifyEnabledPref(true);
          soundEngine.playClick();
          checkAndSendPillarNotification(getLocalDateKey(), getCurrentLocalMinutes(), true);
        }
      } catch {
        setNotificationPermission(getNotificationPermissionSafe());
      }
      return;
    }

    const nextEnabled = !notifyEnabled;
    setNotifyEnabled(nextEnabled);
    saveNotifyEnabledPref(nextEnabled);
    soundEngine.playClick();
    if (nextEnabled) {
      checkAndSendPillarNotification(getLocalDateKey(), getCurrentLocalMinutes(), true);
    }
  };

  // Sync live local time, auto-reset 4 Pillars & Main Step on date change, and check due Pillar notifications
  useEffect(() => {
    const syncClockAndDate = () => {
      const nowMinutes = getCurrentLocalMinutes();
      const currentKey = getLocalDateKey();
      setCurrentLocalMinutes(nowMinutes);
      setNotificationPermission(getNotificationPermissionSafe());
      setPillarsDateKey((prevKey) => {
        if (prevKey !== currentKey) {
          const dayPillars = state.dailyPillarsByDate?.[currentKey] ?? {};
          const nextMap: Record<string, boolean> = {};
          for (const p of DAILY_PILLARS) {
            nextMap[p.id] = Boolean(dayPillars[p.id]);
          }
          setCompletedPillars(nextMap);
          const dayMain = state.mainStepByDate?.[currentKey];
          setMainStep(
            dayMain
              ? {
                  text: dayMain.text?.trim() ? dayMain.text.trim() : DEFAULT_MAIN_STEP_TEXT,
                  completed: Boolean(dayMain.completed),
                  artifactUrl: dayMain.artifactUrl,
                }
              : { text: DEFAULT_MAIN_STEP_TEXT, completed: false }
          );
          setShowMainStepNudge(false);
          return currentKey;
        }
        return prevKey;
      });
      checkAndSendPillarNotification(currentKey, nowMinutes);
    };

    syncClockAndDate();
    const intervalId = window.setInterval(syncClockAndDate, 30_000);
    window.addEventListener('focus', syncClockAndDate);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', syncClockAndDate);
    };
  }, [checkAndSendPillarNotification, state.dailyPillarsByDate, state.mainStepByDate]);

  // Keep local 4 Pillars & Main Step synchronized when PlayerState changes (IndexedDB hydration or Drive merge)
  useEffect(() => {
    const currentKey = getLocalDateKey();
    const statePillars = state.dailyPillarsByDate?.[currentKey] ?? {};
    const next: Record<string, boolean> = {};
    for (const p of DAILY_PILLARS) {
      next[p.id] = Boolean(statePillars[p.id]);
    }
    setCompletedPillars(next);
    const stateMain = state.mainStepByDate?.[currentKey];
    if (stateMain) {
      setMainStep({
        text: stateMain.text?.trim() ? stateMain.text.trim() : DEFAULT_MAIN_STEP_TEXT,
        completed: Boolean(stateMain.completed),
        artifactUrl: stateMain.artifactUrl,
      });
    } else {
      setMainStep({ text: DEFAULT_MAIN_STEP_TEXT, completed: false });
    }
    if (state.customPillarTasks) {
      setCustomMicroActions((prev) => ({ ...prev, ...state.customPillarTasks }));
    }
    if (state.pillarVariantsByDate?.[currentKey]) {
      setPillarVariantOffsets(state.pillarVariantsByDate[currentKey]);
    }
    if (state.pillarMicroModeByDate?.[currentKey]) {
      setPillarMicroModes(state.pillarMicroModeByDate[currentKey]);
    }
  }, [
    state.dailyPillarsByDate,
    state.mainStepByDate,
    state.customPillarTasks,
    state.pillarVariantsByDate,
    state.pillarMicroModeByDate,
  ]);

  const adaptivePillars = useMemo(
    () =>
      resolveAllAdaptivePillars(state, DAILY_PILLARS, pillarsDateKey, {
        customTasks: customMicroActions,
        variantOffsets: pillarVariantOffsets,
        microModes: pillarMicroModes,
      }),
    [state, pillarsDateKey, customMicroActions, pillarVariantOffsets, pillarMicroModes]
  );

  const adaptiveMainStep = useMemo(
    () => resolveAdaptiveMainStep(state, pillarsDateKey, mainStepVariantOffset),
    [state, pillarsDateKey, mainStepVariantOffset]
  );

  const hasCustomMainStep =
    Boolean(mainStep.text.trim()) && mainStep.text.trim() !== DEFAULT_MAIN_STEP_TEXT;
  const displayedMainStepText = hasCustomMainStep ? mainStep.text : adaptiveMainStep.text;
  const displayedMainStepReason = hasCustomMainStep
    ? 'Задано вручную / из вечернего разбора'
    : adaptiveMainStep.reason;

  const todayPillarArtifacts = state.pillarArtifactsByDate?.[pillarsDateKey] ?? {};

  const resolvedPillarTasksMap = useMemo(() => {
    const map: Partial<Record<DailyPillarItem['id'], string>> = {};
    for (const p of DAILY_PILLARS) {
      map[p.id] = adaptivePillars[p.id]?.text ?? getPillarMicroAction(p, customMicroActions);
    }
    return map;
  }, [adaptivePillars, customMicroActions]);

  const resolvedPillarReasonsMap = useMemo(() => {
    const map: Partial<Record<DailyPillarItem['id'], string>> = {};
    for (const p of DAILY_PILLARS) {
      if (adaptivePillars[p.id]?.reason) {
        map[p.id] = adaptivePillars[p.id].reason;
      }
    }
    return map;
  }, [adaptivePillars]);

  const completedPillarsCount = DAILY_PILLARS.filter((p) => Boolean(completedPillars[p.id])).length;
  const priorityPillar = getPriorityPillarInfo(currentLocalMinutes, completedPillars);
  const activeScheduleWindowId = getActiveScheduleWindowId(currentLocalMinutes);
  const notificationsActive = notificationPermission === 'granted' && notifyEnabled;
  const blackoutPanelActive = Boolean(state.owner.blackoutMode) || localBlackoutFallback;

  const handleDownloadPillarsIcs = () => {
    soundEngine.playClick();
    downloadPillarsIcs({
      completedMap: completedPillars,
      customTasks: customMicroActions,
      resolvedTasks: resolvedPillarTasksMap,
      resolvedReasons: resolvedPillarReasonsMap,
      artifactUrls: todayPillarArtifacts,
      mainStep: { ...mainStep, text: displayedMainStepText },
    });
    setIcsDownloaded(true);
    window.setTimeout(() => {
      setIcsDownloaded(false);
    }, 2000);
  };

  const handleDownloadSinglePillarIcs = (pillarId: DailyPillarItem['id']) => {
    soundEngine.playClick();
    downloadSinglePillarIcs(
      pillarId,
      completedPillars,
      customMicroActions,
      { ...mainStep, text: displayedMainStepText },
      {
        resolvedTasks: resolvedPillarTasksMap,
        resolvedReasons: resolvedPillarReasonsMap,
        artifactUrls: todayPillarArtifacts,
      }
    );
    setSingleIcsDownloadedId(pillarId);
    window.setTimeout(() => {
      setSingleIcsDownloadedId((prev) => (prev === pillarId ? null : prev));
    }, 2000);
  };

  const handleCopyDailyPlanReport = async () => {
    soundEngine.playClick();
    const levelNow = getLevelInfo(state.totalXp, state).level;
    const reportText = buildDailyPlanReportText({
      dateKey: pillarsDateKey,
      completedMap: completedPillars,
      customTasks: customMicroActions,
      resolvedTasks: resolvedPillarTasksMap,
      artifactUrls: todayPillarArtifacts,
      mainStep: { ...mainStep, text: displayedMainStepText },
      foodLog: state.foodLog,
      totalXp: state.totalXp,
      level: levelNow,
    });
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(reportText);
      } else {
        throw new Error('Clipboard unavailable');
      }
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = reportText;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setDailyReportCopied(true);
    window.setTimeout(() => {
      setDailyReportCopied(false);
    }, 2000);
  };

  const handleToggleBlackoutContour = () => {
    if (onToggleBlackoutMode) {
      onToggleBlackoutMode();
    } else {
      soundEngine.playClick();
      setLocalBlackoutFallback((prev) => !prev);
    }
  };

  const handleOpenEditMainStep = () => {
    setMainStepDraft(displayedMainStepText);
    setIsEditingMainStep(true);
    soundEngine.playClick();
  };

  const handleSaveMainStepText = () => {
    const currentKey = getLocalDateKey();
    const trimmed = mainStepDraft.trim() || DEFAULT_MAIN_STEP_TEXT;
    const nextMainStep: MainStepState = {
      text: trimmed,
      completed: mainStep.completed,
      artifactUrl: mainStep.artifactUrl,
    };
    setMainStep(nextMainStep);
    onSaveMainStepText?.({
      text: nextMainStep.text,
      completed: nextMainStep.completed,
      artifactUrl: nextMainStep.artifactUrl,
      dateKey: currentKey,
    });
    setIsEditingMainStep(false);
    soundEngine.playClick();
  };

  const handleCycleMainStepVariant = () => {
    soundEngine.playClick();
    const currentKey = getLocalDateKey();
    // Reset manual override back to adaptive rotation when user asks for "Другой вариант"
    if (hasCustomMainStep) {
      const resetMain: MainStepState = {
        text: DEFAULT_MAIN_STEP_TEXT,
        completed: mainStep.completed,
        artifactUrl: mainStep.artifactUrl,
      };
      setMainStep(resetMain);
      onSaveMainStepText?.({
        text: DEFAULT_MAIN_STEP_TEXT,
        completed: mainStep.completed,
        artifactUrl: mainStep.artifactUrl,
        dateKey: currentKey,
      });
    }
    setMainStepVariantOffset((prev) => prev + 1);
  };

  const handleOpenArtifactEditor = (target: 'main_step' | DailyPillarItem['id']) => {
    soundEngine.playClick();
    if (editingArtifactTarget === target) {
      setEditingArtifactTarget(null);
      setArtifactUrlError(null);
      return;
    }
    const existing = target === 'main_step' ? mainStep.artifactUrl : todayPillarArtifacts[target];
    setArtifactUrlDraft(existing ?? '');
    setArtifactUrlError(null);
    setEditingArtifactTarget(target);
  };

  const handleSaveArtifactForTarget = (target: 'main_step' | DailyPillarItem['id']) => {
    const currentKey = getLocalDateKey();
    const raw = artifactUrlDraft.trim();
    const normalized = raw ? normalizeArtifactUrl(raw) : undefined;
    if (raw && !normalized) {
      setArtifactUrlError('Введите корректный URL (https://github.com/..., docs.google.com/... и т.п.)');
      soundEngine.playError();
      return;
    }

    if (target === 'main_step') {
      const nextMainStep: MainStepState = {
        text: displayedMainStepText,
        completed: mainStep.completed,
        artifactUrl: normalized,
      };
      setMainStep(nextMainStep);
      onSaveMainStepText?.({
        text: nextMainStep.text,
        completed: nextMainStep.completed,
        artifactUrl: normalized,
        dateKey: currentKey,
      });
    } else {
      const pillar = DAILY_PILLARS.find((p) => p.id === target);
      const resolved = adaptivePillars[target];
      onSavePillarArtifact?.({
        pillarId: target,
        dateKey: currentKey,
        url: normalized,
        title: resolved?.text ?? pillar?.title ?? 'Артефакт столпа',
        goalRef: resolved?.goalRef ?? pillar?.title,
      });
    }
    setArtifactUrlError(null);
    setEditingArtifactTarget(null);
    soundEngine.playClick();
  };

  const handleCyclePillarVariant = (pillarId: DailyPillarItem['id']) => {
    soundEngine.playClick();
    const currentKey = getLocalDateKey();
    // Clear custom override on this pillar so user sees the next adaptive variant
    if (customMicroActions[pillarId]) {
      const nextCustom = { ...customMicroActions };
      delete nextCustom[pillarId];
      setCustomMicroActions(nextCustom);
      onUpdateCustomPillarTasks?.(nextCustom);
    }
    const nextOffset = (pillarVariantOffsets[pillarId] ?? 0) + 1;
    setPillarVariantOffsets((prev) => ({ ...prev, [pillarId]: nextOffset }));
    // Exit micro mode when switching to another variant
    if (pillarMicroModes[pillarId]) {
      setPillarMicroModes((prev) => ({ ...prev, [pillarId]: false }));
      onTogglePillarMicroMode?.({ pillarId, dateKey: currentKey, microMode: false });
    }
    onCyclePillarVariant?.({ pillarId, dateKey: currentKey, nextOffset });
  };

  const handleTogglePillarMicro = (pillarId: DailyPillarItem['id']) => {
    soundEngine.playClick();
    const currentKey = getLocalDateKey();
    const nextMode = !pillarMicroModes[pillarId];
    setPillarMicroModes((prev) => ({ ...prev, [pillarId]: nextMode }));
    onTogglePillarMicroMode?.({ pillarId, dateKey: currentKey, microMode: nextMode });
  };

  const handleToggleMainStep = (e?: React.MouseEvent<HTMLElement>) => {
    const currentKey = getLocalDateKey();
    const stateMainForDay = state.mainStepByDate?.[currentKey];
    const latest: MainStepState =
      currentKey !== pillarsDateKey
        ? stateMainForDay
          ? {
              text: stateMainForDay.text?.trim() ? stateMainForDay.text.trim() : DEFAULT_MAIN_STEP_TEXT,
              completed: Boolean(stateMainForDay.completed),
              artifactUrl: stateMainForDay.artifactUrl,
            }
          : { text: DEFAULT_MAIN_STEP_TEXT, completed: false }
        : mainStep;
    if (currentKey !== pillarsDateKey) {
      setPillarsDateKey(currentKey);
    }
    const willComplete = !latest.completed;
    const effectiveText =
      latest.text && latest.text !== DEFAULT_MAIN_STEP_TEXT ? latest.text : displayedMainStepText;
    const nextMainStep: MainStepState = {
      text: effectiveText,
      completed: willComplete,
      artifactUrl: latest.artifactUrl,
    };
    setMainStep(nextMainStep);
    if (willComplete) {
      setShowMainStepNudge(false);
      soundEngine.playClick();
    }

    let coords: { x: number; y: number } | undefined;
    if (e) {
      if (e.clientX > 0 || e.clientY > 0) {
        coords = { x: e.clientX, y: e.clientY };
      } else if (e.currentTarget) {
        const rect = e.currentTarget.getBoundingClientRect();
        coords = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      }
    }

    onToggleMainStep?.({
      text: nextMainStep.text,
      completed: willComplete,
      artifactUrl: nextMainStep.artifactUrl,
      dateKey: currentKey,
      coords,
    });
  };

  const handleTriggerBlackoutAction = (
    action: BlackoutPlanBAction,
    e: React.MouseEvent<HTMLButtonElement>
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const coords = {
      x: e.clientX > 0 ? e.clientX : rect.left + rect.width / 2,
      y: e.clientY > 0 ? e.clientY : rect.top + rect.height / 2,
    };
    onCompleteBlackoutAction?.({
      title: action.title,
      category: action.category,
      coords,
    });
    setLastBlackoutDoneId(action.id);
    window.setTimeout(() => {
      setLastBlackoutDoneId((prev) => (prev === action.id ? null : prev));
    }, 1800);
  };

  const handleOpenEditPillars = () => {
    const initialDrafts: Record<string, string> = {};
    for (const p of DAILY_PILLARS) {
      initialDrafts[p.id] = adaptivePillars[p.id]?.text ?? getPillarMicroAction(p, customMicroActions);
    }
    setMicroActionDrafts(initialDrafts);
    setPillarsPanelTab('pillars');
    setIsEditingPillars(true);
    soundEngine.playClick();
  };

  const handleSavePillarMicroActions = () => {
    const nextCustom: Record<string, string> = {};
    for (const p of DAILY_PILLARS) {
      const trimmed = (microActionDrafts[p.id] ?? '').trim();
      const adaptiveBase = adaptivePillars[p.id]?.baseText ?? p.task;
      if (trimmed.length > 0 && trimmed !== p.task && trimmed !== adaptiveBase) {
        nextCustom[p.id] = trimmed;
      }
    }
    setCustomMicroActions(nextCustom);
    onUpdateCustomPillarTasks?.(nextCustom);
    notifyDailyStorageChanged();
    setIsEditingPillars(false);
    soundEngine.playClick();
  };

  const handleResetPillarMicroActions = () => {
    const defaultDrafts: Record<string, string> = {};
    for (const p of DAILY_PILLARS) {
      defaultDrafts[p.id] = adaptivePillars[p.id]?.baseText ?? p.task;
    }
    setMicroActionDrafts(defaultDrafts);
    setCustomMicroActions({});
    onUpdateCustomPillarTasks?.({});
    notifyDailyStorageChanged();
    soundEngine.playClick();
  };

  const handleTogglePillar = (
    pillarId: DailyPillarItem['id'],
    e?: React.MouseEvent<HTMLElement>
  ) => {
    const currentKey = getLocalDateKey();
    const baseState: Record<string, boolean> =
      currentKey !== pillarsDateKey
        ? (() => {
            const raw = state.dailyPillarsByDate?.[currentKey] ?? {};
            const out: Record<string, boolean> = {};
            for (const p of DAILY_PILLARS) out[p.id] = Boolean(raw[p.id]);
            return out;
          })()
        : completedPillars;
    if (currentKey !== pillarsDateKey) {
      setPillarsDateKey(currentKey);
    }
    const willComplete = !baseState[pillarId];
    if (willComplete) {
      soundEngine.playClick();
      if (!mainStep.completed) {
        setShowMainStepNudge(true);
      }
    }
    const nextState: Record<string, boolean> = {
      ...baseState,
      [pillarId]: willComplete,
    };
    setCompletedPillars(nextState);
    notifyDailyStorageChanged();

    let coords: { x: number; y: number } | undefined;
    if (e) {
      if (e.clientX > 0 || e.clientY > 0) {
        coords = { x: e.clientX, y: e.clientY };
      } else if (e.currentTarget) {
        const rect = e.currentTarget.getBoundingClientRect();
        coords = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      }
    }

    const toggledPillar = DAILY_PILLARS.find((p) => p.id === pillarId);
    if (toggledPillar && onLogPillarToggle) {
      const nextCompletedCount = DAILY_PILLARS.filter((p) => Boolean(nextState[p.id])).length;
      const resolved = adaptivePillars[pillarId];
      const microActionText = resolved?.text ?? getPillarMicroAction(toggledPillar, customMicroActions);
      onLogPillarToggle({
        pillarId: toggledPillar.id,
        time: toggledPillar.time,
        title: toggledPillar.title,
        task: microActionText,
        reason: resolved?.reason,
        artifactUrl: todayPillarArtifacts[pillarId],
        completed: willComplete,
        completedCount: nextCompletedCount,
        totalCount: DAILY_PILLARS.length,
        dateKey: currentKey,
        coords,
      });
    }
  };

  const levelInfo = getLevelInfo(state.totalXp, state);
  const systemCascade = evaluateSystemCascade(state);
  const sleepInfo = getSleepMultiplier(state.owner.sleepHours);
  const moraleMult = systemCascade.effectiveMoraleMult;
  const streakMult = systemCascade.effectiveStreakMult;
  const relapseInfo = getRelapseMultiplier(state.relapseControl);
  const effective = computeEffectiveStats(state);

  const remainingDebt = state.finance.debts.reduce((s, d) => s + d.remaining, 0);
  const weightDelta = Number((state.owner.weightKg - BASELINE_WEIGHT_KG).toFixed(1));
  const weightSign = weightDelta > 0 ? '+' : '';
  const heightM = Math.max(1.4, state.owner.heightCm / 100);
  const bmi = Number((state.owner.weightKg / (heightM * heightM)).toFixed(1));

  const activeRelapse = state.relapseControl.history.find(
    (r) => r.id === state.relapseControl.activeRelapseId && !r.resolved
  );
  const recoverySummary = activeRelapse ? getRecoveryQuestProgressSummary(activeRelapse) : null;

  // Equipped owned items
  const equippedItems = state.inventory.filter((i) => i.owned && i.equipped);
  const featuredEquippedItem =
    (state.activeEquippedItemId
      ? equippedItems.find((i) => i.id === state.activeEquippedItemId)
      : null) ??
    equippedItems.find((i) => Boolean(i.photoDataUrl)) ??
    equippedItems[0] ??
    null;

  // Real uploaded body/weight progress photos (newest first)
  const progressPhotos = [...state.weightHistory]
    .filter((m) => Boolean(m.photoDataUrl))
    .reverse();
  const safeProgressIdx =
    progressPhotos.length > 0 ? Math.min(selectedProgressIdx, progressPhotos.length - 1) : 0;
  const featuredProgressPhoto = progressPhotos[safeProgressIdx] ?? null;

  const viewMode: AvatarViewMode =
    state.avatarViewMode === 'progress_photo' || state.avatarViewMode === 'equipped_photo'
      ? state.avatarViewMode
      : 'classic_avatar';

  const avatarSrc = state.avatarMode === 'equipped' ? EQUIPPED_AVATAR_IMG : STARTER_AVATAR_IMG;
  const avatarAlt =
    state.avatarMode === 'equipped'
      ? 'Владимир — в экипировке на постаменте RPG OS'
      : 'Владимир — стартовый образ на постаменте RPG OS';

  const handleProgressFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingProgress(true);
    setPhotoUploadError(null);
    try {
      const compressed = await compressImageFile(file, 760, 0.72);
      const safePhoto = sanitizePhotoForStorage(compressed.dataUrl);
      if (safePhoto.dropped || !safePhoto.photoDataUrl) {
        soundEngine.playError();
        setPhotoUploadError('Фото прогресса слишком тяжёлое для синхронизации — выберите более лёгкое изображение.');
        return;
      }
      onQuickAddProgressPhoto(safePhoto.photoDataUrl);
      setSelectedProgressIdx(0);
    } catch (err) {
      soundEngine.playError();
      setPhotoUploadError(
        err instanceof Error ? err.message : 'Не удалось обработать фото прогресса.'
      );
    } finally {
      setUploadingProgress(false);
    }
  };

  const handleEquippedItemFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !featuredEquippedItem) return;
    setUploadingItemPhoto(true);
    setPhotoUploadError(null);
    try {
      const compressed = await compressImageFile(file, 720, 0.7);
      const safePhoto = sanitizePhotoForStorage(compressed.dataUrl);
      if (safePhoto.dropped || !safePhoto.photoDataUrl) {
        soundEngine.playError();
        setPhotoUploadError('Фото вещи слишком тяжёлое для синхронизации — выберите более лёгкое изображение.');
        return;
      }
      onSetItemPhoto(featuredEquippedItem.id, safePhoto.photoDataUrl);
    } catch (err) {
      soundEngine.playError();
      setPhotoUploadError(
        err instanceof Error ? err.message : 'Не удалось обработать фото вещи.'
      );
    } finally {
      setUploadingItemPhoto(false);
    }
  };

  const buildCharacterReportText = (): string => {
    const statsLine = (Object.keys(STAT_META) as StatKey[])
      .map((k) => `${STAT_META[k].label}: ${Math.round(effective.confirmedTotal[k])}`)
      .join(' · ');
    const recentEvents = state.eventLog
      .slice(0, 3)
      .map((ev) => `- [${ev.timestamp}] ${ev.title}${ev.xpDelta ? ` (+${ev.xpDelta} XP)` : ''}`)
      .join('\n');

    const pillarsSummary = DAILY_PILLARS.map((p) => {
      const text = adaptivePillars[p.id]?.text ?? getPillarMicroAction(p, customMicroActions);
      const art = todayPillarArtifacts[p.id];
      return `${completedPillars[p.id] ? '[✓]' : '[ ]'} ${p.time} ${p.title} (${text}${art ? ` · ${art}` : ''})`;
    }).join(' · ');

    return [
      `=== ОТЧЁТ · ЖАДНЫЕ ИГРЫ — RPG OS ===`,
      `Игрок: ${state.owner.name} (${state.owner.age} лет) · Старт: ${state.owner.startDate}`,
      `Антропометрия: Рост ${state.owner.heightCm} см (база ${BASELINE_HEIGHT_CM}) · Вес ${state.owner.weightKg.toFixed(1)} кг (${weightSign}${weightDelta} кг от ${BASELINE_WEIGHT_KG}, ИМТ ${bmi})`,
      `Главный шаг дня (${mainStep.completed ? '✓ выполнен' : 'в работе'} · ${pillarsDateKey}): ${displayedMainStepText}${mainStep.artifactUrl ? ` · Артефакт: ${mainStep.artifactUrl}` : ''}`,
      `4 Столпа · Минимум дня (${completedPillarsCount}/${DAILY_PILLARS.length} · ${pillarsDateKey}): ${pillarsSummary}`,
      `Фото формы: ${progressPhotos.length} шт · Надето вещей: ${equippedItems.length}${featuredEquippedItem ? ` (фокус: ${featuredEquippedItem.name}${featuredEquippedItem.photoDataUrl ? ', реальное фото' : ', без фото'})` : ''}`,
      `Прогресс: Ур. ${levelInfo.level} (${state.totalXp} XP · до Ур. ${levelInfo.level + 1}: ${levelInfo.progressPct}%${levelInfo.gateBlocked ? ` · ВОРОТА ЗАКРЫТЫ, запас +${levelInfo.overflowXp} XP` : ''}) · Общий рейтинг: ${effective.confirmedAverageRating}/100`,
      `Статы: ${statsLine}`,
      `База тела: Подтягивания ${state.benchmarks.pullups}/${state.benchmarks.pullupsGoal} · Отжимания ${state.benchmarks.pushups} · Приседания 60с ${state.benchmarks.squats60s} · Ходьба сегодня ${state.todayWalkingMinutes} мин`,
      `Контур и ресурсы: ${systemCascade.contourLabel} · HP ${systemCascade.effectiveHp} / Mana ${systemCascade.effectiveMana} / Дух ${systemCascade.effectiveSpirit} · Сон ${state.owner.sleepHours.toFixed(1)} ч (${sleepInfo.multiplier}×) · Серия ${state.streakDays} дн (${streakMult.toFixed(2)}×) · Мораль ${moraleMult.toFixed(2)}× · Срыв/возврат: ${relapseInfo.label}`,
      `Финансы и YouTube: Долги ${remainingDebt} грн (старт ${START_DEBT_UAH} грн) · Доход AI $${state.finance.monthlyIncomeUsd}/$${state.finance.monthlyIncomeGoalUsd} · «${state.youtube.channelName}»: ${state.youtube.subscribers}/${state.youtube.subscribersGoal} подп., ${state.youtube.watchHours}/${state.youtube.watchHoursGoal} ч`,
      recentEvents ? `Последние записи Хроники:\n${recentEvents}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  };

  const handleCopyReport = async () => {
    const text = buildCharacterReportText();
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error('Clipboard unavailable');
      }
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setReportCopied(true);
    window.setTimeout(() => setReportCopied(false), 2400);
  };

  const moralePctLabel = Math.round((moraleMult - 1) * 100);
  const moraleCappedByCascade = state.moraleBoostActive && moraleMult < 1.15;
  const rawStreakMult = Number((1 + Math.min(0.35, Math.max(0, state.streakDays) * 0.05)).toFixed(2));
  const streakCappedByCascade = streakMult < rawStreakMult;

  const buffs = [
    {
      id: 'relapse',
      isDebuff: relapseInfo.isDebuff || relapseInfo.isStabilizing,
      label: relapseInfo.isDebuff
        ? `Срыв ${relapseInfo.multiplier.toFixed(2)}×${recoverySummary ? ` (${recoverySummary.completedSteps}/3)` : ''}`
        : relapseInfo.isStabilizing
          ? `Стабилизация ${relapseInfo.multiplier.toFixed(2)}× (${state.relapseControl.cleanDaysStreak}/3д)`
          : `Чистый · ${state.relapseControl.cleanDaysStreak}д`,
      detail: relapseInfo.isDebuff
        ? `Активен дебафф срыва (${relapseInfo.multiplier.toFixed(2)}× · сеты 0% · ворота закрыты). Прошлый XP и история сохранены. 3-шаговый Квест возврата: шаг ${recoverySummary ? `${recoverySummary.completedSteps}/3` : '1/3'} — «${activeRelapse?.recoveryQuest ?? 'Закройте 3 шага возврата во вкладке День и Сезон'}».`
        : relapseInfo.isStabilizing
          ? `${relapseInfo.label}. После закрытия 3-шагового возврата контур плавно разгоняется: 0.92× и сеты 50% до 3 чистых дней подряд.`
          : `Чистый контур (множитель срыва 1.00× · сеты 100%). Серия чистых дней: ${state.relapseControl.cleanDaysStreak}.`,
      icon: relapseInfo.isDebuff || relapseInfo.isStabilizing ? AlertTriangle : ShieldCheck,
    },
    {
      id: 'sleep',
      isDebuff: sleepInfo.isDebuff,
      label: sleepInfo.isDebuff ? `Недосып ${sleepInfo.multiplier}×` : `Сон ${sleepInfo.multiplier}×`,
      detail: `${state.owner.sleepHours.toFixed(1)} ч (${state.owner.sleepWindow}) · ${sleepInfo.label}${sleepInfo.isDebuff ? ' · потолок Mana снижен до 72, HP −10.' : ''}`,
      icon: Moon,
    },
    {
      id: 'morale',
      isDebuff: moraleCappedByCascade,
      label:
        moralePctLabel > 0
          ? `Мораль +${moralePctLabel}%${moraleCappedByCascade ? ' (кап)' : ''}`
          : state.moraleBoostActive
            ? 'Мораль 1.0× (снята)'
            : 'Мораль 1.0×',
      detail: moraleCappedByCascade
        ? `Бафф морали включён, но каскад ограничил его до ${moraleMult.toFixed(2)}× (срыв, Дух < 35 или тяжёлый недосып < 6 ч).`
        : state.moraleBoostActive
          ? 'Бафф «Поднятый моральный дух»: +15% к обучению и росту статов (нажмите, чтобы переключить).'
          : 'Нейтральный настрой (1.0×). Нажмите, чтобы активировать бафф морали.',
      icon: Flame,
      clickable: true,
    },
    {
      id: 'streak',
      isDebuff: streakCappedByCascade,
      label: `Серия ${state.streakDays} дн (${streakMult.toFixed(2)}×)`,
      detail: streakCappedByCascade
        ? `Серия ${state.streakDays} дн. (база ${rawStreakMult.toFixed(2)}×) ограничена каскадом до ${streakMult.toFixed(2)}× (срыв или низкий Дух < 35).`
        : `Бонус серийности: +${Math.round((streakMult - 1) * 100)}% к опыту (максимум +35% за 7+ дней).`,
      icon: TrendingUp,
    },
    ...(state.owner.blackoutMode
      ? [
          {
            id: 'season',
            isDebuff: true,
            label: 'Блэкаут · План Б',
            detail:
              'Каскад Блэкаут / План Б активен: автономные блоки (тело, дорога 3 км, медитация) ×1.12 и +2 Дух; онлайн/экранные задачи ×0.88 и повышенный расход Mana.',
            icon: Zap,
          },
        ]
      : []),
    ...(levelInfo.gateBlocked
      ? [
          {
            id: 'level_gate',
            isDebuff: true,
            label: `Ворота Ур.${levelInfo.level + 1} (+${levelInfo.overflowXp} XP)`,
            detail: `XP для Ур. ${levelInfo.level + 1} уже набран (запас +${levelInfo.overflowXp} XP), но переход закрыт воротами. Не хватает: ${(levelInfo.nextLevelGate?.missingRequirements ?? []).map((r) => r.label).join('; ')}.`,
            icon: Shield,
          },
        ]
      : []),
  ];

  const hpDisplay = state.goalPreviewStr75 ? 96 : systemCascade.effectiveHp;
  const manaDisplay = state.goalPreviewStr75 ? 92 : systemCascade.effectiveMana;
  const spiritDisplay = state.goalPreviewStr75 ? 98 : systemCascade.effectiveSpirit;

  const combinedMult =
    (state.lastAutoDifficulty?.c && state.lastAutoDifficulty.c > 0 ? state.lastAutoDifficulty.c : 1.0) *
    systemCascade.sleepMult *
    systemCascade.effectiveMoraleMult *
    systemCascade.effectiveStreakMult *
    systemCascade.relapseMult;

  const realityComparisons = [
    {
      label: 'Вес тела',
      before: `${BASELINE_WEIGHT_KG} кг`,
      after: state.goalPreviewStr75 ? '~81.0 кг (цель)' : `${state.owner.weightKg.toFixed(1)} кг`,
    },
    {
      label: 'Подтягивания',
      before: '0',
      after: state.goalPreviewStr75
        ? `${state.benchmarks.pullupsGoal}+ (цель)`
        : `${state.benchmarks.pullups} / ${state.benchmarks.pullupsGoal}`,
    },
    {
      label: 'Отж. / Присед',
      before: '8 / 25',
      after: `${state.benchmarks.pushups} / ${state.benchmarks.squats60s}`,
    },
    {
      label: 'Босс долгов',
      before: `${START_DEBT_UAH} грн`,
      after: `${remainingDebt} грн`,
    },
  ];

  return (
    <section className="deco-panel rounded-xl p-3.5 sm:p-5 flex flex-col gap-3.5">
      {/* Hidden native inputs for real progress photo & item photo */}
      <input
        ref={progressFileInputRef}
        type="file"
        accept="image/*"
        onChange={handleProgressFileSelected}
        className="hidden"
      />
      <input
        ref={itemFileInputRef}
        type="file"
        accept="image/*"
        onChange={handleEquippedItemFileSelected}
        className="hidden"
      />

      {photoUploadError && (
        <div className="rounded-lg bg-rose-950/60 border border-rose-500/50 px-3 py-2 text-xs text-rose-200 flex items-center justify-between gap-2">
          <span>{photoUploadError}</span>
          <button
            type="button"
            onClick={() => setPhotoUploadError(null)}
            className="text-rose-300 hover:text-white shrink-0 font-bold"
            aria-label="Скрыть ошибку фото"
          >
            ✕
          </button>
        </div>
      )}

      {/* Header Row: Local Coin Emblem + Owner Identity + Mobile Collapse Toggle */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/logo-zhif-coin.png"
            alt="Эмблема Усатый ЖИФ"
            className="w-10 h-10 sm:w-11 sm:h-11 rounded-full border-2 border-[#C88A3B] shadow-md object-cover bg-[#0B2017] shrink-0"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2
                className={`font-display font-bold tracking-wide text-[#E6B566] truncate ${
                  state.recordingMode ? 'text-2xl sm:text-3xl' : 'text-xl sm:text-2xl'
                }`}
              >
                {state.owner.name}
              </h2>
              <span className="text-xs sm:text-sm font-mono text-[#F4EFE6] tabular-nums whitespace-nowrap font-bold">
                Ур. {levelInfo.level}
              </span>
            </div>
            <p className="text-xs text-[#CFE2D7]/80 truncate">
              {state.owner.age} лет · {state.owner.heightCm} см · {state.owner.weightKg.toFixed(1)} кг · Факт{' '}
              <span className="font-mono text-[#E6B566] tabular-nums">
                {effective.confirmedAverageRating}/100
              </span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setMobileExpanded((v) => !v)}
          className="lg:hidden btn-3d-navy rounded-lg px-2.5 min-h-[40px] flex items-center gap-1 text-xs text-slate-200 shrink-0"
          aria-expanded={mobileExpanded}
        >
          <span>{mobileExpanded ? 'Свернуть' : 'Аватар'}</span>
          {mobileExpanded ? (
            <ChevronUp className="w-4 h-4 text-[#f5d77f]" />
          ) : (
            <ChevronDown className="w-4 h-4 text-[#f5d77f]" />
          )}
        </button>
      </div>

      {/* Honest Point A Reality Line */}
      <p className="recording-hide text-[11px] text-slate-400 leading-relaxed border-b border-slate-800/80 pb-2.5">
        <span className="text-slate-200 font-semibold">Контур:</span> {state.personalProfile.focusMission}
      </p>

      {/* Active Buffs & Debuffs Strip */}
      <div className="flex flex-wrap items-center gap-1.5">
        {buffs.map((b) => {
          const Icon = b.icon;
          const isSelected = activeBuffDetail === b.id;
          return (
            <button
              key={b.id}
              type="button"
              onClick={() => {
                if (b.id === 'morale') {
                  onToggleMorale();
                }
                setActiveBuffDetail(isSelected ? null : b.id);
              }}
              className={`min-h-[34px] px-2.5 py-1 rounded-md border text-[11px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                b.isDebuff
                  ? 'bg-rose-950/60 border-rose-500/45 text-rose-200 hover:border-rose-400'
                  : 'bg-[#d4af37]/12 border-[#d4af37]/45 text-[#f5d77f] hover:border-[#f5d77f]'
              }`}
              title={b.detail}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="tabular-nums">{b.label}</span>
            </button>
          );
        })}
      </div>

      {activeBuffDetail && (
        <div className="rounded-lg bg-[#060a14]/85 border border-[#d4af37]/30 px-3 py-2 text-xs text-slate-200 leading-relaxed">
          {buffs.find((b) => b.id === activeBuffDetail)?.detail}
        </div>
      )}

      {/* 4 Pillars · Collapsible HUD Drawer (Daily Minimum & 06:30–23:00 Schedule) */}
      <div className="rounded-lg bg-[#0B2017]/92 border border-[#C88A3B]/45 hud-bevel p-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              setPillarsDrawerOpen((v) => !v);
            }}
            aria-expanded={pillarsDrawerOpen}
            className="flex items-center gap-1.5 min-w-0 text-left group"
          >
            {pillarsDrawerOpen ? (
              <ChevronUp className="w-3.5 h-3.5 text-[#E6B566] shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-[#E6B566] shrink-0" />
            )}
            <span className="text-xs font-semibold tracking-wide text-[#E6B566] group-hover:text-[#F4EFE6] truncate">
              {pillarsPanelTab === 'pillars'
                ? '4 Столпа · Минимум дня'
                : 'Распорядок 06:30–23:00'}
            </span>
          </button>
          <div className="flex flex-wrap items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleDownloadPillarsIcs}
              title="Экспортировать 4 Столпа в календарь (.ics) с отметками [ВЫПОЛНЕНО]"
              aria-label="В календарь (.ics)"
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium transition-all duration-200 active:scale-95 ${
                icsDownloaded
                  ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200'
                  : 'bg-[#080f20] border-slate-700/80 text-slate-300 hover:border-[#d4af37]/60 hover:text-[#f5d77f]'
              }`}
            >
              {icsDownloaded ? (
                <Check className="w-3 h-3 shrink-0" />
              ) : (
                <CalendarPlus className="w-3 h-3 shrink-0" />
              )}
              <span>{icsDownloaded ? '.ics скачан' : 'В календарь (.ics)'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleCopyDailyPlanReport()}
              title="Скопировать готовый отчёт о выполнении плана дня в буфер обмена"
              aria-label="Скопировать отчёт дня"
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium transition-all duration-200 active:scale-95 ${
                dailyReportCopied
                  ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200'
                  : 'bg-[#080f20] border-slate-700/80 text-slate-300 hover:border-[#d4af37]/60 hover:text-[#f5d77f]'
              }`}
            >
              {dailyReportCopied ? (
                <Check className="w-3 h-3 shrink-0" />
              ) : (
                <Copy className="w-3 h-3 shrink-0" />
              )}
              <span>{dailyReportCopied ? 'Скопировано' : 'Отчёт дня'}</span>
            </button>

            <button
              type="button"
              onClick={handleToggleBlackoutContour}
              title="Автономный план Б при блэкауте (без света и сети)"
              aria-pressed={blackoutPanelActive}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium transition-all duration-200 active:scale-95 ${
                blackoutPanelActive
                  ? 'bg-amber-500/20 border-amber-400/70 text-amber-200'
                  : 'bg-[#080f20] border-slate-700/80 text-slate-400 hover:border-amber-400/50 hover:text-amber-200'
              }`}
            >
              <Zap className="w-3 h-3 shrink-0" />
              <span>Блэкаут</span>
            </button>

            {pillarsPanelTab === 'pillars' && (
              <button
                type="button"
                onClick={() =>
                  isEditingPillars ? setIsEditingPillars(false) : handleOpenEditPillars()
                }
                title={
                  isEditingPillars
                    ? 'Закрыть редактирование микро-задач'
                    : 'Редактировать формулировки микро-задач'
                }
                aria-label={
                  isEditingPillars
                    ? 'Закрыть редактирование микро-задач'
                    : 'Редактировать формулировки микро-задач'
                }
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium transition-all duration-200 active:scale-95 ${
                  isEditingPillars
                    ? 'bg-[#d4af37]/25 border-[#f5d77f] text-[#fff1b8]'
                    : 'bg-[#080f20] border-slate-700/80 text-slate-300 hover:border-[#d4af37]/60 hover:text-[#f5d77f]'
                }`}
              >
                {isEditingPillars ? (
                  <X className="w-3 h-3" />
                ) : (
                  <Edit3 className="w-3 h-3" />
                )}
                <span className="hidden sm:inline">
                  {isEditingPillars ? 'Отмена' : 'Правка'}
                </span>
              </button>
            )}
            {notificationPermission !== 'unsupported' && (
              <button
                type="button"
                onClick={handleToggleNotifications}
                disabled={notificationPermission === 'denied'}
                title={
                  notificationPermission === 'denied'
                    ? 'Уведомления заблокированы в настройках браузера'
                    : notificationsActive
                      ? 'Уведомления о Столпах включены (нажмите, чтобы выключить)'
                      : 'Включить браузерные напоминания о времени Столпов'
                }
                aria-label={
                  notificationsActive
                    ? 'Выключить уведомления о Столпах'
                    : 'Включить уведомления о Столпах'
                }
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium transition-all duration-200 active:scale-95 ${
                  notificationPermission === 'denied'
                    ? 'bg-slate-900/70 border-slate-800 text-slate-500 cursor-not-allowed'
                    : notificationsActive
                      ? 'bg-[#d4af37]/20 border-[#f5d77f]/65 text-[#f5d77f] hover:bg-[#d4af37]/30'
                      : 'bg-[#080f20] border-slate-700/80 text-slate-400 hover:border-[#d4af37]/50 hover:text-[#f5d77f]'
                }`}
              >
                {notificationsActive ? (
                  <Bell className="w-3 h-3" />
                ) : (
                  <BellOff className="w-3 h-3" />
                )}
                <span className="hidden sm:inline">
                  {notificationPermission === 'denied'
                    ? 'Запрет'
                    : notificationsActive
                      ? 'ВКЛ'
                      : 'Напомнить'}
                </span>
              </button>
            )}
            <span
              className={`px-2 py-0.5 rounded border text-[11px] font-mono font-bold tabular-nums shrink-0 ${
                completedPillarsCount === DAILY_PILLARS.length
                  ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                  : 'bg-[#C88A3B]/15 border-[#C88A3B]/50 text-[#E6B566]'
              }`}
            >
              {completedPillarsCount}/{DAILY_PILLARS.length}
            </span>
          </div>
        </div>

        {!pillarsDrawerOpen && (
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              setPillarsDrawerOpen(true);
            }}
            className="w-full text-left rounded bg-[#081711]/85 border border-[#5C4018]/70 hover:border-[#C88A3B]/70 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] text-[#CFE2D7]"
          >
            <span className="truncate">
              <strong className="text-[#E6B566]">Шаг дня:</strong>{' '}
              {mainStep.completed ? '✓ ' : ''}
              {displayedMainStepText}
            </span>
            <span className="text-[10px] font-mono text-[#E6B566] shrink-0">Открыть ящик</span>
          </button>
        )}

        {pillarsDrawerOpen && (
          <div className="space-y-2">
        {/* Compact Switcher: 4 Pillars | Daily Schedule 06:30–23:00 */}
        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            onClick={() => {
              setPillarsPanelTab('pillars');
              soundEngine.playClick();
            }}
            className={`min-h-[30px] px-2 rounded border text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-all ${
              pillarsPanelTab === 'pillars'
                ? 'bg-[#d4af37]/20 border-[#f5d77f]/70 text-[#f5d77f]'
                : 'bg-[#080f20]/85 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
            }`}
          >
            <Check className="w-3 h-3 shrink-0" />
            <span>4 Столпа</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setPillarsPanelTab('schedule');
              setIsEditingPillars(false);
              soundEngine.playClick();
            }}
            className={`min-h-[30px] px-2 rounded border text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-all ${
              pillarsPanelTab === 'schedule'
                ? 'bg-[#d4af37]/20 border-[#f5d77f]/70 text-[#f5d77f]'
                : 'bg-[#080f20]/85 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
            }`}
          >
            <Clock className="w-3 h-3 shrink-0" />
            <span className="truncate">Распорядок 06:30–23:00</span>
          </button>
        </div>

        <div className="h-1.5 w-full rounded-sm bg-[#04070f] border border-slate-800 overflow-hidden">
          <div
            className={`h-full transition-[width] duration-300 ${
              completedPillarsCount === DAILY_PILLARS.length
                ? 'bg-gradient-to-r from-emerald-500 to-teal-300'
                : 'bg-gradient-to-r from-[#8f6b00] via-[#d4af37] to-[#f5d77f]'
            }`}
            style={{ width: `${(completedPillarsCount / DAILY_PILLARS.length) * 100}%` }}
          />
        </div>

        {pillarsPanelTab === 'pillars' ? (
          <div className="space-y-1.5">
            {/* Highlighted Main Step of the Day (Anti-farm Priority Anchor) */}
            <div
              className={`rounded-md border p-2 space-y-1.5 transition-all duration-300 ${
                mainStep.completed
                  ? 'bg-emerald-950/35 border-emerald-400/60'
                  : 'bg-[#d4af37]/10 border-[#f5d77f]/75 shadow-[0_0_16px_rgba(212,175,55,0.16)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Star
                    className={`w-3.5 h-3.5 shrink-0 ${
                      mainStep.completed ? 'text-emerald-300' : 'text-[#f5d77f]'
                    }`}
                  />
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#f5d77f] truncate">
                    Главный шаг дня (Деньги / Продукт)
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <span className="px-1.5 py-[1px] rounded border border-[#d4af37]/50 bg-[#060a14]/80 text-[9px] font-mono text-[#f5d77f] tabular-nums">
                    +50 XP · 1.2×
                  </span>
                  {!mainStep.completed && adaptiveMainStep.totalVariants > 1 && (
                    <button
                      type="button"
                      onClick={handleCycleMainStepVariant}
                      className="h-6 px-1.5 rounded border border-slate-700/80 bg-[#080f20] text-[9px] text-slate-300 hover:border-[#f5d77f] hover:text-[#f5d77f] flex items-center gap-1"
                      title="Подобрать другой вариант главного шага из открытых целей и задач"
                    >
                      <RefreshCw className="w-2.5 h-2.5" />
                      <span className="hidden sm:inline">Другой</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleOpenArtifactEditor('main_step')}
                    className={`w-6 h-6 rounded border flex items-center justify-center ${
                      mainStep.artifactUrl || editingArtifactTarget === 'main_step'
                        ? 'border-sky-400/70 bg-sky-950/60 text-sky-300'
                        : 'border-slate-700/80 bg-[#080f20] text-slate-300 hover:border-sky-400 hover:text-sky-300'
                    }`}
                    title="Прикрепить ссылку-артефакт (GitHub, документ)"
                    aria-label="Прикрепить ссылку-артефакт к главному шагу"
                  >
                    <Link2 className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      isEditingMainStep ? setIsEditingMainStep(false) : handleOpenEditMainStep()
                    }
                    className="w-6 h-6 rounded border border-slate-700/80 bg-[#080f20] text-slate-300 hover:border-[#f5d77f] hover:text-[#f5d77f] flex items-center justify-center"
                    title={
                      isEditingMainStep ? 'Отменить правку главного шага' : 'Изменить главный шаг дня'
                    }
                    aria-label="Изменить главный шаг дня"
                  >
                    {isEditingMainStep ? (
                      <X className="w-3 h-3" />
                    ) : (
                      <Edit3 className="w-3 h-3" />
                    )}
                  </button>
                </div>
              </div>

              {isEditingMainStep ? (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={mainStepDraft}
                    onChange={(e) => setMainStepDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleSaveMainStepText();
                      }
                    }}
                    placeholder="Главный денежный или продуктовый шаг на сегодня..."
                    aria-label="Текст главного шага дня"
                    className="flex-1 min-w-0 min-h-[30px] rounded bg-[#04070f] border border-[#d4af37]/60 px-2 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#f5d77f]"
                  />
                  <button
                    type="button"
                    onClick={handleSaveMainStepText}
                    className="btn-3d-gold min-h-[30px] px-2.5 rounded text-[10px] flex items-center gap-1 shrink-0"
                  >
                    <Save className="w-3 h-3" />
                    <span>Ок</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-1">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={mainStep.completed}
                    onClick={(e) => handleToggleMainStep(e)}
                    className="group w-full flex items-start gap-2.5 text-left cursor-pointer select-none focus:outline-none"
                  >
                    <span className="relative mt-0.5 flex items-center justify-center shrink-0">
                      <span
                        aria-hidden="true"
                        className={`w-[18px] h-[18px] rounded-[4px] border flex items-center justify-center transition-all duration-200 ease-out group-hover:scale-105 group-active:scale-90 ${
                          mainStep.completed
                            ? 'bg-gradient-to-br from-emerald-400 to-teal-300 border-emerald-200 text-[#060a14] shadow-[0_0_10px_rgba(16,185,129,0.45)]'
                            : 'bg-[#04070f] border-[#f5d77f] group-hover:border-[#fff1b8]'
                        }`}
                      >
                        <Check
                          className={`w-3 h-3 stroke-[3] transition-all duration-200 ${
                            mainStep.completed ? 'opacity-100 scale-100' : 'opacity-0 scale-50'
                          }`}
                        />
                      </span>
                    </span>
                    <div className="min-w-0">
                      <span
                        className={`block text-[11px] leading-snug font-medium ${
                          mainStep.completed
                            ? 'text-emerald-200 line-through decoration-emerald-400/60'
                            : 'text-slate-100'
                        }`}
                      >
                        {displayedMainStepText}
                      </span>
                      <span className="block text-[9.5px] text-slate-400 leading-snug mt-0.5">
                        ↳ {displayedMainStepReason}
                      </span>
                    </div>
                  </button>

                  {mainStep.artifactUrl && (
                    <div className="pl-7">
                      <a
                        href={mainStep.artifactUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-950/60 border border-sky-500/40 text-[10px] text-sky-200 hover:border-sky-300 hover:text-white transition-colors max-w-full"
                      >
                        <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                        <span className="truncate">{formatArtifactLabel(mainStep.artifactUrl)}</span>
                      </a>
                    </div>
                  )}
                </div>
              )}

              {editingArtifactTarget === 'main_step' && (
                <div className="space-y-1 pt-1 border-t border-slate-800/80">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="url"
                      value={artifactUrlDraft}
                      onChange={(e) => {
                        setArtifactUrlDraft(e.target.value);
                        setArtifactUrlError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSaveArtifactForTarget('main_step');
                        }
                      }}
                      placeholder="https://github.com/... или ссылка на документ"
                      aria-label="URL артефакта для главного шага"
                      className="flex-1 min-w-0 min-h-[28px] rounded bg-[#04070f] border border-sky-500/50 px-2 py-0.5 text-[10px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-300"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveArtifactForTarget('main_step')}
                      className="btn-3d-gold min-h-[28px] px-2 rounded text-[10px] shrink-0"
                    >
                      Сохранить
                    </button>
                  </div>
                  {artifactUrlError && (
                    <div className="text-[10px] text-rose-300">{artifactUrlError}</div>
                  )}
                </div>
              )}

              {!mainStep.completed && (showMainStepNudge || completedPillarsCount > 0) && (
                <div className="rounded bg-amber-950/50 border border-amber-400/45 px-2 py-1 text-[10px] text-amber-200 leading-snug flex items-center gap-1.5">
                  <AlertTriangle className="w-3 h-3 text-amber-300 shrink-0" />
                  <span>Не забудь закрыть главный шаг дня до конца фокус-окна</span>
                </div>
              )}
            </div>

            {DAILY_PILLARS.map((pillar) => {
              const isDone = Boolean(completedPillars[pillar.id]);
              const isPriority = !isDone && priorityPillar?.pillarId === pillar.id;
              const priorityTone = isPriority ? priorityPillar.tone : null;
              const resolvedStep = adaptivePillars[pillar.id];
              const microActionText =
                resolvedStep?.text ?? getPillarMicroAction(pillar, customMicroActions);
              const pillarArtifactUrl = todayPillarArtifacts[pillar.id];
              const isEditingThisArtifact = editingArtifactTarget === pillar.id;

              const rowHighlightClass = isDone
                ? 'bg-emerald-950/30 border-emerald-500/40'
                : priorityTone === 'gold'
                  ? 'bg-[#d4af37]/14 border-[#f5d77f]/80 shadow-[0_0_18px_rgba(212,175,55,0.24)] ring-1 ring-[#d4af37]/30'
                  : priorityTone === 'amber'
                    ? 'bg-amber-950/35 border-amber-400/65 shadow-[0_0_14px_rgba(251,191,36,0.18)]'
                    : priorityTone === 'sky'
                      ? 'bg-sky-950/30 border-sky-400/50 shadow-[0_0_12px_rgba(56,189,248,0.16)]'
                      : 'bg-[#080f20]/90 border-slate-800/90 hover:border-[#d4af37]/35';

              const timeColorClass = isDone
                ? 'text-emerald-400/80'
                : priorityTone === 'gold'
                  ? 'text-[#fff1b8]'
                  : priorityTone === 'amber'
                    ? 'text-amber-300'
                    : priorityTone === 'sky'
                      ? 'text-sky-300'
                      : 'text-[#d4af37]';

              const titleColorClass = isDone
                ? 'text-emerald-200 line-through decoration-emerald-400/60'
                : priorityTone === 'gold'
                  ? 'text-[#f5d77f]'
                  : priorityTone === 'amber'
                    ? 'text-amber-200'
                    : priorityTone === 'sky'
                      ? 'text-sky-200'
                      : 'text-slate-100';

              const badgeColorClass =
                priorityTone === 'gold'
                  ? 'bg-[#d4af37]/25 border-[#f5d77f]/70 text-[#fff1b8]'
                  : priorityTone === 'amber'
                    ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                    : 'bg-sky-500/20 border-sky-400/55 text-sky-200';

              if (isEditingPillars) {
                return (
                  <div
                    key={pillar.id}
                    className="rounded-md border border-[#d4af37]/40 bg-[#080f20]/95 px-2.5 py-2 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-mono tabular-nums font-semibold text-[#d4af37]">
                          {pillar.time}
                        </span>
                        <span className="font-semibold text-[#f5d77f] truncate">
                          {pillar.title}
                        </span>
                      </div>
                      <span className="text-[9px] font-mono uppercase tracking-wider text-slate-500 shrink-0">
                        Микро-задача
                      </span>
                    </div>
                    <input
                      type="text"
                      value={microActionDrafts[pillar.id] ?? microActionText}
                      onChange={(e) =>
                        setMicroActionDrafts((prev) => ({
                          ...prev,
                          [pillar.id]: e.target.value,
                        }))
                      }
                      placeholder={pillar.task}
                      aria-label={`Микро-задача для ${pillar.title}`}
                      className="w-full min-h-[32px] rounded bg-[#04070f] border border-slate-700 px-2 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#f5d77f]"
                    />
                  </div>
                );
              }

              return (
                <div
                  key={pillar.id}
                  className={`rounded-md border px-2 py-1.5 space-y-1.5 transition-all duration-300 ${rowHighlightClass}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isDone}
                      onClick={(e) => handleTogglePillar(pillar.id, e)}
                      className="group flex items-start gap-2.5 min-w-0 flex-1 text-left cursor-pointer select-none focus:outline-none"
                    >
                      <span className="relative mt-0.5 flex items-center justify-center shrink-0">
                        <span
                          aria-hidden="true"
                          className={`w-[18px] h-[18px] rounded-[4px] border flex items-center justify-center transition-all duration-200 ease-out group-hover:scale-105 group-active:scale-90 group-focus-visible:ring-2 group-focus-visible:ring-[#f5d77f] group-focus-visible:ring-offset-1 group-focus-visible:ring-offset-[#060a14] ${
                            isDone
                              ? 'bg-gradient-to-br from-[#f5d77f] to-[#d4af37] border-[#fff1b8] text-[#060a14] shadow-[0_0_10px_rgba(212,175,55,0.45)] scale-100'
                              : isPriority
                                ? 'bg-[#04070f] border-[#f5d77f]/80 group-hover:border-[#fff1b8]'
                                : 'bg-[#04070f] border-[#d4af37]/50 group-hover:border-[#f5d77f]'
                          }`}
                        >
                          <Check
                            className={`w-3 h-3 stroke-[3] transition-all duration-200 ease-out ${
                              isDone ? 'opacity-100 scale-100' : 'opacity-0 scale-50'
                            }`}
                          />
                        </span>
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-snug">
                          <span className={`font-mono tabular-nums font-semibold ${timeColorClass}`}>
                            {pillar.time}
                          </span>
                          <span className={`font-semibold ${titleColorClass}`}>
                            {pillar.title}
                          </span>
                          {isPriority && priorityPillar && (
                            <span
                              className={`px-1.5 py-[1px] rounded border text-[9px] font-mono font-bold uppercase tracking-wider ${badgeColorClass}`}
                            >
                              {priorityPillar.label}
                            </span>
                          )}
                          {resolvedStep?.isMicroMode && !isDone && (
                            <span className="px-1.5 py-[1px] rounded border border-sky-400/50 bg-sky-950/60 text-sky-200 text-[9px] font-mono">
                              микро-шаг
                            </span>
                          )}
                        </div>
                        <p
                          className={`text-[10.5px] leading-snug mt-0.5 ${
                            isDone
                              ? 'text-slate-400 line-through'
                              : isPriority
                                ? 'text-slate-100'
                                : 'text-slate-300'
                          }`}
                        >
                          {microActionText}
                        </p>
                        {resolvedStep?.reason && (
                          <p className="text-[9.5px] text-slate-400/95 leading-snug mt-0.5">
                            ↳ {resolvedStep.reason}
                          </p>
                        )}
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0 self-start pt-0.5">
                      {isDone && (
                        <button
                          type="button"
                          onClick={() => handleDownloadSinglePillarIcs(pillar.id)}
                          className={`min-h-[26px] px-1.5 rounded border text-[10px] font-medium flex items-center gap-1 whitespace-nowrap transition-all active:scale-95 ${
                            singleIcsDownloadedId === pillar.id
                              ? 'bg-emerald-500/30 border-emerald-300 text-emerald-100'
                              : 'bg-emerald-950/50 border-emerald-500/45 text-emerald-200 hover:border-emerald-300'
                          }`}
                          title={`Скачать .ics на сегодня с пометкой [ВЫПОЛНЕНО] для «${pillar.title}»`}
                        >
                          {singleIcsDownloadedId === pillar.id ? (
                            <Check className="w-3 h-3 shrink-0" />
                          ) : (
                            <CalendarPlus className="w-3 h-3 shrink-0" />
                          )}
                          <span>
                            {singleIcsDownloadedId === pillar.id ? 'Скачано' : '.ics ✓'}
                          </span>
                        </button>
                      )}

                      {pillar.tab && (
                        <button
                          type="button"
                          onClick={() => onSelectTab(pillar.tab!)}
                          className={`${
                            priorityTone === 'gold'
                              ? 'btn-3d-gold'
                              : 'btn-3d-navy text-[#f5d77f]'
                          } min-h-[26px] px-2 rounded text-[10px] flex items-center gap-1 whitespace-nowrap shrink-0`}
                          title={`Перейти во вкладку «${pillar.tabLabel}»`}
                        >
                          <span>{pillar.tabLabel}</span>
                          <ArrowRight className="w-3 h-3 shrink-0" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Compact adaptive controls: Another Variant, Micro-Step Breakdown, Artifact URL */}
                  <div className="pl-7 flex flex-wrap items-center gap-1.5">
                    {!isDone && resolvedStep && resolvedStep.totalVariants > 1 && (
                      <button
                        type="button"
                        onClick={() => handleCyclePillarVariant(pillar.id)}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-700/80 bg-[#060a14]/90 text-[9.5px] text-slate-300 hover:border-[#d4af37]/60 hover:text-[#f5d77f] transition-colors"
                        title={`Другой прагматичный вариант (${resolvedStep.variantIndex + 1}/${resolvedStep.totalVariants})`}
                      >
                        <RefreshCw className="w-2.5 h-2.5 shrink-0" />
                        <span>Другой вариант</span>
                      </button>
                    )}

                    {!isDone && resolvedStep?.microVersion && !resolvedStep.isCustomOverride && (
                      <button
                        type="button"
                        onClick={() => handleTogglePillarMicro(pillar.id)}
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[9.5px] transition-colors ${
                          resolvedStep.isMicroMode
                            ? 'bg-sky-950/65 border-sky-400/60 text-sky-200'
                            : resolvedStep.stalling
                              ? 'bg-amber-950/50 border-amber-400/50 text-amber-200 hover:border-amber-300'
                              : 'bg-[#060a14]/90 border-slate-700/80 text-slate-300 hover:border-sky-400/60 hover:text-sky-200'
                        }`}
                        title={
                          resolvedStep.isMicroMode
                            ? 'Вернуть полный шаг'
                            : 'Если шаг буксует — разбить на посильное 5–10 мин микро-действие'
                        }
                      >
                        <Minimize2 className="w-2.5 h-2.5 shrink-0" />
                        <span>{resolvedStep.isMicroMode ? 'Полный шаг' : 'Микро-шаг'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleOpenArtifactEditor(pillar.id)}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[9.5px] transition-colors ${
                        pillarArtifactUrl || isEditingThisArtifact
                          ? 'bg-sky-950/60 border-sky-400/60 text-sky-200'
                          : 'bg-[#060a14]/90 border-slate-700/80 text-slate-400 hover:border-sky-400/50 hover:text-sky-200'
                      }`}
                      title="Прикрепить ссылку-артефакт (GitHub, документ) как доказательство шага"
                    >
                      <Link2 className="w-2.5 h-2.5 shrink-0" />
                      <span>{pillarArtifactUrl ? 'Изменить ссылку' : '+ Ссылка'}</span>
                    </button>

                    {pillarArtifactUrl && (
                      <a
                        href={pillarArtifactUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-950/55 border border-emerald-500/45 text-[9.5px] text-emerald-200 hover:border-emerald-300 hover:text-white transition-colors max-w-[190px]"
                      >
                        <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                        <span className="truncate">{formatArtifactLabel(pillarArtifactUrl)}</span>
                      </a>
                    )}
                  </div>

                  {isEditingThisArtifact && (
                    <div className="pl-7 space-y-1 pt-1 border-t border-slate-800/70">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="url"
                          value={artifactUrlDraft}
                          onChange={(e) => {
                            setArtifactUrlDraft(e.target.value);
                            setArtifactUrlError(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleSaveArtifactForTarget(pillar.id);
                            }
                          }}
                          placeholder="https://github.com/... или ссылка на документ"
                          aria-label={`Ссылка-артефакт для ${pillar.title}`}
                          className="flex-1 min-w-0 min-h-[28px] rounded bg-[#04070f] border border-sky-500/50 px-2 py-0.5 text-[10px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-300"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveArtifactForTarget(pillar.id)}
                          className="btn-3d-gold min-h-[28px] px-2 rounded text-[10px] shrink-0"
                        >
                          Ок
                        </button>
                      </div>
                      {artifactUrlError && (
                        <div className="text-[10px] text-rose-300">{artifactUrlError}</div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {isEditingPillars && (
              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleResetPillarMicroActions}
                  className="min-h-[30px] px-2 rounded border border-slate-700 bg-[#080f20] text-[10px] text-slate-300 hover:text-amber-200 hover:border-amber-400/50 flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>По умолчанию</span>
                </button>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setIsEditingPillars(false)}
                    className="min-h-[30px] px-2.5 rounded border border-slate-700 bg-[#080f20] text-[10px] text-slate-300 hover:text-slate-100"
                  >
                    Отмена
                  </button>
                  <button
                    type="button"
                    onClick={handleSavePillarMicroActions}
                    className="btn-3d-gold min-h-[30px] px-3 rounded text-[10px] flex items-center gap-1"
                  >
                    <Save className="w-3 h-3" />
                    <span>Сохранить</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-1 max-h-[268px] overflow-y-auto pr-0.5">
            {DAILY_SCHEDULE_WINDOWS.map((slot) => {
              const isActiveSlot = activeScheduleWindowId === slot.id;
              const isPastSlot = currentLocalMinutes >= slot.endMinutes;

              return (
                <div
                  key={slot.id}
                  className={`rounded-md border px-2 py-1.5 flex items-center justify-between gap-2 transition-all duration-200 ${
                    isActiveSlot
                      ? 'bg-[#d4af37]/15 border-[#f5d77f]/80 shadow-[0_0_14px_rgba(212,175,55,0.22)] ring-1 ring-[#d4af37]/30'
                      : isPastSlot
                        ? 'bg-[#070c18]/70 border-slate-800/70 opacity-75'
                        : 'bg-[#080f20]/90 border-slate-800/90 hover:border-[#d4af37]/35'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-snug">
                      <span
                        className={`font-mono tabular-nums font-semibold ${
                          isActiveSlot
                            ? 'text-[#fff1b8]'
                            : isPastSlot
                              ? 'text-slate-500'
                              : 'text-[#d4af37]'
                        }`}
                      >
                        {slot.time}
                      </span>
                      <span
                        className={`font-semibold ${
                          isActiveSlot
                            ? 'text-[#f5d77f]'
                            : isPastSlot
                              ? 'text-slate-400'
                              : 'text-slate-100'
                        }`}
                      >
                        {slot.label}
                      </span>
                      {isActiveSlot && (
                        <span className="px-1.5 py-[1px] rounded border bg-[#d4af37]/25 border-[#f5d77f]/70 text-[#fff1b8] text-[9px] font-mono font-bold uppercase tracking-wider">
                          Сейчас
                        </span>
                      )}
                    </div>
                    <p
                      className={`text-[10px] leading-snug mt-0.5 ${
                        isActiveSlot ? 'text-slate-200' : 'text-slate-400'
                      }`}
                    >
                      {slot.id === 'wake_body'
                        ? adaptivePillars.body_discipline?.text || slot.hint
                        : slot.hint}
                    </p>
                  </div>

                  {slot.tab && (
                    <button
                      type="button"
                      onClick={() => onSelectTab(slot.tab!)}
                      className={`${
                        isActiveSlot ? 'btn-3d-gold' : 'btn-3d-navy text-[#f5d77f]'
                      } min-h-[26px] px-2 rounded text-[10px] flex items-center gap-1 whitespace-nowrap shrink-0`}
                      title={`Перейти во вкладку «${slot.tabLabel}»`}
                    >
                      <span>{slot.tabLabel}</span>
                      <ArrowRight className="w-3 h-3 shrink-0" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Autonomous Contour: Blackout Plan B (Offline / No Power) */}
        {blackoutPanelActive && (
          <div className="rounded-md border border-amber-400/50 bg-amber-950/25 p-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-200 flex items-center gap-1">
                <Zap className="w-3 h-3 text-amber-300 shrink-0" />
                <span>План Б при блэкауте (без света и сети)</span>
              </span>
              <span className="text-[9px] font-mono text-amber-300/90 whitespace-nowrap">
                [Блэкаут]
              </span>
            </div>
            <div className="space-y-1">
              {BLACKOUT_PLAN_B_ACTIONS.map((action, idx) => {
                const justDone = lastBlackoutDoneId === action.id;
                return (
                  <div
                    key={action.id}
                    className="rounded border border-amber-500/25 bg-[#060a14]/85 px-2 py-1.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-[10px] text-slate-100 leading-snug">
                        <span className="font-mono text-amber-300 mr-1">{idx + 1})</span>
                        {action.title}
                      </div>
                      <div className="text-[9px] font-mono text-slate-400">{action.metaLabel}</div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => handleTriggerBlackoutAction(action, e)}
                      className={`min-h-[26px] px-2 rounded text-[10px] font-semibold whitespace-nowrap shrink-0 transition-all active:scale-95 ${
                        justDone
                          ? 'bg-emerald-500/25 border border-emerald-400 text-emerald-200'
                          : 'btn-3d-gold'
                      }`}
                    >
                      {justDone ? 'Засчитано' : 'Засчитать'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
          </div>
        )}
      </div>

      {/* Collapsible Avatar Core */}
      <div className={`${mobileExpanded ? 'flex' : 'hidden lg:flex'} flex-col gap-3`}>
        {/* 3-Way Switcher: Classic Avatar | Real Progress Photo | Equipped Item Photo */}
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => onSetAvatarViewMode('classic_avatar')}
            className={`min-h-[40px] rounded-lg px-1.5 text-[11px] font-semibold flex items-center justify-center gap-1 transition-all ${
              viewMode === 'classic_avatar' ? 'btn-3d-gold' : 'btn-3d-navy text-slate-300'
            }`}
          >
            <User className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Аватар</span>
          </button>
          <button
            type="button"
            onClick={() => onSetAvatarViewMode('progress_photo')}
            className={`min-h-[40px] rounded-lg px-1.5 text-[11px] font-semibold flex items-center justify-center gap-1 transition-all ${
              viewMode === 'progress_photo' ? 'btn-3d-gold' : 'btn-3d-navy text-slate-300'
            }`}
          >
            <Camera className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Фото замера</span>
          </button>
          <button
            type="button"
            onClick={() => onSetAvatarViewMode('equipped_photo')}
            className={`min-h-[40px] rounded-lg px-1.5 text-[11px] font-semibold flex items-center justify-center gap-1 transition-all ${
              viewMode === 'equipped_photo' ? 'btn-3d-gold' : 'btn-3d-navy text-slate-300'
            }`}
          >
            <Shirt className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Надетая вещь</span>
          </button>
        </div>

        {/* Central Viewport Card */}
        <div className="rounded-xl overflow-hidden border border-[#d4af37]/45 bg-[#050914] flex flex-col">
          {/* Goal Preview Banner */}
          {state.goalPreviewStr75 && (
            <div className="flex items-center justify-between bg-emerald-950/75 border-b border-emerald-400/50 px-3 py-1.5">
              <span className="text-[11px] font-semibold text-emerald-300 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                ПРЕВЬЮ ЦЕЛИ (ориентир, не факт)
              </span>
              <span className="text-[11px] font-mono text-[#f5d77f] tabular-nums">
                Сила 75 · ~81 кг
              </span>
            </div>
          )}

          {/* MODE A: Original Classic Art Deco Pedestal Avatar (Full Body, Unobstructed) */}
          {viewMode === 'classic_avatar' && (
            <div className="flex flex-col">
              {/* Top Info Bar Above Avatar (never overlaps portrait) */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-[#070d1c] px-3 py-2">
                <span className="rounded-md bg-[#060a14] border border-[#d4af37]/45 px-2 py-0.5 text-[10px] font-mono text-[#f5d77f] tabular-nums">
                  {state.avatarMode === 'equipped'
                    ? 'ОБЛИК: В КОСТЮМЕ'
                    : 'ОБЛИК: ФОРМА ТЕЛА (ТОЧКА А)'}
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="rounded-md bg-[#060a14] border border-slate-700/80 px-2 py-0.5 text-[10px] font-mono text-slate-200 tabular-nums">
                    {state.owner.heightCm} см · {state.owner.weightKg.toFixed(1)} кг · ИМТ {bmi}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.playClick();
                      setIsAvatarFullscreen(true);
                    }}
                    className="w-7 h-7 rounded-md border border-slate-700 bg-[#080f20] text-slate-300 hover:border-[#f5d77f] hover:text-[#f5d77f] flex items-center justify-center transition-colors"
                    title="Открыть аватар в полный рост на весь экран"
                    aria-label="Открыть аватар в полный рост на весь экран"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Full-Body Avatar Stage — 100% visible from head to pedestal base */}
              <div className="relative w-full bg-[#050914] px-2 pt-2 pb-1 flex items-center justify-center">
                {/* Ambient Pedestal Aura Behind Image (reflects real engine contourMode) */}
                <div
                  className={`pointer-events-none absolute inset-0 transition-opacity duration-500 ${
                    state.goalPreviewStr75
                      ? 'goal-aura-glow bg-[radial-gradient(circle_at_50%_46%,rgba(16,185,129,0.24),transparent_68%)]'
                      : systemCascade.contourMode === 'relapse_lock'
                        ? 'bg-[radial-gradient(circle_at_50%_46%,rgba(244,63,94,0.22),transparent_68%)]'
                        : systemCascade.contourMode === 'plan_b_blackout'
                          ? 'bg-[radial-gradient(circle_at_50%_46%,rgba(245,158,11,0.20),transparent_68%)]'
                          : systemCascade.contourMode === 'sleep_deprived'
                            ? 'bg-[radial-gradient(circle_at_50%_46%,rgba(56,189,248,0.16),transparent_68%)]'
                            : systemCascade.isStabilizing
                              ? 'bg-[radial-gradient(circle_at_50%_46%,rgba(251,191,36,0.16),transparent_68%)]'
                              : 'bg-[radial-gradient(circle_at_50%_46%,rgba(212,175,55,0.14),transparent_68%)]'
                  }`}
                />

                {/* Full-Body Illustrated Avatar Portrait (no crop, no bottom overlay) */}
                <img
                  src={avatarSrc}
                  alt={avatarAlt}
                  onClick={() => {
                    soundEngine.playClick();
                    setIsAvatarFullscreen(true);
                  }}
                  title="Нажмите, чтобы раскрыть аватар на весь экран"
                  className={`relative z-10 w-full h-auto max-h-[620px] object-contain block rounded-md cursor-zoom-in transition-all duration-500 ${
                    state.goalPreviewStr75
                      ? 'contrast-[1.08] saturate-[1.12]'
                      : systemCascade.contourMode === 'relapse_lock'
                        ? 'saturate-[0.75] brightness-[0.92]'
                        : systemCascade.contourMode === 'sleep_deprived'
                          ? 'saturate-[0.85] brightness-[0.95]'
                          : ''
                  }`}
                />
              </div>

              {/* Collapsible Avatar Outfit & Quick Actions Drawer (cleanly below unobstructed portrait) */}
              <div className="border-t border-[#C88A3B]/35 bg-[#0B2017] p-2.5 space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    soundEngine.playClick();
                    setOutfitDrawerOpen((v) => !v);
                  }}
                  aria-expanded={outfitDrawerOpen}
                  className="w-full flex flex-wrap items-center justify-between gap-1.5 text-left"
                >
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#E6B566] flex items-center gap-1.5">
                    {outfitDrawerOpen ? (
                      <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>Облик и меню аватара</span>
                  </span>
                  <span className="text-[10px] font-mono text-[#CFE2D7]/80">
                    {state.avatarMode === 'starter' ? 'Форма тела' : `Костюм (${equippedItems.length})`} · 3D · Сила 75
                  </span>
                </button>

                {outfitDrawerOpen && (
                  <div className="space-y-2.5 pt-1">
                {/* Clear 2-Way Outfit Switcher */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onSetAvatarMode('starter')}
                    aria-pressed={state.avatarMode === 'starter'}
                    className={`min-h-[46px] rounded-lg px-2.5 py-1.5 text-left transition-all flex items-center gap-2 ${
                      state.avatarMode === 'starter'
                        ? 'btn-3d-gold'
                        : 'btn-3d-navy text-slate-200 hover:text-[#f5d77f]'
                    }`}
                  >
                    <User
                      className={`w-4 h-4 shrink-0 ${
                        state.avatarMode === 'starter' ? 'text-[#060a14]' : 'text-[#d4af37]'
                      }`}
                    />
                    <div className="min-w-0 leading-tight">
                      <div className="text-xs font-bold truncate">Форма тела</div>
                      <div
                        className={`text-[10px] truncate ${
                          state.avatarMode === 'starter' ? 'text-[#060a14]/80' : 'text-slate-400'
                        }`}
                      >
                        Без одежды · Точка А
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onSetAvatarMode('equipped')}
                    aria-pressed={state.avatarMode === 'equipped'}
                    className={`min-h-[46px] rounded-lg px-2.5 py-1.5 text-left transition-all flex items-center gap-2 ${
                      state.avatarMode === 'equipped'
                        ? 'btn-3d-gold'
                        : 'btn-3d-navy text-slate-200 hover:text-[#f5d77f]'
                    }`}
                  >
                    <Shirt
                      className={`w-4 h-4 shrink-0 ${
                        state.avatarMode === 'equipped' ? 'text-[#060a14]' : 'text-[#d4af37]'
                      }`}
                    />
                    <div className="min-w-0 leading-tight">
                      <div className="text-xs font-bold truncate">В костюме</div>
                      <div
                        className={`text-[10px] truncate ${
                          state.avatarMode === 'equipped' ? 'text-[#060a14]/80' : 'text-slate-400'
                        }`}
                      >
                        Экипировка ({equippedItems.length})
                      </div>
                    </div>
                  </button>
                </div>

                {/* Expanded Quick Controls Row */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    onClick={onToggleGoalPreview}
                    aria-pressed={state.goalPreviewStr75}
                    className={`min-h-[36px] rounded-md px-2 text-[11px] font-semibold flex items-center justify-center gap-1 transition-all ${
                      state.goalPreviewStr75
                        ? 'bg-emerald-500/20 border border-emerald-400/70 text-emerald-200'
                        : 'bg-[#060a14] border border-slate-700/80 text-slate-300 hover:border-[#d4af37]/60 hover:text-[#f5d77f]'
                    }`}
                    title="Включить или выключить превью цели (Сила 75)"
                  >
                    <Shield className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Сила 75</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onSelectTab('avatar_3d')}
                    className={`min-h-[36px] rounded-md px-2 text-[11px] font-semibold flex items-center justify-center gap-1 transition-all ${
                      activeTab === 'avatar_3d'
                        ? 'bg-[#d4af37]/20 border border-[#f5d77f]/70 text-[#f5d77f]'
                        : 'bg-[#060a14] border border-slate-700/80 text-slate-300 hover:border-[#d4af37]/60 hover:text-[#f5d77f]'
                    }`}
                    title="Открыть интерактивный 3D-аватар (.glb)"
                  >
                    <Box className="w-3.5 h-3.5 shrink-0 text-[#d4af37]" />
                    <span className="truncate">3D-Аватар</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onSelectTab('inventory')}
                    className="min-h-[36px] rounded-md px-2 text-[11px] font-semibold bg-[#060a14] border border-slate-700/80 text-slate-300 hover:border-[#d4af37]/60 hover:text-[#f5d77f] flex items-center justify-center gap-1 transition-all"
                    title="Открыть инвентарь и гардероб"
                  >
                    <Package className="w-3.5 h-3.5 shrink-0 text-[#d4af37]" />
                    <span className="truncate">Гардероб</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.playClick();
                      setIsAvatarFullscreen(true);
                    }}
                    className="min-h-[36px] rounded-md px-2 text-[11px] font-semibold bg-[#060a14] border border-slate-700/80 text-slate-300 hover:border-[#d4af37]/60 hover:text-[#f5d77f] flex items-center justify-center gap-1 transition-all"
                    title="Просмотр аватара в полный рост"
                  >
                    <Maximize2 className="w-3.5 h-3.5 shrink-0 text-[#d4af37]" />
                    <span className="truncate">Полный рост</span>
                  </button>
                </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* MODE B: Original Measurement Photo + Real Measurements */}
          {viewMode === 'progress_photo' && (
            <div className="p-3.5 space-y-3">
              {featuredProgressPhoto?.photoDataUrl ? (
                <div className="space-y-2">
                  <div className="relative w-full aspect-[4/3] rounded-lg overflow-hidden border border-emerald-400/45 bg-[#04070f]">
                    <img
                      src={featuredProgressPhoto.photoDataUrl}
                      alt={`Оригинал фото прогресса ${featuredProgressPhoto.date}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute top-2 left-2 right-2 flex items-center justify-between gap-2">
                      <span className="rounded-md bg-[#060a14]/90 border border-emerald-400/50 px-2 py-0.5 text-[11px] font-mono font-bold text-emerald-300 tabular-nums">
                        Оригинал · {featuredProgressPhoto.date} · {featuredProgressPhoto.weightKg.toFixed(1)} кг
                      </span>
                      <div className="flex items-center gap-1">
                        {progressPhotos.length > 1 && (
                          <span className="rounded-md bg-[#060a14]/90 border border-slate-700 px-1.5 py-0.5 text-[10px] font-mono text-slate-200">
                            {safeProgressIdx + 1}/{progressPhotos.length}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteWeightPhoto(featuredProgressPhoto.id)}
                          className="w-7 h-7 rounded-md bg-[#060a14]/90 border border-slate-700 text-slate-300 hover:text-rose-300 flex items-center justify-center"
                          title="Удалить фото прогресса"
                          aria-label="Удалить фото прогресса"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {progressPhotos.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedProgressIdx((i) =>
                              i <= 0 ? progressPhotos.length - 1 : i - 1
                            )
                          }
                          className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-[#060a14]/85 border border-[#d4af37]/50 text-[#f5d77f] flex items-center justify-center"
                          aria-label="Предыдущее фото"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedProgressIdx((i) =>
                              i >= progressPhotos.length - 1 ? 0 : i + 1
                            )
                          }
                          className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-[#060a14]/85 border border-[#d4af37]/50 text-[#f5d77f] flex items-center justify-center"
                          aria-label="Следующее фото"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1 overflow-x-auto pb-0.5 min-w-0">
                      {progressPhotos.map((m, idx) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setSelectedProgressIdx(idx)}
                          className={`px-2 py-1 rounded text-[10px] font-mono whitespace-nowrap border ${
                            idx === safeProgressIdx
                              ? 'bg-emerald-400 text-[#060a14] border-emerald-200 font-bold'
                              : 'bg-[#060a14] text-slate-300 border-slate-700'
                          }`}
                        >
                          {m.date} ({m.weightKg.toFixed(1)}кг)
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={uploadingProgress}
                      onClick={() => progressFileInputRef.current?.click()}
                      className="btn-3d-navy min-h-[30px] px-2 rounded-md text-[10px] text-[#f5d77f] flex items-center gap-1 whitespace-nowrap shrink-0"
                    >
                      {uploadingProgress ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Camera className="w-3 h-3" />
                      )}
                      <span>+ Фото</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-[#d4af37]/40 bg-[#080f20] p-4 text-center space-y-2.5">
                  <div className="w-10 h-10 mx-auto rounded-lg bg-[#050914] border border-slate-700 flex items-center justify-center">
                    <Camera className="w-5 h-5 text-[#d4af37]" />
                  </div>
                  <div className="space-y-1">
                    <div className="text-xs font-bold text-slate-100">
                      Фото замера не прикреплено
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Загрузите реальное фото формы — здесь оно хранится в оригинале по датам для сравнения прогресса.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      disabled={uploadingProgress}
                      onClick={() => progressFileInputRef.current?.click()}
                      className="btn-3d-gold min-h-[38px] px-3 rounded-lg text-xs flex items-center gap-1.5"
                    >
                      {uploadingProgress ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ImagePlus className="w-3.5 h-3.5" />
                      )}
                      <span>Загрузить / Снять фото</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectTab('trainer_food')}
                      className="btn-3d-navy min-h-[38px] px-3 rounded-lg text-xs text-slate-200"
                    >
                      К замерам веса
                    </button>
                  </div>
                </div>
              )}

              {/* Reality Comparison Strip */}
              <div className="grid grid-cols-2 gap-2 font-mono tabular-nums">
                {realityComparisons.map((row) => (
                  <div
                    key={row.label}
                    className="rounded-lg bg-[#080f20] border border-slate-800/90 px-2.5 py-2 space-y-0.5"
                  >
                    <div className="text-[10px] font-sans text-slate-400">{row.label}</div>
                    <div className="flex items-center gap-1 text-xs font-bold">
                      <span className="text-slate-400">{row.before}</span>
                      <ArrowRight className="w-3 h-3 text-[#d4af37] shrink-0" />
                      <span className="text-[#f5d77f] truncate">{row.after}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* MODE C: Equipped Item Real Photo */}
          {viewMode === 'equipped_photo' && (
            <div className="p-3.5 space-y-3">
              {equippedItems.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {equippedItems.map((item) => {
                    const isFocused = featuredEquippedItem?.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelectActiveEquippedItem(item.id)}
                        className={`px-2.5 py-1.5 rounded-md text-[11px] font-medium whitespace-nowrap border transition-colors ${
                          isFocused
                            ? 'bg-[#d4af37] text-[#060a14] border-[#f5d77f] font-bold'
                            : 'bg-[#080f20] text-slate-300 border-slate-700 hover:border-slate-500'
                        }`}
                      >
                        {item.name.slice(0, 22)}
                        {item.photoDataUrl ? ' · фото' : ''}
                      </button>
                    );
                  })}
                </div>
              )}

              {featuredEquippedItem?.photoDataUrl ? (
                <div className="space-y-2.5">
                  <div className="relative w-full aspect-[4/3] rounded-lg overflow-hidden border border-[#d4af37]/55 bg-[#04070f]">
                    <img
                      src={featuredEquippedItem.photoDataUrl}
                      alt={featuredEquippedItem.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute top-2 left-2 right-2 flex items-center justify-between gap-2">
                      <span className="rounded-md bg-[#060a14]/90 border border-[#d4af37]/55 px-2.5 py-1 text-[11px] font-semibold text-[#f5d77f] truncate">
                        Надета: {featuredEquippedItem.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => onSetItemPhoto(featuredEquippedItem.id, undefined)}
                        className="w-7 h-7 rounded-md bg-[#060a14]/90 border border-slate-700 text-slate-300 hover:text-rose-300 flex items-center justify-center shrink-0"
                        title="Удалить фото вещи"
                        aria-label="Удалить фото вещи"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onSetAvatarMode('equipped');
                        onSetAvatarViewMode('classic_avatar');
                      }}
                      className="btn-3d-gold min-h-[34px] px-2.5 rounded-md text-[11px] flex items-center gap-1.5"
                    >
                      <User className="w-3.5 h-3.5" />
                      <span>К аватару</span>
                    </button>
                    <button
                      type="button"
                      disabled={uploadingItemPhoto}
                      onClick={() => itemFileInputRef.current?.click()}
                      className="btn-3d-navy min-h-[34px] px-2.5 rounded-md text-[11px] text-slate-200 flex items-center gap-1.5"
                    >
                      {uploadingItemPhoto ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Camera className="w-3.5 h-3.5 text-[#d4af37]" />
                      )}
                      <span>Сменить фото</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-slate-700 bg-[#080f20] p-5 text-center space-y-3">
                  <div className="w-11 h-11 mx-auto rounded-lg bg-[#050914] border border-slate-700 flex items-center justify-center">
                    <ImageOff className="w-5 h-5 text-slate-400" />
                  </div>
                  <div className="space-y-1">
                    <div className="text-sm font-bold text-slate-100">
                      Фото вещи не прикреплено — добавьте фото в Инвентаре
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {featuredEquippedItem
                        ? `Надетая вещь «${featuredEquippedItem.name}» пока без своего фото. Загрузите реальное фото вещи.`
                        : 'Сейчас не надето ни одной вещи. Нажмите «Надеть» в Инвентаре и прикрепите её реальное фото.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {featuredEquippedItem && (
                      <button
                        type="button"
                        disabled={uploadingItemPhoto}
                        onClick={() => itemFileInputRef.current?.click()}
                        className="btn-3d-gold min-h-[38px] px-3 rounded-lg text-xs flex items-center gap-1.5"
                      >
                        {uploadingItemPhoto ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ImagePlus className="w-3.5 h-3.5" />
                        )}
                        <span>Загрузить / Снять фото</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onSelectTab('inventory')}
                      className="btn-3d-navy min-h-[38px] px-3 rounded-lg text-xs text-[#f5d77f]"
                    >
                      Перейти в Инвентарь
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Bottom Strip: Confirmed Strength + Next-Level XP Progress Bar */}
          <div className="border-t border-slate-800/90 bg-[#060a14] px-3.5 py-3 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <div>
                <span className="text-slate-400">Сила факт: </span>
                <span className="font-mono font-bold text-[#f5d77f] tabular-nums">
                  {Math.round(effective.confirmedTotal.strength)}/100
                </span>
                {state.goalPreviewStr75 && (
                  <span className="font-mono text-emerald-300 tabular-nums"> (цель 75)</span>
                )}
              </div>
              <div className="text-slate-300 font-mono tabular-nums">
                Надето вещей: {equippedItems.length}
              </div>
            </div>

            <div
              className="space-y-1"
              role="progressbar"
              aria-label={`Прогресс до уровня ${levelInfo.level + 1}`}
              aria-valuenow={levelInfo.progressPct}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                <span className="text-[#f5d77f] font-bold">
                  Ур. {levelInfo.level} → Ур. {levelInfo.level + 1}
                </span>
                <span className="text-slate-200">
                  {levelInfo.currentLevelXp}/{levelInfo.xpForNextLevel} XP ·{' '}
                  <strong className="text-[#f5d77f]">{levelInfo.progressPct}%</strong>
                </span>
              </div>
              <div className="relative h-2.5 w-full rounded-sm bg-[#081711] border border-[#C88A3B]/55 overflow-hidden p-[1px]">
                <div
                  className="h-full rounded-[2px] bar-glow-terracotta transition-[width] duration-700 ease-out"
                  style={{ width: `${Math.max(2, levelInfo.progressPct)}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 tabular-nums">
                <span>Всего XP: {state.totalXp}</span>
                <span>
                  {levelInfo.gateBlocked
                    ? `Ворота Ур.${levelInfo.level + 1} · запас +${levelInfo.overflowXp} XP`
                    : `До Ур. ${levelInfo.level + 1}: −${Math.max(0, levelInfo.xpForNextLevel - levelInfo.currentLevelXp)} XP`}
                </span>
              </div>
              {levelInfo.nextLevelGate && (
                <div
                  className={`mt-1.5 rounded-md border px-2 py-1.5 text-[10px] space-y-1 ${
                    levelInfo.gateBlocked
                      ? 'bg-amber-950/45 border-amber-500/55 text-amber-100'
                      : 'bg-[#04070f]/80 border-slate-800 text-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 font-semibold">
                    <span className={levelInfo.gateBlocked ? 'text-amber-300' : 'text-[#f5d77f]'}>
                      {levelInfo.gateBlocked
                        ? `Ворота Ур. ${levelInfo.level + 1} не пройдены (XP копится)`
                        : `Ворота Ур. ${levelInfo.level + 1}`}
                    </span>
                    <span className="font-mono text-[9.5px] text-slate-400">
                      {levelInfo.nextLevelGate.requirements.filter((r) => r.passed).length}/
                      {levelInfo.nextLevelGate.requirements.length}
                    </span>
                  </div>
                  <div className="space-y-0.5">
                    {levelInfo.nextLevelGate.requirements.map((req) => (
                      <div key={req.id} className="flex items-center justify-between gap-1.5 leading-tight">
                        <span className={req.passed ? 'text-emerald-300' : 'text-slate-200'}>
                          {req.passed ? '✓' : '○'} {req.label}
                        </span>
                        <span className="font-mono text-[9.5px] text-slate-400 shrink-0">
                          {req.currentText} / {req.targetText}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Goal Preview (Strength 75) Tactile Button */}
        <button
          type="button"
          onClick={onToggleGoalPreview}
          className={`w-full min-h-[44px] rounded-lg px-3 text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 ${
            state.goalPreviewStr75 ? 'btn-3d-gold' : 'btn-3d-navy text-[#f5d77f]'
          }`}
        >
          <Shield className="w-4 h-4 shrink-0" />
          <span>
            {state.goalPreviewStr75 ? 'Выйти из превью цели (Сила 75)' : 'Превью цели (Сила 75)'}
          </span>
        </button>

        {/* Copyable Live Character Status Report */}
        <div className="rounded-lg bg-[#060a14]/85 border border-[#d4af37]/30 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowReportPreview((v) => !v)}
              className="text-left text-[11px] font-semibold text-slate-200 hover:text-[#f5d77f] flex items-center gap-1.5 min-h-[34px]"
              aria-expanded={showReportPreview}
            >
              <FileText className="w-3.5 h-3.5 text-[#d4af37] shrink-0" />
              <span>Отчёт состояния и замеров</span>
            </button>

            <button
              type="button"
              onClick={handleCopyReport}
              className={`min-h-[34px] px-2.5 rounded-md text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                reportCopied
                  ? 'bg-emerald-500/20 border border-emerald-400 text-emerald-200'
                  : 'btn-3d-gold'
              }`}
            >
              {reportCopied ? (
                <>
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>Скопировано</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 shrink-0" />
                  <span>Скопировать</span>
                </>
              )}
            </button>
          </div>

          {showReportPreview && (
            <pre className="rounded-md bg-[#04070f] border border-slate-800 p-2.5 text-[10px] font-mono text-slate-200 whitespace-pre-wrap break-words max-h-48 overflow-y-auto leading-relaxed">
              {buildCharacterReportText()}
            </pre>
          )}
        </div>

        {/* 4 Compact Peripheral HUD Quick-Jump Cards (Stitch MMORPG HUD pattern, never covers avatar) */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => onSelectTab('trainer_food')}
            className="rounded-lg bg-[#0E291E]/90 border border-[#C88A3B]/45 hover:border-[#E6B566] hud-bevel px-2.5 py-2 text-left transition-colors"
          >
            <div className="text-[11px] font-display font-bold text-[#E6B566] flex items-center gap-1">
              <Dumbbell className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Состояние</span>
            </div>
            <div className="text-[10px] font-mono text-[#CFE2D7] tabular-nums truncate mt-0.5">
              {state.owner.weightKg.toFixed(1)} кг · Сон {state.owner.sleepHours.toFixed(1)}ч
            </div>
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('finance')}
            className="rounded-lg bg-[#0E291E]/90 border border-[#C88A3B]/45 hover:border-[#E6B566] hud-bevel px-2.5 py-2 text-left transition-colors"
          >
            <div className="text-[11px] font-display font-bold text-[#E6B566] flex items-center gap-1">
              <Wallet className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Трекеры</span>
            </div>
            <div className="text-[10px] font-mono text-[#CFE2D7] tabular-nums truncate mt-0.5">
              Долг: {remainingDebt} ₴ · AI ${state.finance.monthlyIncomeUsd}
            </div>
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('tree_stats')}
            className="rounded-lg bg-[#0E291E]/90 border border-[#C88A3B]/45 hover:border-[#E6B566] hud-bevel px-2.5 py-2 text-left transition-colors"
          >
            <div className="text-[11px] font-display font-bold text-[#E6B566] flex items-center gap-1">
              <Brain className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Статы и Дерево</span>
            </div>
            <div className="text-[10px] font-mono text-emerald-300 tabular-nums truncate mt-0.5">
              Факт {effective.confirmedAverageRating}/100 · {state.totalXp} XP
            </div>
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('goals_lore')}
            className="rounded-lg bg-[#0E291E]/90 border border-[#C88A3B]/45 hover:border-[#E6B566] hud-bevel px-2.5 py-2 text-left transition-colors"
          >
            <div className="text-[11px] font-display font-bold text-[#E6B566] flex items-center gap-1">
              <Target className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Прогресс и Лог</span>
            </div>
            <div className="text-[10px] font-mono text-[#E6B566] tabular-nums truncate mt-0.5">
              YT {state.youtube.subscribers}/{state.youtube.subscribersGoal} · Лог {state.eventLog.length}
            </div>
          </button>
        </div>

        {/* Collapsible Resource & Contour Drawer: HP, Mana, Spirit + XP Level */}
        <div className="rounded-lg bg-[#0B2017]/85 border border-[#C88A3B]/35 p-2.5 space-y-2.5">
          <button
            type="button"
            onClick={() => {
              soundEngine.playClick();
              setResourcesDrawerOpen((v) => !v);
            }}
            aria-expanded={resourcesDrawerOpen}
            className="w-full flex items-center justify-between gap-2 text-left"
          >
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#E6B566] flex items-center gap-1.5">
              {resourcesDrawerOpen ? (
                <ChevronUp className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>Ресурсы и контур</span>
            </span>
            <span className="text-[10px] font-mono text-[#CFE2D7] tabular-nums">
              HP {hpDisplay} · M {manaDisplay} · Д {spiritDisplay}
            </span>
          </button>
          {resourcesDrawerOpen && (
          <div className="space-y-2.5 pt-0.5">
          <ResourceGauge
            label="HP · Тело"
            value={hpDisplay}
            max={100}
            status={
              hpDisplay < 40
                ? 'Перегруз ×0.85'
                : hpDisplay >= 75
                  ? 'Тонус ×1.05'
                  : 'Рабочий'
            }
            barClass="from-emerald-600 via-emerald-400 to-teal-300"
            textClass="text-emerald-300"
          />
          <ResourceGauge
            label="Фокус · Mana"
            value={manaDisplay}
            max={100}
            status={
              relapseInfo.isDebuff
                ? 'Откат срыва'
                : manaDisplay < 40
                  ? 'Перегруз ×0.85'
                  : state.owner.blackoutMode
                    ? 'Блэкаут −8'
                    : sleepInfo.isDebuff
                      ? 'Потолок 72 (сон)'
                      : manaDisplay >= 75
                        ? 'Ясность ×1.05'
                        : 'Рабочий'
            }
            barClass="from-sky-600 via-sky-400 to-cyan-200"
            textClass="text-sky-300"
          />
          <ResourceGauge
            label="Дух · Spirit"
            value={spiritDisplay}
            max={100}
            status={
              relapseInfo.isDebuff
                ? `Возврат ${recoverySummary ? `${recoverySummary.completedSteps}/3` : '0/3'}`
                : relapseInfo.isStabilizing
                  ? `Стабилизация ${state.relapseControl.cleanDaysStreak}/3д`
                  : spiritDisplay < 35
                    ? 'Низкий (кап)'
                    : spiritDisplay >= 80
                      ? 'Стойкий ×1.04'
                      : moralePctLabel > 0
                        ? `Мораль +${moralePctLabel}%`
                        : 'Ровный'
            }
            barClass="from-amber-600 via-[#d4af37] to-[#f5d77f]"
            textClass="text-[#f5d77f]"
          />

          <div
            className={`rounded-lg border px-2.5 py-2 text-[10.5px] space-y-1 ${
              systemCascade.contourMode === 'relapse_lock'
                ? 'bg-rose-950/35 border-rose-500/45 text-rose-100'
                : systemCascade.contourMode === 'plan_b_blackout'
                  ? 'bg-amber-950/35 border-amber-500/45 text-amber-100'
                  : systemCascade.contourMode === 'sleep_deprived'
                    ? 'bg-sky-950/35 border-sky-500/40 text-sky-100'
                    : systemCascade.isStabilizing
                      ? 'bg-amber-950/25 border-amber-500/35 text-amber-100'
                      : 'bg-[#060a14]/75 border-slate-800 text-slate-300'
            }`}
          >
            <div className="flex items-center justify-between gap-2 font-semibold">
              <span>Контур: {systemCascade.contourLabel}</span>
              <span className="font-mono text-[10px]">
                Сеты:{' '}
                {systemCascade.synergyRampFactor === 1
                  ? '100%'
                  : systemCascade.synergyRampFactor === 0.5
                    ? '50% (разгон)'
                    : '0% блок'}
              </span>
            </div>
            <div className="text-[10px] opacity-90 leading-snug">{systemCascade.contourSummary}</div>
            {systemCascade.activePenalties.slice(0, 2).map((p) => (
              <div key={p} className="text-[9.5px] text-rose-200/90 leading-snug">
                • {p}
              </div>
            ))}
            {systemCascade.activeBonuses.slice(0, 2).map((b) => (
              <div key={b} className="text-[9.5px] text-emerald-200/90 leading-snug">
                + {b}
              </div>
            ))}
          </div>

          <div className="deco-divider my-2" />

          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <span className="font-semibold text-[#f5d77f]">
                Уровень {levelInfo.level} · Общий опыт
              </span>
              <span className="font-mono text-slate-300 tabular-nums">
                {levelInfo.currentLevelXp} / {levelInfo.xpForNextLevel} XP
              </span>
            </div>
            <div className="h-2.5 w-full rounded-sm bg-[#081711] border border-[#C88A3B]/45 overflow-hidden p-[1px]">
              <div
                className="h-full rounded-[2px] bar-glow-terracotta transition-all duration-300"
                style={{ width: `${levelInfo.progressPct}%` }}
              />
            </div>
            <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
              <span>Всего: {state.totalXp} XP</span>
              <span>Множитель: ×{combinedMult.toFixed(2)}</span>
            </div>
          </div>
          </div>
          )}
        </div>
      </div>

      {/* 8 Navigation Tabs Around Character (hidden when rendered inside Stitch HUD drawer) */}
      {!hideNavTabs && (
        <>
          <div className="deco-divider" />
          <nav aria-label="Разделы RPG OS" className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2">
            {NAV_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onSelectTab(tab.id)}
                  className={`min-h-[44px] rounded-lg px-2.5 py-2 text-left flex items-center gap-2 text-xs font-semibold transition-all ${
                    isActive ? 'btn-3d-gold' : 'btn-3d-navy text-slate-200 hover:text-[#f5d77f]'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#060a14]' : 'text-[#d4af37]'}`} />
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </nav>
        </>
      )}

      {/* Fullscreen Full-Body Avatar Lightbox Modal */}
      {isAvatarFullscreen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Аватар в полный рост"
          onClick={() => setIsAvatarFullscreen(false)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="deco-panel w-full max-w-lg max-h-[94vh] rounded-xl overflow-hidden flex flex-col border-[#f5d77f]/65 bg-[#050914]"
          >
            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-[#d4af37]/35 bg-[#070d1c]">
              <div className="min-w-0">
                <div className="font-display text-lg font-bold text-[#f5d77f] truncate">
                  {state.owner.name} ·{' '}
                  {state.avatarMode === 'equipped' ? 'В костюме' : 'Форма тела (Точка А)'}
                </div>
                <div className="text-[11px] font-mono text-slate-300 tabular-nums">
                  {state.owner.heightCm} см · {state.owner.weightKg.toFixed(1)} кг · Ур.{' '}
                  {levelInfo.level}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAvatarFullscreen(false)}
                className="w-8 h-8 rounded-md bg-slate-800/90 text-slate-200 hover:text-white flex items-center justify-center shrink-0"
                aria-label="Закрыть просмотр на весь экран"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 bg-[#050914] p-2 flex items-center justify-center overflow-hidden">
              <img
                src={avatarSrc}
                alt={avatarAlt}
                className="max-h-[74vh] w-auto max-w-full object-contain block rounded-md"
              />
            </div>

            <div className="p-3 border-t border-[#d4af37]/30 bg-[#070d1c] grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onSetAvatarMode('starter')}
                className={`min-h-[40px] rounded-lg px-3 text-xs font-bold flex items-center justify-center gap-1.5 ${
                  state.avatarMode === 'starter'
                    ? 'btn-3d-gold'
                    : 'btn-3d-navy text-slate-200 hover:text-[#f5d77f]'
                }`}
              >
                <User className="w-4 h-4 shrink-0" />
                <span>Форма тела (без одежды)</span>
              </button>
              <button
                type="button"
                onClick={() => onSetAvatarMode('equipped')}
                className={`min-h-[40px] rounded-lg px-3 text-xs font-bold flex items-center justify-center gap-1.5 ${
                  state.avatarMode === 'equipped'
                    ? 'btn-3d-gold'
                    : 'btn-3d-navy text-slate-200 hover:text-[#f5d77f]'
                }`}
              >
                <Shirt className="w-4 h-4 shrink-0" />
                <span>В костюме ({equippedItems.length})</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

interface ResourceGaugeProps {
  label: string;
  value: number;
  max: number;
  status: string;
  barClass: string;
  textClass: string;
}

const ResourceGauge: React.FC<ResourceGaugeProps> = ({
  label,
  value,
  max,
  status,
  barClass,
  textClass,
}) => {
  const pct = Math.min(100, Math.max(0, Math.round((value / max) * 100)));
  return (
    <div>
      <div className="flex items-center justify-between text-xs mb-1">
        <span className="text-slate-200 font-medium">{label}</span>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-slate-400">{status}</span>
          <span className={`font-mono font-semibold tabular-nums ${textClass}`}>
            {value}/{max}
          </span>
        </div>
      </div>
      <div className="h-2 w-full rounded-sm bg-[#060a14] border border-slate-700/80 overflow-hidden">
        <div
          className={`h-full bg-gradient-to-r ${barClass} transition-all duration-300`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
};
