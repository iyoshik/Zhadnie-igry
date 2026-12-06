import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  Box,
  Brain,
  Calendar,
  Clapperboard,
  Cloud,
  Dumbbell,
  Flame,
  Heart,
  Pause,
  Play,
  RotateCcw,
  Shield,
  Sparkles,
  Target,
  User,
  Volume2,
  VolumeX,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import type {
  Avatar3DSettings,
  DriveAutoSyncInfo,
  PlayerState,
  TabId,
} from '../types/rpg';
import {
  computeEffectiveStats,
  evaluateSystemCascade,
  getLevelInfo,
} from '../utils/engine';
import {
  DEFAULT_AVATAR_GLB_PATH,
  normalizeAvatar3DSettings,
  resolveEffectiveAvatarMorphs,
} from '../utils/avatarMorphs';
import { getLocalDateKey, resolveFoodEntryDateKey } from '../utils/pillarsCalendar';
import { evaluateActiveStatusEffects } from '../utils/statusEffects';
import { readAvatarGlbFromIdb } from '../utils/stateStorage';
import { soundEngine } from '../utils/sound';
import type { Avatar3DLoadStatus } from './Avatar3DCanvas';
import { EmeraldHeroStage, type HudImpulseEvent } from './EmeraldHeroStage';

export type { HudImpulseEvent } from './EmeraldHeroStage';

const Avatar3DCanvas = lazy(() =>
  import('./Avatar3DCanvas').then((m) => ({ default: m.Avatar3DCanvas }))
);

export type DrawerTabId = TabId | 'cause_log';
export type DrawerGroupId = 'day' | 'system' | 'body' | 'finance' | 'chronicle';

interface DrawerGroupSpec {
  id: DrawerGroupId;
  title: string;
  subtitle: string;
  tabs: Array<{ id: DrawerTabId; label: string }>;
}

const DRAWER_GROUPS: Record<DrawerGroupId, DrawerGroupSpec> = {
  day: {
    id: 'day',
    title: 'День и Сезон',
    subtitle: '4 Столпа дня, Главный шаг, Центр задач, Блэкаут / План Б и Квест возврата',
    tabs: [{ id: 'day_season', label: 'День и Сезон' }],
  },
  body: {
    id: 'body',
    title: 'Тренер, Еда и Замеры',
    subtitle: 'Сон, КБЖУ, белок, подтягивания, ходьба 3 км, Точка А vs Сейчас и 3D-аватар',
    tabs: [
      { id: 'trainer_food', label: 'Тренер / Еда / Замеры' },
      { id: 'avatar_3d', label: '3D-Аватар (.glb)' },
    ],
  },
  finance: {
    id: 'finance',
    title: 'Финансы и Босс «Чистый ноль»',
    subtitle: 'Вода 200 · Магазин 250 · Сосед 600, поток, буфер выживания, фонды и Level Gate',
    tabs: [{ id: 'finance', label: 'Финансы и Босс' }],
  },
  system: {
    id: 'system',
    title: 'Статы, Дерево, Связки и Вещи',
    subtitle: 'Интерактивное Дерево навыков, привычки 21д и сеты 100/50/0%, профессия/книги и снаряжение',
    tabs: [
      { id: 'tree_stats', label: 'Дерево и Статы' },
      { id: 'habits_streaks', label: 'Привычки 21д и Связки' },
      { id: 'profession_books', label: 'Профессия и Книги' },
      { id: 'inventory', label: 'Инвентарь' },
    ],
  },
  chronicle: {
    id: 'chronicle',
    title: 'Прогресс, CauseLog, AI и Flow',
    subtitle: 'Журнал причин и баффов, Хроника EventLog, YouTube «Усатый ЖИФ», AI-Штаб и Flow-студия',
    tabs: [
      { id: 'cause_log', label: 'Причины и Баффы' },
      { id: 'flow_studio', label: 'Flow' },
      { id: 'goals_lore', label: 'Хроника / YouTube / Лор' },
      { id: 'ai_hq', label: 'AI-Штаб' },
    ],
  },
};

export function resolveDrawerGroupForTab(tab: DrawerTabId): DrawerGroupId {
  switch (tab) {
    case 'day_season':
      return 'day';
    case 'trainer_food':
    case 'avatar_3d':
      return 'body';
    case 'finance':
      return 'finance';
    case 'tree_stats':
    case 'habits_streaks':
    case 'inventory':
    case 'profession_books':
      return 'system';
    case 'goals_lore':
    case 'ai_hq':
    case 'flow_studio':
    case 'cause_log':
    default:
      return 'chronicle';
  }
}

interface StitchHudShellProps {
  state: PlayerState;
  activeDrawerTab: DrawerTabId | null;
  activeDrawerGroup: DrawerGroupId;
  driveAutoSyncInfo: DriveAutoSyncInfo;
  isRestoringData: boolean;
  storageWarning: string | null;
  hudImpulse?: HudImpulseEvent | null;
  onOpenDrawer: (group: DrawerGroupId, tab?: DrawerTabId) => void;
  onSwitchDrawerTab: (tab: DrawerTabId) => void;
  onCloseDrawer: () => void;
  onOpenDataSettings: () => void;
  onToggleRecordingMode: () => void;
  onToggleSound: () => void;
  onUpdateAvatar3DSettings: (patch: Partial<Avatar3DSettings>) => void;
  renderDrawerContent: (tab: DrawerTabId) => React.ReactNode;
}

const ANIM_LABELS: Record<string, string> = {
  idle: 'Idle',
  walk: 'Walk',
  run: 'Run',
};

const STITCH_EASE = [0.2, 0, 0, 1] as const;

function resolvePublicAsset(relPath: string): string {
  const base =
    typeof import.meta !== 'undefined' &&
    typeof import.meta.env !== 'undefined' &&
    typeof import.meta.env.BASE_URL === 'string'
      ? import.meta.env.BASE_URL
      : '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const cleanRel = relPath.replace(/^\/+/, '');
  return `${normalizedBase}${cleanRel}`;
}

interface VitalDeltaState {
  hp: number;
  mana: number;
  spirit: number;
  xp: number;
  debt: number;
  seq: number;
}

export const StitchHudShell: React.FC<StitchHudShellProps> = ({
  state,
  activeDrawerTab,
  activeDrawerGroup,
  driveAutoSyncInfo,
  isRestoringData,
  storageWarning,
  hudImpulse,
  onOpenDrawer,
  onSwitchDrawerTab,
  onCloseDrawer,
  onOpenDataSettings,
  onToggleRecordingMode,
  onToggleSound,
  onUpdateAvatar3DSettings,
  renderDrawerContent,
}) => {
  // Default to instant stylized emerald-hall hero artwork (1-tap switch to 3D yoshik_avatar.glb)
  const [stageVisualMode, setStageVisualMode] = useState<'art' | '3d'>('art');
  const [selectedAnim, setSelectedAnim] = useState<string>('Idle');
  const [resetCamSignal, setResetCamSignal] = useState(0);
  const [cachedBuffer, setCachedBuffer] = useState<ArrayBuffer | null>(null);
  const [stage3dStatus, setStage3dStatus] = useState<Avatar3DLoadStatus | null>(null);
  const [heroWhisper, setHeroWhisper] = useState<string | null>(null);
  const [vitalDelta, setVitalDelta] = useState<VitalDeltaState | null>(null);
  const [localImpulse, setLocalImpulse] = useState<HudImpulseEvent | null>(null);

  const settings = useMemo(() => normalizeAvatar3DSettings(state.avatar3d), [state.avatar3d]);
  const { activeMorphs } = useMemo(
    () => resolveEffectiveAvatarMorphs(state, settings),
    [state, settings]
  );

  // Hydrate optional cached GLB binary from IndexedDB only when user activates 3D mode
  useEffect(() => {
    if (stageVisualMode !== '3d' || settings.sourceType === 'asset') {
      setCachedBuffer(null);
      return;
    }
    let cancelled = false;
    void readAvatarGlbFromIdb().then((rec) => {
      if (!cancelled && rec?.buffer && rec.buffer.byteLength > 0) {
        setCachedBuffer(rec.buffer);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [stageVisualMode, settings.sourceType]);

  // Close drawer on Escape
  useEffect(() => {
    if (!activeDrawerTab) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseDrawer();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeDrawerTab, onCloseDrawer]);

  const levelInfo = useMemo(() => getLevelInfo(state.totalXp, state), [state]);
  const cascade = useMemo(() => evaluateSystemCascade(state), [state]);
  const effectiveStats = useMemo(() => computeEffectiveStats(state), [state]);
  const statusEffects = useMemo(() => evaluateActiveStatusEffects(state), [state]);

  const todayKey = getLocalDateKey();
  const todayFoodTotals = useMemo(() => {
    let kcal = 0;
    let protein = 0;
    for (const item of state.foodLog ?? []) {
      if (resolveFoodEntryDateKey(item) === todayKey) {
        kcal += item.calories || 0;
        protein += item.protein || 0;
      }
    }
    return { kcal: Math.round(kcal), protein: Math.round(protein) };
  }, [state.foodLog, todayKey]);

  const remainingDebt = useMemo(
    () => state.finance.debts.reduce((s, d) => s + Math.max(0, d.remaining), 0),
    [state.finance.debts]
  );
  const fundsSaved = useMemo(
    () => state.finance.funds.reduce((s, f) => s + Math.max(0, f.saved), 0),
    [state.finance.funds]
  );
  const combinedMult = Number(
    (
      cascade.sleepMult *
      cascade.effectiveMoraleMult *
      cascade.effectiveStreakMult *
      cascade.relapseMult
    ).toFixed(2)
  );

  // Track live changes to HP / Mana / Spirit / XP / Debt to fire vital gauge pulse feedback
  const prevSnapshotRef = useRef<{
    hp: number;
    mana: number;
    spirit: number;
    xp: number;
    debt: number;
  } | null>(null);
  const deltaTimerRef = useRef<number | null>(null);
  const whisperTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const curr = {
      hp: cascade.effectiveHp,
      mana: cascade.effectiveMana,
      spirit: cascade.effectiveSpirit,
      xp: state.totalXp,
      debt: remainingDebt,
    };
    const prev = prevSnapshotRef.current;
    prevSnapshotRef.current = curr;
    if (!prev) return;

    const dHp = curr.hp - prev.hp;
    const dMana = curr.mana - prev.mana;
    const dSpirit = curr.spirit - prev.spirit;
    const dXp = curr.xp - prev.xp;
    const dDebt = curr.debt - prev.debt;

    if (dHp !== 0 || dMana !== 0 || dSpirit !== 0 || dXp !== 0 || dDebt !== 0) {
      const seq = Date.now();
      setVitalDelta({ hp: dHp, mana: dMana, spirit: dSpirit, xp: dXp, debt: dDebt, seq });
      setLocalImpulse({
        id: seq,
        tone: dDebt < 0 ? 'terracotta' : dHp > 0 || dMana > 0 ? 'emerald' : 'gold',
      });
      if (deltaTimerRef.current !== null) window.clearTimeout(deltaTimerRef.current);
      deltaTimerRef.current = window.setTimeout(() => {
        setVitalDelta(null);
      }, 1700);
    }
  }, [cascade.effectiveHp, cascade.effectiveMana, cascade.effectiveSpirit, state.totalXp, remainingDebt]);

  useEffect(() => {
    return () => {
      if (deltaTimerRef.current !== null) window.clearTimeout(deltaTimerRef.current);
      if (whisperTimerRef.current !== null) window.clearTimeout(whisperTimerRef.current);
    };
  }, []);

  const stageModelUrl =
    settings.sourceType === 'asset'
      ? settings.assetPath || DEFAULT_AVATAR_GLB_PATH
      : cachedBuffer
        ? null
        : DEFAULT_AVATAR_GLB_PATH;

  const availableAnims = stage3dStatus?.availableAnimations ?? [];
  const activeGroupSpec = DRAWER_GROUPS[activeDrawerGroup];

  const heroArtWebp = resolvePublicAsset('hero-stage-emerald.webp');
  const heroArtJpg = resolvePublicAsset('hero-stage-emerald.jpg');
  const coinLogoSrc = resolvePublicAsset('logo-zhif-coin.png');

  const syncLabel = (() => {
    if (isRestoringData) return 'Восст...';
    if (driveAutoSyncInfo.status === 'syncing') return 'Синхр...';
    if (driveAutoSyncInfo.status === 'checking') return 'Сверка...';
    if (driveAutoSyncInfo.status === 'needs_reauth') return 'Drive';
    if (driveAutoSyncInfo.status === 'error') return 'Drive!';
    const tag =
      driveAutoSyncInfo.confirmedInSession && driveAutoSyncInfo.initialSyncComplete
        ? 'Drive ✓'
        : 'IDB ✓';
    const qCount = state.quarantine?.length ?? 0;
    return qCount > 0 ? `${tag}·К${qCount}` : tag;
  })();

  const topDebuff = statusEffects.debuffs[0] ?? null;
  const mainStepText = state.mainStepByDate?.[todayKey]?.text;
  const questPillText = topDebuff
    ? `${topDebuff.shortBadge} · ${topDebuff.title}`
    : mainStepText
      ? `Шаг дня: ${mainStepText}`
      : remainingDebt > 0
        ? `Босс Чистый ноль: ${remainingDebt} ₴ · Турник ${state.benchmarks.pullups}/${state.benchmarks.pullupsGoal}`
        : `Чистый ноль взят · Турник ${state.benchmarks.pullups}/${state.benchmarks.pullupsGoal}`;

  const handleHeroTap = () => {
    soundEngine.playClick();
    const contourText =
      cascade.contourMode === 'sleep_deprived'
        ? `Недосып (${state.owner.sleepHours.toFixed(1)} ч) · Множитель ×${cascade.sleepMult.toFixed(2)}`
        : cascade.contourMode === 'relapse_lock'
          ? 'Режим отката · Закрой квест возврата'
          : cascade.contourMode === 'plan_b_blackout'
            ? 'План Б активен · Удерживаем контур'
            : statusEffects.buffs.length > 0
              ? `Контур в тонусе · Баффов: ${statusEffects.buffs.length} · ×${combinedMult.toFixed(2)}`
              : `Ур. ${levelInfo.level} · Контур: ${cascade.contourLabel} · ×${combinedMult.toFixed(2)}`;

    setHeroWhisper(contourText);
    if (whisperTimerRef.current !== null) window.clearTimeout(whisperTimerRef.current);
    whisperTimerRef.current = window.setTimeout(() => setHeroWhisper(null), 2600);
  };

  const activeStageImpulse = hudImpulse ?? localImpulse;

  const bottomNavItems = [
    {
      id: 'hub',
      label: 'Хаб',
      Icon: Shield,
      active: activeDrawerTab === null,
      onClick: () => onCloseDrawer(),
    },
    {
      id: 'day',
      label: 'День',
      Icon: Calendar,
      active: activeDrawerTab !== null && activeDrawerGroup === 'day',
      onClick: () => onOpenDrawer('day', 'day_season'),
    },
    {
      id: 'system',
      label: 'Навыки',
      Icon: Flame,
      active: activeDrawerTab !== null && activeDrawerGroup === 'system',
      onClick: () => onOpenDrawer('system', 'tree_stats'),
    },
    {
      id: 'body',
      label: 'Тело',
      Icon: Dumbbell,
      active: activeDrawerTab !== null && activeDrawerGroup === 'body',
      onClick: () => onOpenDrawer('body', 'trainer_food'),
    },
    {
      id: 'finance',
      label: 'Финансы',
      Icon: Wallet,
      active: activeDrawerTab !== null && activeDrawerGroup === 'finance',
      onClick: () => onOpenDrawer('finance', 'finance'),
    },
  ] as const;

  const cardBodyState = (
    <motion.button
      type="button"
      whileTap={{ scale: 0.97 }}
      onClick={() => {
        soundEngine.playClick();
        onOpenDrawer('body', 'trainer_food');
      }}
      className="hud-card-live w-full rounded-xl bg-[#0E291E]/86 backdrop-blur-sm border border-[#C88A3B] hud-bevel px-2.5 py-1.5 sm:px-4 sm:py-3 text-left min-w-0"
    >
      <div className="flex items-center justify-between gap-1 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Dumbbell className="w-4 h-4 sm:w-5 sm:h-5 text-[#E6B566] shrink-0" />
          <span className="font-display text-[15px] sm:text-lg font-bold text-[#F4EFE6] truncate leading-tight">
            Состояние
          </span>
        </div>
        {state.owner.sleepHours < 6.5 && (
          <span className="px-1.5 py-0.5 rounded bg-[#B85A1E]/35 border border-[#B85A1E] text-[10px] font-bold text-[#FBBF24] shrink-0 tabular-nums">
            ×0.78
          </span>
        )}
      </div>
      <p className="text-[11.5px] sm:text-[13px] font-semibold text-[#CFE2D7] tabular-nums truncate mt-0.5">
        {state.owner.weightKg.toFixed(1)} кг · Сон {state.owner.sleepHours.toFixed(1)}ч
      </p>
      <p className="hidden sm:block text-[12px] font-semibold text-[#34D399] tabular-nums truncate">
        {todayFoodTotals.kcal} ккал · Белок {todayFoodTotals.protein} г
      </p>
    </motion.button>
  );

  const cardBossTrackers = (
    <motion.button
      type="button"
      whileTap={{ scale: 0.97 }}
      onClick={() => {
        soundEngine.playClick();
        onOpenDrawer('finance', 'finance');
      }}
      className={`hud-card-live w-full rounded-xl bg-[#0E291E]/86 backdrop-blur-sm border border-[#C88A3B] hud-bevel px-2.5 py-1.5 sm:px-4 sm:py-3 text-left min-w-0 ${
        vitalDelta && vitalDelta.debt < 0 ? 'vital-flash-gold' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-1 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Shield className="w-4 h-4 sm:w-5 sm:h-5 text-[#FBBF24] shrink-0" />
          <span className="font-display text-[15px] sm:text-lg font-bold text-[#F4EFE6] truncate leading-tight">
            Босс и Казна
          </span>
        </div>
        {vitalDelta && vitalDelta.debt < 0 && (
          <span className="px-1.5 py-0.5 rounded bg-[#B85A1E] text-[10px] font-bold text-[#F4EFE6] shrink-0 tabular-nums">
            {vitalDelta.debt} ₴
          </span>
        )}
      </div>
      <p className="text-[11.5px] sm:text-[13px] font-semibold text-[#E6B566] tabular-nums truncate mt-0.5">
        Долг {remainingDebt} ₴ · Фонды {fundsSaved} ₴
      </p>
      <p className="hidden sm:block text-[12px] font-semibold text-[#CFE2D7] tabular-nums truncate">
        Касса: {state.finance.cashUah} ₴ · AI ${state.finance.monthlyIncomeUsd}
      </p>
    </motion.button>
  );

  const cardSkillTree = (
    <motion.button
      type="button"
      whileTap={{ scale: 0.97 }}
      onClick={() => {
        soundEngine.playClick();
        onOpenDrawer('system', 'tree_stats');
      }}
      className="hud-card-live w-full rounded-xl bg-[#0E291E]/88 backdrop-blur-sm border border-[#C88A3B] hud-bevel px-3 py-2.5 sm:px-4 sm:py-3 text-left min-w-0"
    >
      <div className="flex items-center gap-1.5 min-w-0">
        <Brain className="w-4 h-4 sm:w-5 sm:h-5 text-[#34D399] shrink-0" />
        <span className="font-display text-[16px] sm:text-lg font-bold text-[#F4EFE6] truncate leading-tight">
          Дерево и Статы
        </span>
      </div>
      <p className="text-[12px] sm:text-[13px] font-semibold text-[#34D399] tabular-nums truncate mt-1">
        Индекс {effectiveStats.confirmedAverageRating}/100 · {state.totalXp} XP
      </p>
      <p className="text-[11px] sm:text-[12px] font-semibold text-[#CFE2D7] tabular-nums truncate mt-0.5">
        4 ветки · Привычки 21д и Вещи
      </p>
    </motion.button>
  );

  const cardChronicleLog = (
    <motion.button
      type="button"
      whileTap={{ scale: 0.97 }}
      onClick={() => {
        soundEngine.playClick();
        onOpenDrawer('chronicle', 'cause_log');
      }}
      className="hud-card-live w-full rounded-xl bg-[#0E291E]/88 backdrop-blur-sm border border-[#C88A3B] hud-bevel px-3 py-2.5 sm:px-4 sm:py-3 text-left min-w-0"
    >
      <div className="flex items-center gap-1.5 min-w-0">
        <Target className="w-4 h-4 sm:w-5 sm:h-5 text-[#E6B566] shrink-0" />
        <span className="font-display text-[16px] sm:text-lg font-bold text-[#F4EFE6] truncate leading-tight">
          Причины и Лог
        </span>
      </div>
      <p className="text-[12px] sm:text-[13px] font-semibold text-[#E6B566] tabular-nums truncate mt-1">
        YT {state.youtube.subscribers}/{state.youtube.subscribersGoal} · Лог {state.eventLog.length}
      </p>
      <p className="text-[11px] sm:text-[12px] font-semibold text-[#CFE2D7] tabular-nums truncate mt-0.5">
        Баффы {statusEffects.buffs.length} · Дебаффы {statusEffects.debuffs.length} · Flow
      </p>
    </motion.button>
  );

  return (
    <MotionConfig reducedMotion="user">
      <div
        className={`relative h-[100dvh] min-h-[600px] w-full max-w-full overflow-hidden bg-[#081711] text-[#F4EFE6] select-none ${
          state.recordingMode ? 'recording-mode' : ''
        }`}
      >
        {/* FULL-SCREEN 100% WIDTH × 100dvh LIVING EMERALD HALL & HERO STAGE */}
        {stageVisualMode === 'art' ? (
          <EmeraldHeroStage
            heroArtWebp={heroArtWebp}
            heroArtJpg={heroArtJpg}
            livePortraitVideoUrl={state.flowStudio?.livePortraitVideoPath?.trim() || null}
            level={levelInfo.level}
            sleepHours={state.owner.sleepHours}
            cascade={cascade}
            statusEffects={statusEffects}
            impulse={activeStageImpulse}
            onHeroTap={handleHeroTap}
          />
        ) : (
          <div className="absolute inset-0 z-0 w-full h-full bg-[#081711]">
            <Suspense
              fallback={
                <div className="w-full h-full flex items-center justify-center text-sm font-semibold text-[#E6B566] tabular-nums">
                  Загрузка 3D-сцены yoshik_avatar.glb...
                </div>
              }
            >
              <Avatar3DCanvas
                modelUrl={stageModelUrl}
                modelBuffer={settings.sourceType === 'asset' ? null : cachedBuffer}
                modelLabel={
                  settings.sourceType === 'asset'
                    ? 'yoshik_avatar.glb'
                    : settings.localFileName || settings.driveFileName || 'yoshik_avatar.glb'
                }
                morphValues={activeMorphs}
                autoRotate={settings.autoRotate}
                rotationSpeed={settings.rotationSpeed}
                resetCameraSignal={resetCamSignal}
                activeAnimation={selectedAnim}
                className="h-full w-full rounded-none border-0"
                onStatusChange={setStage3dStatus}
                onFallbackTo2D={() => setStageVisualMode('art')}
                onOpenFlowStudio={() => onOpenDrawer('chronicle', 'flow_studio')}
              />
            </Suspense>
          </div>
        )}

        {/* PERIPHERAL FULL-SCREEN MMORPG HUD LAYER */}
        <div className="relative z-10 h-full w-full max-w-6xl mx-auto px-2.5 sm:px-5 lg:px-7 pt-2 sm:pt-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] flex flex-col justify-between gap-2 pointer-events-none">
          {/* 1. TOP CHARACTER HEADER: LARGE EMBLEM + NAME + LEVEL/XP + 3 PULSING VITALS */}
          <header className="w-full max-w-4xl mx-auto rounded-xl bg-[#0E291E]/90 backdrop-blur-md border border-[#C88A3B] hud-bevel px-3 py-2.5 sm:px-4 sm:py-3 pointer-events-auto">
            <div className="flex items-start gap-2.5 sm:gap-3.5">
              {/* Circular Bronze-Emerald Coin Emblem */}
              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onOpenDrawer('chronicle', 'goals_lore');
                }}
                className="relative shrink-0 w-13 h-13 sm:w-15 sm:h-15 rounded-full border-2 border-[#E6B566] shadow-lg overflow-hidden bg-[#0B2017] hover:scale-105 active:scale-95 transition-transform duration-150"
                title="Открыть Точку А, Лор и YouTube «Усатый ЖИФ»"
              >
                <img
                  src={coinLogoSrc}
                  alt="Эмблема Усатый ЖИФ"
                  className="w-full h-full object-cover"
                />
              </button>

              <div className="flex-1 min-w-0 space-y-1.5 sm:space-y-2">
                {/* Row 1: Character Name + Level + Compact Utilities */}
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playClick();
                        onOpenDrawer('chronicle', 'cause_log');
                      }}
                      className="font-display text-[15.5px] sm:text-2xl font-bold text-[#E6B566] whitespace-nowrap leading-none text-left hover:text-[#F4EFE6] transition-colors"
                      title="Открыть баффы, дебаффы и CauseLog"
                    >
                      Ян Драгинский
                    </button>
                    <span className="hidden md:inline-block px-2 py-0.5 rounded bg-[#143528] border border-[#5C4018] text-[11px] font-semibold text-[#F4EFE6] whitespace-nowrap">
                      Усатый. ЖИФ
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <span className="px-1.5 py-0.5 rounded-md bg-[#143528] border border-[#C88A3B] text-[10.5px] sm:text-xs font-bold text-[#E6B566] tabular-nums whitespace-nowrap">
                      Ур.{levelInfo.level}·×{combinedMult.toFixed(2)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playClick();
                        onOpenDataSettings();
                      }}
                      className="h-6.5 sm:h-7 px-1.5 sm:px-2 rounded-md bg-[#0B2017]/95 border border-[#C88A3B]/65 hover:border-[#E6B566] text-[11px] font-semibold text-[#CFE2D7] tabular-nums flex items-center gap-1 whitespace-nowrap transition-colors"
                      title={`Защита данных, бэкап JSON, Google Drive, Telegram-мост и Карантин (${syncLabel})`}
                      aria-label={`Данные и синхронизация: ${syncLabel}`}
                    >
                      <Cloud
                        className={`w-3.5 h-3.5 shrink-0 ${
                          storageWarning ? 'text-[#FBBF24]' : 'text-[#34D399]'
                        }`}
                      />
                      <span className="hidden sm:inline">{syncLabel}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playClick();
                        setStageVisualMode((m) => (m === 'art' ? '3d' : 'art'));
                      }}
                      className={`w-6.5 h-6.5 sm:w-8 sm:h-8 rounded-md border flex items-center justify-center transition-colors ${
                        stageVisualMode === '3d'
                          ? 'bg-[#C88A3B] text-[#081711] border-[#E6B566]'
                          : 'bg-[#0B2017]/95 text-[#E6B566] border-[#5C4018] hover:border-[#C88A3B]'
                      }`}
                      title={
                        stageVisualMode === 'art'
                          ? 'Переключить сцену на интерактивный 3D yoshik_avatar.glb'
                          : 'Вернуться к живому стилизованному арту'
                      }
                      aria-label="Переключить режим сцены: Арт или 3D"
                    >
                      {stageVisualMode === 'art' ? (
                        <Box className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                      ) : (
                        <User className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={onToggleRecordingMode}
                      aria-pressed={state.recordingMode}
                      className={`hidden sm:flex w-8 h-8 rounded-md items-center justify-center border transition-colors ${
                        state.recordingMode
                          ? 'bg-[#C88A3B] text-[#081711] border-[#E6B566]'
                          : 'bg-[#0B2017]/95 text-[#E6B566] border-[#5C4018] hover:border-[#C88A3B]'
                      }`}
                      title="Режим съёмки YouTube"
                    >
                      <Clapperboard className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={onToggleSound}
                      className="w-6.5 h-6.5 sm:w-8 sm:h-8 rounded-md bg-[#0B2017]/95 border border-[#5C4018] hover:border-[#C88A3B] text-[#E6B566] flex items-center justify-center transition-colors"
                      title={state.soundEnabled ? 'Выключить звук' : 'Включить звук'}
                      aria-label={state.soundEnabled ? 'Выключить звук' : 'Включить звук'}
                    >
                      {state.soundEnabled ? (
                        <Volume2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                      ) : (
                        <VolumeX className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#CFE2D7]/55" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Row 2: Terracotta-Gold XP Progress Bar with Live Impulse Flash */}
                <div className="flex items-center gap-2">
                  <div
                    className={`flex-1 h-2.5 rounded-full bg-[#0B2017] border border-[#5C4018] overflow-hidden ${
                      vitalDelta && vitalDelta.xp > 0 ? 'vital-flash-gold' : ''
                    }`}
                  >
                    <motion.div
                      className="h-full bar-glow-terracotta rounded-full"
                      initial={false}
                      animate={{ width: `${Math.max(4, levelInfo.progressPct)}%` }}
                      transition={{ duration: 0.42, ease: STITCH_EASE }}
                    />
                  </div>
                  <span className="text-[11.5px] sm:text-xs font-bold text-[#F4EFE6] tabular-nums whitespace-nowrap shrink-0">
                    {levelInfo.currentLevelXp}/{levelInfo.xpForNextLevel} XP
                    {vitalDelta && vitalDelta.xp > 0 ? (
                      <span className="ml-1 text-[#34D399]">+{vitalDelta.xp}</span>
                    ) : levelInfo.gateBlocked ? (
                      <span className="text-[#FBBF24]"> · Ворота</span>
                    ) : null}
                  </span>
                </div>

                {/* Row 3: 3 Enlarged Vital Gauges (HP / Focus-Mana / Spirit) with Change Impulse */}
                <div className="grid grid-cols-3 gap-1.5 sm:gap-2 text-[12px] sm:text-[13px] tabular-nums">
                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.playClick();
                      onOpenDrawer('body', 'trainer_food');
                    }}
                    className={`flex items-center gap-1.5 px-2 py-1 rounded-lg bg-[#0B2017]/95 border transition-colors ${
                      vitalDelta && vitalDelta.hp !== 0
                        ? 'border-[#34D399] vital-flash-gold'
                        : 'border-[#5C4018] hover:border-[#34D399]'
                    }`}
                    title="HP · Тело — Сон, Вес, КБЖУ, Тренер"
                  >
                    <Heart className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                    <div className="flex-1 h-2 rounded-full bg-[#0E291E] overflow-hidden">
                      <motion.div
                        className="h-full bg-[#34D399] rounded-full"
                        initial={false}
                        animate={{ width: `${cascade.effectiveHp}%` }}
                        transition={{ duration: 0.36, ease: STITCH_EASE }}
                      />
                    </div>
                    <span className="text-[#F4EFE6] font-bold">{cascade.effectiveHp}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.playClick();
                      onOpenDrawer('day', 'day_season');
                    }}
                    className={`flex items-center gap-1.5 px-2 py-1 rounded-lg bg-[#0B2017]/95 border transition-colors ${
                      vitalDelta && vitalDelta.mana !== 0
                        ? 'border-[#1E88E5] vital-flash-gold'
                        : 'border-[#5C4018] hover:border-[#1E88E5]'
                    }`}
                    title="Фокус · Мана — День и Сезон"
                  >
                    <Zap className="w-3.5 h-3.5 text-[#1E88E5] shrink-0" />
                    <div className="flex-1 h-2 rounded-full bg-[#0E291E] overflow-hidden">
                      <motion.div
                        className="h-full bg-[#1E88E5] rounded-full"
                        initial={false}
                        animate={{ width: `${cascade.effectiveMana}%` }}
                        transition={{ duration: 0.36, ease: STITCH_EASE }}
                      />
                    </div>
                    <span className="text-[#F4EFE6] font-bold">{cascade.effectiveMana}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.playClick();
                      onOpenDrawer('chronicle', 'cause_log');
                    }}
                    className={`flex items-center gap-1.5 px-2 py-1 rounded-lg bg-[#0B2017]/95 border transition-colors ${
                      vitalDelta && vitalDelta.spirit !== 0
                        ? 'border-[#FBBF24] vital-flash-gold'
                        : 'border-[#5C4018] hover:border-[#FBBF24]'
                    }`}
                    title="Дух · Spirit — Баффы, Дебаффы и Журнал причин"
                  >
                    <Flame className="w-3.5 h-3.5 text-[#FBBF24] shrink-0" />
                    <div className="flex-1 h-2 rounded-full bg-[#0E291E] overflow-hidden">
                      <motion.div
                        className="h-full bg-[#FBBF24] rounded-full"
                        initial={false}
                        animate={{ width: `${cascade.effectiveSpirit}%` }}
                        transition={{ duration: 0.36, ease: STITCH_EASE }}
                      />
                    </div>
                    <span className="text-[#F4EFE6] font-bold">{cascade.effectiveSpirit}</span>
                  </button>
                </div>
              </div>
            </div>
          </header>

          {/* 2. MIDDLE PERIPHERAL ZONE:
              - On Mobile (< lg): 2 cards top + unobstructed living hero + 2 cards bottom
              - On Desktop (lg+): 2 cards on LEFT flank + full unobstructed center hero + 2 cards on RIGHT flank */}
          <div className="flex-1 min-h-0 flex flex-col justify-between py-0.5">
            {/* Compact 3D controls appear ONLY when user explicitly switches stage to 3D */}
            {stageVisualMode === '3d' && (
              <div className="flex items-center justify-center gap-1.5 flex-wrap pointer-events-auto mb-1">
                {availableAnims.slice(0, 3).map((clip) => {
                  const isAct = clip.toLowerCase() === selectedAnim.toLowerCase();
                  return (
                    <button
                      key={clip}
                      type="button"
                      onClick={() => setSelectedAnim(clip)}
                      className={`h-7 px-2.5 rounded-md border text-[11px] font-semibold transition-colors ${
                        isAct
                          ? 'bg-[#C88A3B] border-[#E6B566] text-[#081711] font-bold'
                          : 'bg-[#0B2017]/95 border-[#5C4018] text-[#CFE2D7]'
                      }`}
                    >
                      {ANIM_LABELS[clip.toLowerCase()] ?? clip}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => onUpdateAvatar3DSettings({ autoRotate: !settings.autoRotate })}
                  className="h-7 px-2.5 rounded-md bg-[#0B2017]/95 border border-[#5C4018] text-[#E6B566] flex items-center text-[11px]"
                  title="Вращение 3D-аватара"
                >
                  {settings.autoRotate ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => setResetCamSignal((n) => n + 1)}
                  className="h-7 px-2.5 rounded-md bg-[#0B2017]/95 border border-[#5C4018] text-[#CFE2D7] flex items-center"
                  title="Сбросить ракурс"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenDrawer('body', 'avatar_3d')}
                  className="h-7 px-2.5 rounded-md bg-[#143528] border border-[#C88A3B] text-[#E6B566] text-[11px] font-semibold"
                >
                  Морфы →
                </button>
              </div>
            )}

            {/* MOBILE / TABLET (< lg): TOP PAIR */}
            <div className="grid grid-cols-2 gap-2 pointer-events-auto lg:hidden">
              {cardBodyState}
              {cardBossTrackers}
            </div>

            {/* DESKTOP (lg+): LEFT & RIGHT TACTICAL FLANKS WITH WIDE OPEN HERO CENTER */}
            <div className="hidden lg:flex flex-1 min-h-0 items-center justify-between gap-6">
              <div className="w-72 space-y-3.5 pointer-events-auto">
                {cardBodyState}
                {cardSkillTree}
              </div>
              <div className="flex-1" />
              <div className="w-72 space-y-3.5 pointer-events-auto">
                {cardBossTrackers}
                {cardChronicleLog}
              </div>
            </div>

            {/* HERO TAP WHISPER + MOBILE BOTTOM PAIR + QUEST / DEBUFF PILL */}
            <div className="space-y-2 pointer-events-auto">
              <AnimatePresence>
                {heroWhisper && (
                  <motion.div
                    key="hero-whisper"
                    initial={{ opacity: 0, y: 10, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.96 }}
                    transition={{ duration: 0.2, ease: STITCH_EASE }}
                    className="flex justify-center"
                  >
                    <div className="px-3.5 py-1.5 rounded-full bg-[#081711]/92 border border-[#E6B566]/80 text-[12px] font-semibold text-[#E6B566] shadow-xl tabular-nums max-w-full truncate">
                      {heroWhisper}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* MOBILE / TABLET (< lg): BOTTOM PAIR */}
              <div className="grid grid-cols-2 gap-2 lg:hidden">
                {cardSkillTree}
                {cardChronicleLog}
              </div>

              {/* ACTIVE QUEST / DEBUFF PILL */}
              <div className="flex justify-center">
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  onClick={() => {
                    soundEngine.playClick();
                    if (topDebuff) {
                      onOpenDrawer('chronicle', 'cause_log');
                    } else {
                      onOpenDrawer(
                        mainStepText ? 'day' : 'finance',
                        mainStepText ? 'day_season' : 'finance'
                      );
                    }
                  }}
                  className={`hud-card-live max-w-full inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border hud-pill-shadow text-[12px] sm:text-[13px] font-semibold backdrop-blur-sm ${
                    topDebuff
                      ? 'bg-[#B85A1E]/35 border-[#B85A1E] text-[#F4EFE6]'
                      : 'bg-[#0E291E]/92 border-[#C88A3B] text-[#F4EFE6]'
                  }`}
                  title="Открыть детали эффекта / текущего квеста"
                >
                  {topDebuff ? (
                    <AlertTriangle className="w-4 h-4 text-[#FBBF24] shrink-0" />
                  ) : statusEffects.buffs.length > 0 ? (
                    <Sparkles className="w-4 h-4 text-[#E6B566] shrink-0" />
                  ) : (
                    <Activity className="w-4 h-4 text-[#FBBF24] shrink-0" />
                  )}
                  <span className="truncate tabular-nums">{questPillText}</span>
                </motion.button>
              </div>
            </div>
          </div>

          {/* 3. SINGLE CLEAN 5-TAB BOTTOM NAVIGATION BAR (LARGE 375px TAP TARGETS + SLIDING PILL) */}
          <nav
            aria-label="Основная навигация RPG OS"
            className="w-full max-w-2xl mx-auto grid grid-cols-5 gap-1 rounded-xl bg-[#0E291E]/94 backdrop-blur-md border border-[#C88A3B] hud-bevel p-1 pointer-events-auto"
          >
            {bottomNavItems.map(({ id, label, Icon, active, onClick }) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onClick();
                }}
                aria-current={active ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center min-h-[50px] py-1.5 px-1 rounded-lg text-[11.5px] sm:text-xs font-semibold transition-colors min-w-0 ${
                  active ? 'text-[#E6B566]' : 'text-[#CFE2D7]/85 hover:text-[#F4EFE6]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="hud-bottom-nav-pill"
                    className="absolute inset-0 rounded-lg bg-[#143528] border border-[#C88A3B] shadow-inner"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    aria-hidden="true"
                  />
                )}
                <Icon className="relative z-10 w-5 h-5 shrink-0" />
                <span className="relative z-10 truncate max-w-full mt-0.5 leading-none">{label}</span>
              </button>
            ))}
          </nav>
        </div>

        {/* 4. ANIMATED STITCH OVERLAY DRAWER / MODAL OVER DARKENED CHARACTER BACKDROP */}
        <AnimatePresence>
          {activeDrawerTab && (
            <motion.div
              key="stitch-drawer-backdrop"
              role="dialog"
              aria-modal="true"
              aria-label={activeGroupSpec.title}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18, ease: STITCH_EASE }}
              className="fixed inset-0 z-40 bg-[#081711]/86 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4 select-text"
              onClick={(e) => {
                if (e.target === e.currentTarget) onCloseDrawer();
              }}
            >
              <motion.div
                key="stitch-drawer-sheet"
                initial={{ opacity: 0, y: 26, scale: 0.965 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 18, scale: 0.97 }}
                transition={{ type: 'spring', stiffness: 360, damping: 30 }}
                className="w-full max-w-5xl h-[92dvh] sm:h-[88dvh] rounded-t-2xl sm:rounded-2xl bg-[#081711] border-t-2 sm:border-2 border-[#C88A3B] hud-bevel flex flex-col overflow-hidden"
              >
                {/* Drawer Header + Animated Sub-Tabs */}
                <div className="shrink-0 bg-[#0E291E] border-b border-[#5C4018] px-3.5 py-2.5 sm:px-5 sm:py-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="font-display text-xl sm:text-2xl font-bold text-[#E6B566] leading-tight truncate">
                        {activeGroupSpec.title}
                      </h2>
                      <p className="text-[12px] text-[#CFE2D7]/85 truncate">
                        {activeGroupSpec.subtitle}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playClick();
                        onCloseDrawer();
                      }}
                      className="w-10 h-10 rounded-lg bg-[#143528] border border-[#C88A3B] hover:bg-[#1B3F30] text-[#E6B566] flex items-center justify-center shrink-0 active:scale-95 transition-transform"
                      aria-label="Закрыть окно и вернуться в Хаб"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  {activeGroupSpec.tabs.length > 1 && (
                    <div
                      role="tablist"
                      aria-label="Подразделы окна"
                      className="flex items-center gap-1.5 overflow-x-auto pb-0.5"
                    >
                      {activeGroupSpec.tabs.map((tab) => {
                        const isActive = activeDrawerTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            onClick={() => {
                              soundEngine.playClick();
                              onSwitchDrawerTab(tab.id);
                            }}
                            className={`relative shrink-0 min-h-[38px] px-3.5 rounded-lg text-[13px] font-semibold border transition-colors whitespace-nowrap ${
                              isActive
                                ? 'border-[#E6B566] text-[#081711] font-bold'
                                : 'bg-[#0B2017] text-[#CFE2D7] border-[#5C4018] hover:border-[#C88A3B]'
                            }`}
                          >
                            {isActive && (
                              <motion.span
                                layoutId="drawer-subtab-pill"
                                className="absolute inset-0 rounded-[7px] bg-[#C88A3B]"
                                transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                                aria-hidden="true"
                              />
                            )}
                            <span className="relative z-10">{tab.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Scrollable Drawer Body with Smooth Tab Transition */}
                <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3 sm:px-5 py-4 pb-10">
                  <AnimatePresence mode="wait">
                    <motion.div
                      key={activeDrawerTab}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.18, ease: STITCH_EASE }}
                    >
                      {renderDrawerContent(activeDrawerTab)}
                    </motion.div>
                  </AnimatePresence>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
};
