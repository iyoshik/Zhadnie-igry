import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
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

const Avatar3DCanvas = lazy(() =>
  import('./Avatar3DCanvas').then((m) => ({ default: m.Avatar3DCanvas }))
);

export type DrawerTabId = TabId | 'cause_log' | 'pedestal';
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
    title: 'День, Сезон и 4 Столпа',
    subtitle: 'Каскады, Блэкаут / План Б, 4 Столпа, Главный шаг дня и Квест возврата',
    tabs: [
      { id: 'day_season', label: 'День и Сезон' },
      { id: 'pedestal', label: '4 Столпа и Облик' },
      { id: 'cause_log', label: 'Причины и Баффы' },
    ],
  },
  body: {
    id: 'body',
    title: 'Тренер, Еда, Замеры и 3D-Аватар',
    subtitle: 'Сон, КБЖУ, белок, подтягивания, ходьба 3 км, Точка А vs Сейчас и .glb',
    tabs: [
      { id: 'trainer_food', label: 'Тренер / Еда / Замеры' },
      { id: 'avatar_3d', label: '3D-Аватар (.glb)' },
      { id: 'pedestal', label: '4 Столпа и Фото' },
    ],
  },
  finance: {
    id: 'finance',
    title: 'Финансы и Босс «Чистый ноль»',
    subtitle: 'Вода 200 · Магазин 250 · Сосед 600, поток, буфер выживания, фонды и Level Gate',
    tabs: [
      { id: 'finance', label: 'Финансы и Босс' },
      { id: 'day_season', label: 'Квесты дня' },
      { id: 'cause_log', label: 'Причины и Баффы' },
    ],
  },
  system: {
    id: 'system',
    title: 'Статы, Дерево, Связки, Код и Вещи',
    subtitle: 'Дерево генома, привычки 21д и сеты 100/50/0%, профессия/книги и инвентарь',
    tabs: [
      { id: 'tree_stats', label: 'Дерево и Статы' },
      { id: 'habits_streaks', label: 'Привычки 21д и Связки' },
      { id: 'profession_books', label: 'Профессия и Книги' },
      { id: 'inventory', label: 'Инвентарь' },
    ],
  },
  chronicle: {
    id: 'chronicle',
    title: 'Прогресс, CauseLog, Хроника и AI-Штаб',
    subtitle: 'Журнал причин и баффов, EventLog, канал «Усатый ЖИФ» и советники по клику',
    tabs: [
      { id: 'cause_log', label: 'Причины и Баффы' },
      { id: 'goals_lore', label: 'Хроника / YouTube / Цели' },
      { id: 'ai_hq', label: 'AI-Штаб' },
    ],
  },
};

export function resolveDrawerGroupForTab(tab: DrawerTabId): DrawerGroupId {
  switch (tab) {
    case 'day_season':
    case 'pedestal':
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

export const StitchHudShell: React.FC<StitchHudShellProps> = ({
  state,
  activeDrawerTab,
  activeDrawerGroup,
  driveAutoSyncInfo,
  isRestoringData,
  storageWarning,
  onOpenDrawer,
  onSwitchDrawerTab,
  onCloseDrawer,
  onOpenDataSettings,
  onToggleRecordingMode,
  onToggleSound,
  onUpdateAvatar3DSettings,
  renderDrawerContent,
}) => {
  // Default to instant 55 KB stylized artwork (zero mobile WebGL/20MB GLB crash or hang).
  // Users can switch to interactive 3D yoshik_avatar.glb on demand with 1 tap.
  const [stageVisualMode, setStageVisualMode] = useState<'art' | '3d'>('art');
  const [selectedAnim, setSelectedAnim] = useState<string>('Idle');
  const [resetCamSignal, setResetCamSignal] = useState(0);
  const [cachedBuffer, setCachedBuffer] = useState<ArrayBuffer | null>(null);
  const [stage3dStatus, setStage3dStatus] = useState<Avatar3DLoadStatus | null>(null);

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
        ? `Квест: Чистый ноль ${remainingDebt} грн · Подтягивания ${state.benchmarks.pullups}/${state.benchmarks.pullupsGoal}`
        : `Чистый ноль взят · Подтягивания ${state.benchmarks.pullups}/${state.benchmarks.pullupsGoal}`;

  return (
    <div
      className={`relative h-[100dvh] min-h-[600px] w-full max-w-full overflow-hidden bg-[#081711] text-[#F4EFE6] select-none ${
        state.recordingMode ? 'recording-mode' : ''
      }`}
    >
      {/* FULL-BLEED CENTER STAGE: LARGE STYLIZED HERO IN DARK-EMERALD & BRONZE HALL */}
      <div className="absolute inset-0 z-0 flex items-center justify-center bg-[#081711] overflow-hidden">
        {stageVisualMode === 'art' ? (
          <>
            <picture className="h-full w-full flex items-center justify-center">
              <source srcSet={heroArtWebp} type="image/webp" />
              <img
                src={heroArtJpg}
                alt="Ян Драгинский — персонаж Усатый ЖИФ в тёмно-оливковой куртке в изумрудно-бронзовом зале"
                className="h-full w-full object-cover object-[50%_18%] sm:object-contain sm:max-w-2xl opacity-95 pointer-events-none select-none"
                decoding="async"
                fetchPriority="high"
              />
            </picture>
            {/* Subtle top/bottom/side vignettes so peripheral HUD cards stay crisp while face & torso stay clear */}
            <div
              className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#081711]/88 via-transparent via-45% to-[#081711]/92"
              aria-hidden="true"
            />
            <div
              className="pointer-events-none hidden sm:block absolute inset-0 bg-gradient-to-r from-[#081711]/92 via-transparent to-[#081711]/92"
              aria-hidden="true"
            />
          </>
        ) : (
          <div className="w-full h-full max-w-2xl mx-auto pt-24 pb-24">
            <Suspense
              fallback={
                <div className="w-full h-full flex items-center justify-center text-xs font-mono text-[#E6B566]">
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
              />
            </Suspense>
          </div>
        )}
      </div>

      {/* PERIPHERAL MMORPG HUD LAYER (SINGLE-SCREEN, ZERO HORIZONTAL SCROLL, UNOBSTRUCTED CENTER) */}
      <div className="relative z-10 h-full w-full max-w-xl mx-auto px-2.5 sm:px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] flex flex-col justify-between gap-1.5 pointer-events-none">
        {/* 1. TOP CHARACTER HEADER: COIN EMBLEM + NAME + LEVEL/XP + 3 VITALS */}
        <header className="w-full rounded-xl bg-[#0E291E]/92 border border-[#C88A3B]/60 hud-bevel px-2.5 py-2 sm:px-3.5 sm:py-2.5 pointer-events-auto">
          <div className="flex items-start gap-2.5">
            {/* Circular Bronze-Emerald Coin Emblem */}
            <button
              type="button"
              onClick={() => {
                soundEngine.playClick();
                onOpenDrawer('day', 'pedestal');
              }}
              className="relative shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-full border-2 border-[#E6B566] shadow-lg overflow-hidden bg-[#0B2017] hover:scale-105 active:scale-95 transition-transform"
              title="Открыть профиль, 4 Столпа и облик"
            >
              <img
                src={coinLogoSrc}
                alt="Эмблема Усатый ЖИФ"
                className="w-full h-full object-cover"
              />
            </button>

            <div className="flex-1 min-w-0 space-y-1.5">
              {/* Row 1: Character Name + Level + Compact Utilities */}
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => onOpenDrawer('chronicle', 'cause_log')}
                    className="font-display text-base sm:text-xl font-bold text-[#E6B566] truncate leading-tight text-left hover:text-[#F4EFE6]"
                    title="Открыть баффы, дебаффы и CauseLog"
                  >
                    Ян Драгинский
                  </button>
                  <span className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-[#143528] border border-[#5C4018] text-[10px] font-semibold text-[#F4EFE6] whitespace-nowrap">
                    Усатый. ЖИФ
                  </span>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <span className="px-1.5 py-0.5 rounded bg-[#143528] border border-[#C88A3B]/70 text-[10.5px] font-mono font-bold text-[#E6B566] tabular-nums whitespace-nowrap">
                    Ур.{levelInfo.level} · ×{combinedMult.toFixed(2)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.playClick();
                      onOpenDataSettings();
                    }}
                    className="h-7 px-1.5 rounded bg-[#081711]/90 border border-[#C88A3B]/50 hover:border-[#E6B566] text-[10px] font-mono text-[#CFE2D7] flex items-center gap-1 whitespace-nowrap"
                    title="Защита данных, бэкап JSON, Google Drive, Telegram-мост и Карантин"
                  >
                    <Cloud
                      className={`w-3 h-3 shrink-0 ${
                        storageWarning ? 'text-amber-400' : 'text-emerald-400'
                      }`}
                    />
                    <span>{syncLabel}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.playClick();
                      setStageVisualMode((m) => (m === 'art' ? '3d' : 'art'));
                    }}
                    className={`w-7 h-7 rounded border flex items-center justify-center ${
                      stageVisualMode === '3d'
                        ? 'bg-[#C88A3B] text-[#081711] border-[#E6B566]'
                        : 'bg-[#081711]/90 text-[#E6B566] border-[#5C4018] hover:border-[#C88A3B]'
                    }`}
                    title={
                      stageVisualMode === 'art'
                        ? 'Переключить сцену на интерактивный 3D yoshik_avatar.glb'
                        : 'Вернуться к лёгкому стилизованному арту'
                    }
                    aria-label="Переключить режим сцены: Арт или 3D"
                  >
                    {stageVisualMode === 'art' ? (
                      <Box className="w-3.5 h-3.5" />
                    ) : (
                      <User className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onToggleRecordingMode}
                    aria-pressed={state.recordingMode}
                    className={`hidden sm:flex w-7 h-7 rounded items-center justify-center border ${
                      state.recordingMode
                        ? 'bg-[#C88A3B] text-[#081711] border-[#E6B566]'
                        : 'bg-[#081711]/90 text-rose-300 border-[#5C4018] hover:border-[#C88A3B]'
                    }`}
                    title="Режим съёмки YouTube"
                  >
                    <Clapperboard className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={onToggleSound}
                    className="w-7 h-7 rounded bg-[#081711]/90 border border-[#5C4018] hover:border-[#C88A3B] text-[#E6B566] flex items-center justify-center"
                    title={state.soundEnabled ? 'Выключить звук' : 'Включить звук'}
                    aria-label={state.soundEnabled ? 'Выключить звук' : 'Включить звук'}
                  >
                    {state.soundEnabled ? (
                      <Volume2 className="w-3.5 h-3.5" />
                    ) : (
                      <VolumeX className="w-3.5 h-3.5 text-slate-500" />
                    )}
                  </button>
                </div>
              </div>

              {/* Row 2: Terracotta XP Progress Bar */}
              <div className="flex items-center gap-2">
                <div className="flex-1 h-2 rounded-full bg-[#081711] border border-[#5C4018] overflow-hidden">
                  <div
                    className="h-full bar-glow-terracotta rounded-full transition-[width] duration-500"
                    style={{ width: `${Math.max(4, levelInfo.progressPct)}%` }}
                  />
                </div>
                <span className="font-mono text-[10.5px] text-[#CFE2D7] tabular-nums whitespace-nowrap shrink-0">
                  {levelInfo.currentLevelXp}/{levelInfo.xpForNextLevel} XP
                  {levelInfo.gateBlocked ? (
                    <span className="text-amber-300 font-bold"> · Ворота</span>
                  ) : null}
                </span>
              </div>

              {/* Row 3: 3 Clean Vital Gauges (HP / Focus-Mana / Spirit) */}
              <div className="grid grid-cols-3 gap-1.5 font-mono text-[10.5px] tabular-nums">
                <button
                  type="button"
                  onClick={() => onOpenDrawer('body', 'trainer_food')}
                  className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#0B2017]/95 border border-[#5C4018]/85 hover:border-emerald-400/60"
                  title="HP · Тело — Сон, Вес, КБЖУ, Тренер"
                >
                  <Heart className="w-3 h-3 text-emerald-400 shrink-0" />
                  <div className="flex-1 h-1.5 rounded-full bg-[#081711] overflow-hidden">
                    <div
                      className="h-full bg-emerald-400 rounded-full"
                      style={{ width: `${cascade.effectiveHp}%` }}
                    />
                  </div>
                  <span className="text-[#F4EFE6] font-semibold">{cascade.effectiveHp}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenDrawer('day', 'day_season')}
                  className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#0B2017]/95 border border-[#5C4018]/85 hover:border-sky-400/60"
                  title="Фокус · Мана — День и Сезон"
                >
                  <Zap className="w-3 h-3 text-sky-400 shrink-0" />
                  <div className="flex-1 h-1.5 rounded-full bg-[#081711] overflow-hidden">
                    <div
                      className="h-full bg-sky-400 rounded-full"
                      style={{ width: `${cascade.effectiveMana}%` }}
                    />
                  </div>
                  <span className="text-[#F4EFE6] font-semibold">{cascade.effectiveMana}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenDrawer('chronicle', 'cause_log')}
                  className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#0B2017]/95 border border-[#5C4018]/85 hover:border-[#E6B566]"
                  title="Дух · Spirit — Баффы, Дебаффы и Журнал причин"
                >
                  <Flame className="w-3 h-3 text-amber-400 shrink-0" />
                  <div className="flex-1 h-1.5 rounded-full bg-[#081711] overflow-hidden">
                    <div
                      className="h-full bg-amber-400 rounded-full"
                      style={{ width: `${cascade.effectiveSpirit}%` }}
                    />
                  </div>
                  <span className="text-[#F4EFE6] font-semibold">{cascade.effectiveSpirit}</span>
                </button>
              </div>
            </div>
          </div>
        </header>

        {/* 2. MIDDLE PERIPHERAL ZONE: TOP 2 HUB CARDS ABOVE HEAD, OPEN CHARACTER CENTER, BOTTOM 2 HUB CARDS BELOW TORSO */}
        <div className="flex-1 min-h-0 flex flex-col justify-between py-0.5">
          {/* TOP PAIR (Sits cleanly above character head) */}
          <div className="space-y-1.5 pointer-events-auto">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onOpenDrawer('body', 'trainer_food');
                }}
                className="rounded-xl bg-[#0E291E]/88 backdrop-blur-[2px] border border-[#C88A3B]/55 hover:border-[#E6B566] active:scale-[0.99] transition-all hud-bevel px-2.5 py-2 text-left min-w-0"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <Dumbbell className="w-4 h-4 text-[#E6B566] shrink-0" />
                  <span className="font-display text-sm sm:text-base font-bold text-[#F4EFE6] truncate">
                    Состояние
                  </span>
                </div>
                <p className="font-mono text-[10.5px] sm:text-[11px] text-[#CFE2D7] tabular-nums truncate mt-0.5">
                  {state.owner.weightKg.toFixed(1)} кг · Сон {state.owner.sleepHours.toFixed(1)}ч · {todayFoodTotals.kcal} ккал
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onOpenDrawer('finance', 'finance');
                }}
                className="rounded-xl bg-[#0E291E]/88 backdrop-blur-[2px] border border-[#C88A3B]/55 hover:border-[#E6B566] active:scale-[0.99] transition-all hud-bevel px-2.5 py-2 text-left min-w-0"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <Shield className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="font-display text-sm sm:text-base font-bold text-[#F4EFE6] truncate">
                    Трекеры
                  </span>
                </div>
                <p className="font-mono text-[10.5px] sm:text-[11px] text-[#E6B566] tabular-nums truncate mt-0.5">
                  Долг: {remainingDebt} ₴ · Фонды: {fundsSaved} ₴
                </p>
              </button>
            </div>

            {/* Minimal 3D controls appear ONLY when user explicitly toggles 3D stage */}
            {stageVisualMode === '3d' && (
              <div className="flex items-center justify-center gap-1 flex-wrap">
                {availableAnims.slice(0, 3).map((clip) => {
                  const isAct = clip.toLowerCase() === selectedAnim.toLowerCase();
                  return (
                    <button
                      key={clip}
                      type="button"
                      onClick={() => setSelectedAnim(clip)}
                      className={`h-6 px-2 rounded border text-[10px] font-mono ${
                        isAct
                          ? 'bg-[#C88A3B] border-[#E6B566] text-[#081711] font-bold'
                          : 'bg-[#081711]/90 border-[#5C4018] text-[#CFE2D7]'
                      }`}
                    >
                      {ANIM_LABELS[clip.toLowerCase()] ?? clip}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => onUpdateAvatar3DSettings({ autoRotate: !settings.autoRotate })}
                  className="h-6 px-2 rounded bg-[#081711]/90 border border-[#5C4018] text-[#E6B566] flex items-center text-[10px]"
                  title="Вращение 3D-аватара"
                >
                  {settings.autoRotate ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                </button>
                <button
                  type="button"
                  onClick={() => setResetCamSignal((n) => n + 1)}
                  className="h-6 px-2 rounded bg-[#081711]/90 border border-[#5C4018] text-[#CFE2D7] flex items-center"
                  title="Сбросить ракурс"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenDrawer('body', 'avatar_3d')}
                  className="h-6 px-2 rounded bg-[#143528] border border-[#C88A3B]/60 text-[#E6B566] text-[10px] font-semibold"
                >
                  Морфы →
                </button>
              </div>
            )}
          </div>

          {/* BOTTOM PAIR + SINGLE COMPACT QUEST / STATUS PILL (Sits cleanly below torso) */}
          <div className="space-y-1.5 pointer-events-auto">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onOpenDrawer('system', 'tree_stats');
                }}
                className="rounded-xl bg-[#0E291E]/88 backdrop-blur-[2px] border border-[#C88A3B]/55 hover:border-[#E6B566] active:scale-[0.99] transition-all hud-bevel px-2.5 py-2 text-left min-w-0"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <Brain className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="font-display text-sm sm:text-base font-bold text-[#F4EFE6] truncate">
                    Статы и Дерево
                  </span>
                </div>
                <p className="font-mono text-[10.5px] sm:text-[11px] text-emerald-300 tabular-nums truncate mt-0.5">
                  {effectiveStats.confirmedAverageRating}/100 · {state.totalXp} XP · AI ${state.finance.monthlyIncomeUsd}
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  onOpenDrawer('chronicle', 'cause_log');
                }}
                className="rounded-xl bg-[#0E291E]/88 backdrop-blur-[2px] border border-[#C88A3B]/55 hover:border-[#E6B566] active:scale-[0.99] transition-all hud-bevel px-2.5 py-2 text-left min-w-0"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <Target className="w-4 h-4 text-[#E6B566] shrink-0" />
                  <span className="font-display text-sm sm:text-base font-bold text-[#F4EFE6] truncate">
                    Прогресс и Лог
                  </span>
                </div>
                <p className="font-mono text-[10.5px] sm:text-[11px] text-[#E6B566] tabular-nums truncate mt-0.5">
                  YT {state.youtube.subscribers}/{state.youtube.subscribersGoal} · Лог {state.eventLog.length}
                </p>
              </button>
            </div>

            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  if (topDebuff) {
                    onOpenDrawer('chronicle', 'cause_log');
                  } else {
                    onOpenDrawer(mainStepText ? 'day' : 'finance', mainStepText ? 'day_season' : 'finance');
                  }
                }}
                className={`max-w-full inline-flex items-center gap-1.5 px-3 py-1 rounded-full border hud-bevel text-[11px] transition-colors ${
                  topDebuff
                    ? 'bg-rose-950/90 border-rose-400/70 text-rose-100 hover:border-rose-300'
                    : 'bg-[#0E291E]/94 border-[#C88A3B]/65 text-[#F4EFE6] hover:border-[#E6B566]'
                }`}
                title="Открыть детали эффекта / текущего квеста"
              >
                {topDebuff ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-300 shrink-0" />
                ) : statusEffects.buffs.length > 0 ? (
                  <Sparkles className="w-3.5 h-3.5 text-[#E6B566] shrink-0" />
                ) : (
                  <Activity className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                )}
                <span className="truncate font-mono tabular-nums">{questPillText}</span>
              </button>
            </div>
          </div>
        </div>

        {/* 3. SINGLE CLEAN 5-TAB BOTTOM NAVIGATION BAR (ZERO DUPLICATE NAV CHROME) */}
        <nav
          aria-label="Основная навигация RPG OS"
          className="w-full grid grid-cols-5 gap-1 rounded-xl bg-[#0E291E]/95 border border-[#C88A3B]/65 hud-bevel p-1 pointer-events-auto"
        >
          {(
            [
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
                label: 'Связки',
                Icon: Flame,
                active: activeDrawerTab !== null && activeDrawerGroup === 'system',
                onClick: () => onOpenDrawer('system', 'habits_streaks'),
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
                active:
                  activeDrawerTab !== null &&
                  (activeDrawerGroup === 'finance' || activeDrawerGroup === 'chronicle'),
                onClick: () => onOpenDrawer('finance', 'finance'),
              },
            ] as const
          ).map(({ id, label, Icon, active, onClick }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                soundEngine.playClick();
                onClick();
              }}
              aria-current={active ? 'page' : undefined}
              className={`flex flex-col items-center justify-center py-1 px-0.5 rounded-lg text-[10.5px] font-semibold transition-colors min-w-0 ${
                active
                  ? 'bg-[#143528] border border-[#C88A3B] text-[#E6B566]'
                  : 'text-[#CFE2D7]/80 hover:text-[#F4EFE6]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate max-w-full mt-0.5">{label}</span>
            </button>
          ))}
        </nav>
      </div>

      {/* 4. DEEP OVERLAY DRAWER / MODAL OVER DARKENED CHARACTER BACKDROP */}
      {activeDrawerTab && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activeGroupSpec.title}
          className="fixed inset-0 z-40 bg-[#081711]/86 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4 select-text"
          onClick={(e) => {
            if (e.target === e.currentTarget) onCloseDrawer();
          }}
        >
          <div className="w-full max-w-5xl h-[90dvh] sm:h-[88dvh] rounded-t-2xl sm:rounded-2xl bg-[#081711] border-t-2 sm:border border-[#C88A3B]/75 hud-bevel flex flex-col overflow-hidden">
            {/* Drawer Header + Sub-tabs */}
            <div className="shrink-0 bg-[#0E291E] border-b border-[#C88A3B]/45 px-3.5 py-2.5 sm:px-5 sm:py-3 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="font-display text-lg sm:text-2xl font-bold text-[#E6B566] leading-tight truncate">
                    {activeGroupSpec.title}
                  </h2>
                  <p className="text-[11px] text-[#CFE2D7]/80 truncate">
                    {activeGroupSpec.subtitle}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onCloseDrawer}
                  className="w-9 h-9 rounded-lg bg-[#081711]/85 border border-[#5C4018] hover:border-[#E6B566] text-[#F4EFE6] flex items-center justify-center shrink-0"
                  aria-label="Закрыть окно и вернуться в Хаб"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {activeGroupSpec.tabs.map((tab) => {
                  const isActive = activeDrawerTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        soundEngine.playClick();
                        onSwitchDrawerTab(tab.id);
                      }}
                      className={`shrink-0 min-h-[34px] px-3 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                        isActive
                          ? 'bg-[#C88A3B] text-[#081711] border-[#E6B566] font-bold'
                          : 'bg-[#081711]/85 text-[#CFE2D7] border-[#5C4018] hover:border-[#C88A3B]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Scrollable Drawer Body */}
            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3 sm:px-5 py-4 pb-10">
              {renderDrawerContent(activeDrawerTab)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
