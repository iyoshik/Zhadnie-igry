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
  ShieldAlert,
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
import {
  evaluateActiveStatusEffects,
  type ActiveStatusEffect,
} from '../utils/statusEffects';
import { readAvatarGlbFromIdb } from '../utils/stateStorage';
import { soundEngine } from '../utils/sound';
import { EQUIPPED_AVATAR_IMG, STARTER_AVATAR_IMG } from './AvatarPedestal';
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
    subtitle: 'Квесты, главный шаг дня, Блэкаут / План Б и Квест возврата',
    tabs: [
      { id: 'day_season', label: 'День и Сезон' },
      { id: 'pedestal', label: '4 Столпа и Облик' },
      { id: 'cause_log', label: 'Причины и Баффы' },
    ],
  },
  body: {
    id: 'body',
    title: 'Тело, Сон, КБЖУ и 3D-Аватар',
    subtitle: 'Режим сна, вес/замеры, питание, тренировки и живая морфология .glb',
    tabs: [
      { id: 'trainer_food', label: 'Сон / Вес / Еда / Тренер' },
      { id: 'avatar_3d', label: '3D-Аватар (.glb)' },
      { id: 'pedestal', label: 'Фото и Облик' },
    ],
  },
  finance: {
    id: 'finance',
    title: 'Финансы, Босс «Чистый ноль» и Квесты',
    subtitle: 'Долги (Вода / Магазин / Сосед), фонды ПК / iPhone, воронка дохода',
    tabs: [
      { id: 'finance', label: 'Финансы и Босс' },
      { id: 'day_season', label: 'Квесты дня' },
      { id: 'cause_log', label: 'Причины и Баффы' },
    ],
  },
  system: {
    id: 'system',
    title: 'Статы, Дерево, Сеты, Вещи и Книги',
    subtitle: 'Дерево генома, связки 21д (100% / 50% / 0%), инвентарь и профессия',
    tabs: [
      { id: 'tree_stats', label: 'Дерево и Статы' },
      { id: 'habits_streaks', label: 'Связки и Сеты' },
      { id: 'inventory', label: 'Инвентарь' },
      { id: 'profession_books', label: 'Профессия и Книги' },
    ],
  },
  chronicle: {
    id: 'chronicle',
    title: 'Прогресс, YouTube, CauseLog и AI-Штаб',
    subtitle: 'Канал «Усатый.ЖиФ», журнал причин и EventLog, советники и полевой мост',
    tabs: [
      { id: 'cause_log', label: 'Причины и Баффы' },
      { id: 'goals_lore', label: 'Цели / YouTube / Хроника' },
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
  const [stageVisualMode, setStageVisualMode] = useState<'3d' | 'portrait'>('3d');
  const [selectedEffect, setSelectedEffect] = useState<ActiveStatusEffect | null>(null);
  const [selectedAnim, setSelectedAnim] = useState<string>('Idle');
  const [resetCamSignal, setResetCamSignal] = useState(0);
  const [cachedBuffer, setCachedBuffer] = useState<ArrayBuffer | null>(null);
  const [stage3dStatus, setStage3dStatus] = useState<Avatar3DLoadStatus | null>(null);

  const settings = useMemo(() => normalizeAvatar3DSettings(state.avatar3d), [state.avatar3d]);
  const { activeMorphs } = useMemo(
    () => resolveEffectiveAvatarMorphs(state, settings),
    [state, settings]
  );

  // Hydrate optional cached GLB binary from IndexedDB if user selected local/Drive .glb
  useEffect(() => {
    if (settings.sourceType === 'asset') {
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
  }, [settings.sourceType]);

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
  const portraitSrc = state.avatarMode === 'equipped' ? EQUIPPED_AVATAR_IMG : STARTER_AVATAR_IMG;
  const activeGroupSpec = DRAWER_GROUPS[activeDrawerGroup];

  const syncLabel = (() => {
    if (isRestoringData) return 'Восст...';
    if (driveAutoSyncInfo.status === 'syncing') return 'Синхр...';
    if (driveAutoSyncInfo.status === 'checking') return 'Сверка...';
    if (driveAutoSyncInfo.status === 'needs_reauth') return 'Drive: вход';
    if (driveAutoSyncInfo.status === 'error') return 'Drive: !';
    const tag =
      driveAutoSyncInfo.confirmedInSession && driveAutoSyncInfo.initialSyncComplete
        ? 'Drive ✓'
        : 'IDB ✓';
    const qCount = state.quarantine?.length ?? 0;
    return qCount > 0 ? `${tag} · К:${qCount}` : tag;
  })();

  const mainStepText = state.mainStepByDate?.[todayKey]?.text;
  const questPillText = mainStepText
    ? `Шаг дня: ${mainStepText}`
    : remainingDebt > 0
      ? `Босс «Чистый ноль»: ${remainingDebt} грн · Подтягивания ${state.benchmarks.pullups}/${state.benchmarks.pullupsGoal}`
      : `Чистый ноль взят · Подтягивания ${state.benchmarks.pullups}/${state.benchmarks.pullupsGoal}`;

  return (
    <div
      className={`min-h-[100dvh] w-full max-w-full bg-[#081711] text-[#F4EFE6] relative overflow-x-hidden flex flex-col ${
        state.recordingMode ? 'recording-mode' : ''
      }`}
    >
      {/* Subtle Dark-Emerald & Bronze Hall Ambient Backdrop */}
      <div
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(200,138,59,0.14),transparent_58%),radial-gradient(ellipse_at_bottom,rgba(14,41,30,0.92),#081711_74%)] recording-hide"
        aria-hidden="true"
      />

      {/* MAIN HUD COMMAND ROOM */}
      <div className="relative z-10 flex-1 w-full max-w-5xl mx-auto px-2.5 sm:px-5 pt-2.5 pb-20 flex flex-col gap-2.5">
        {/* 1. TOP CHARACTER HUD HEADER (Coin Emblem + Name + Level/XP + 3 Vitals + Data/Rec/Sound) */}
        <header className="rounded-xl bg-[#0E291E]/94 border border-[#C88A3B]/55 hud-bevel px-2.5 py-2 sm:px-3.5 sm:py-2.5 space-y-2">
          <div className="flex items-start gap-2.5">
            {/* Local Bronze-Emerald Coin Emblem */}
            <button
              type="button"
              onClick={() => onOpenDrawer('day', 'pedestal')}
              className="relative shrink-0 w-11 h-11 sm:w-13 sm:h-13 rounded-full border-2 border-[#E6B566] shadow-lg overflow-hidden bg-[#0B2017] hover:scale-105 transition-transform"
              title="Открыть профиль, 4 Столпа и облик персонажа"
            >
              <img
                src="/logo-zhif-coin.png"
                alt="Эмблема Усатый ЖИФ"
                className="w-full h-full object-cover"
              />
            </button>

            {/* Identity + Terracotta XP + Vitals */}
            <div className="flex-1 min-w-0 space-y-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-display text-base sm:text-xl font-bold text-[#E6B566] truncate leading-tight">
                    Ян Драгинский
                  </span>
                  <span className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-[#143528] border border-[#5C4018] text-[10px] font-semibold text-[#F4EFE6] whitespace-nowrap">
                    Усатый. ЖИФ
                  </span>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <span className="px-1.5 py-0.5 rounded bg-[#143528] border border-[#C88A3B]/65 text-[11px] font-mono font-bold text-[#E6B566] tabular-nums whitespace-nowrap">
                    Ур.{levelInfo.level} · ×{combinedMult.toFixed(2)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      soundEngine.playClick();
                      onOpenDataSettings();
                    }}
                    className="min-h-[28px] px-2 rounded bg-[#081711]/85 border border-[#C88A3B]/50 hover:border-[#E6B566] text-[10.5px] font-mono text-[#CFE2D7] flex items-center gap-1 whitespace-nowrap"
                    title="Данные, бэкап JSON, Google Drive, Полевой мост и Карантин"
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
                    onClick={onToggleRecordingMode}
                    aria-pressed={state.recordingMode}
                    className={`hidden sm:flex w-7 h-7 rounded items-center justify-center border ${
                      state.recordingMode
                        ? 'bg-[#C88A3B] text-[#081711] border-[#E6B566]'
                        : 'bg-[#081711]/85 text-rose-300 border-[#5C4018] hover:border-[#C88A3B]'
                    }`}
                    title="Режим съёмки YouTube"
                  >
                    <Clapperboard className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={onToggleSound}
                    className="w-7 h-7 rounded bg-[#081711]/85 border border-[#5C4018] hover:border-[#C88A3B] text-[#E6B566] flex items-center justify-center"
                    title={state.soundEnabled ? 'Выключить звук' : 'Включить звук'}
                  >
                    {state.soundEnabled ? (
                      <Volume2 className="w-3.5 h-3.5" />
                    ) : (
                      <VolumeX className="w-3.5 h-3.5 text-slate-500" />
                    )}
                  </button>
                </div>
              </div>

              {/* Terracotta XP Bar */}
              <div className="flex items-center gap-2">
                <div className="flex-1 h-2 rounded-full bg-[#081711] border border-[#5C4018] overflow-hidden">
                  <div
                    className="h-full bar-glow-terracotta rounded-full transition-[width] duration-500"
                    style={{ width: `${Math.max(3, levelInfo.progressPct)}%` }}
                  />
                </div>
                <span className="font-mono text-[10.5px] text-[#CFE2D7] tabular-nums whitespace-nowrap shrink-0">
                  {levelInfo.currentLevelXp}/{levelInfo.xpForNextLevel} XP
                  {levelInfo.gateBlocked ? (
                    <span className="text-amber-300 font-bold"> · Ворота (+{levelInfo.overflowXp})</span>
                  ) : null}
                </span>
              </div>

              {/* 3 Compact Vital Gauges: HP / Focus-Mana / Spirit */}
              <div className="grid grid-cols-3 gap-1.5 font-mono text-[10.5px] tabular-nums">
                <button
                  type="button"
                  onClick={() => onOpenDrawer('body', 'trainer_food')}
                  className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#0B2017] border border-[#5C4018]/80 hover:border-emerald-400/60"
                  title="HP · Тело — открыть Сон/Вес/Еду/Тренера"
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
                  className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#0B2017] border border-[#5C4018]/80 hover:border-sky-400/60"
                  title="Фокус · Мана — открыть День и Сезон"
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
                  className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#0B2017] border border-[#5C4018]/80 hover:border-[#E6B566]"
                  title="Дух · Spirit — открыть Баффы и Журнал причин"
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

        {/* 2. CLICKABLE ACTIVE BUFFS & DEBUFFS STRIP (Real Engine Status Effects) */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
            {statusEffects.effects.map((eff) => {
              const isSelected = selectedEffect?.id === eff.id;
              return (
                <button
                  key={eff.id}
                  type="button"
                  onClick={() => {
                    soundEngine.playClick();
                    setSelectedEffect(isSelected ? null : eff);
                  }}
                  className={`shrink-0 min-h-[28px] px-2 py-0.5 rounded-full border text-[11px] font-semibold flex items-center gap-1 transition-colors whitespace-nowrap ${
                    eff.kind === 'debuff'
                      ? isSelected
                        ? 'bg-rose-900/80 border-rose-300 text-white'
                        : 'bg-rose-950/65 border-rose-500/55 text-rose-200 hover:border-rose-300'
                      : isSelected
                        ? 'bg-[#C88A3B] border-[#E6B566] text-[#081711]'
                        : 'bg-[#0E291E]/90 border-[#C88A3B]/55 text-[#E6B566] hover:border-[#E6B566]'
                  }`}
                >
                  {eff.kind === 'debuff' ? (
                    <ShieldAlert className="w-3 h-3 shrink-0" />
                  ) : (
                    <Sparkles className="w-3 h-3 shrink-0" />
                  )}
                  <span className="tabular-nums">{eff.shortBadge}</span>
                </button>
              );
            })}
          </div>

          {selectedEffect && (
            <div
              className={`rounded-xl border px-3 py-2.5 text-xs space-y-1 hud-bevel ${
                selectedEffect.kind === 'debuff'
                  ? 'bg-rose-950/85 border-rose-400/60 text-rose-100'
                  : 'bg-[#0E291E]/96 border-[#C88A3B]/70 text-[#F4EFE6]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold flex items-center gap-1.5">
                  {selectedEffect.kind === 'debuff' ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-300 shrink-0" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-[#E6B566] shrink-0" />
                  )}
                  <span>{selectedEffect.title}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedEffect(null)}
                  className="text-slate-300 hover:text-white p-0.5"
                  aria-label="Закрыть карточку эффекта"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="text-[11px] opacity-90">
                <strong>Причина:</strong> {selectedEffect.cause}
              </div>
              <div className="text-[11px] opacity-90">
                <strong>Влияние:</strong> {selectedEffect.impact}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/10 text-[11px]">
                <span>
                  <strong>Снятие / удержание:</strong> {selectedEffect.removalCondition}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedEffect.targetTab;
                    setSelectedEffect(null);
                    onOpenDrawer(resolveDrawerGroupForTab(target), target);
                  }}
                  className="px-2 py-0.5 rounded bg-[#C88A3B] text-[#081711] font-bold text-[10.5px] shrink-0"
                >
                  Открыть раздел →
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 3. TOP HUB PAIR (Состояние / Трекеры — sits cleanly above character stage) */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => onOpenDrawer('body', 'trainer_food')}
            className="rounded-xl bg-[#0E291E]/90 border border-[#C88A3B]/50 hover:border-[#E6B566] hud-bevel px-2.5 py-2 text-left transition-colors min-w-0"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <Dumbbell className="w-4 h-4 text-[#E6B566] shrink-0" />
              <span className="font-display text-sm sm:text-base font-bold text-[#F4EFE6] truncate">
                Состояние
              </span>
            </div>
            <p className="font-mono text-[11px] text-[#CFE2D7] tabular-nums truncate mt-0.5">
              {state.owner.weightKg.toFixed(1)} кг · Сон {state.owner.sleepHours.toFixed(1)}ч · {todayFoodTotals.kcal} ккал
            </p>
          </button>

          <button
            type="button"
            onClick={() => onOpenDrawer('finance', 'finance')}
            className="rounded-xl bg-[#0E291E]/90 border border-[#C88A3B]/50 hover:border-[#E6B566] hud-bevel px-2.5 py-2 text-left transition-colors min-w-0"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <Shield className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="font-display text-sm sm:text-base font-bold text-[#F4EFE6] truncate">
                Трекеры
              </span>
            </div>
            <p className="font-mono text-[11px] text-[#E6B566] tabular-nums truncate mt-0.5">
              Долг: {remainingDebt} ₴ · Фонды: {fundsSaved} ₴
            </p>
          </button>
        </div>

        {/* 4. CENTER LIVE CHARACTER STAGE (3D yoshik_avatar.glb default, unobstructed face/torso/right forearm tattoo) */}
        <section
          aria-label="Живая сцена персонажа"
          className="relative flex-1 min-h-[340px] sm:min-h-[420px] flex flex-col gap-1.5"
        >
          {/* Compact Stage Toolbar ABOVE viewport (never overlaps character) */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 px-1 text-[11px]">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  setStageVisualMode('3d');
                }}
                className={`min-h-[28px] px-2.5 rounded-md font-semibold border flex items-center gap-1 ${
                  stageVisualMode === '3d'
                    ? 'bg-[#C88A3B] text-[#081711] border-[#E6B566]'
                    : 'bg-[#0E291E]/90 text-[#CFE2D7] border-[#5C4018]'
                }`}
              >
                <Box className="w-3 h-3" />
                <span>3D yoshik_avatar</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  soundEngine.playClick();
                  setStageVisualMode('portrait');
                }}
                className={`min-h-[28px] px-2.5 rounded-md font-semibold border flex items-center gap-1 ${
                  stageVisualMode === 'portrait'
                    ? 'bg-[#C88A3B] text-[#081711] border-[#E6B566]'
                    : 'bg-[#0E291E]/90 text-[#CFE2D7] border-[#5C4018]'
                }`}
              >
                <User className="w-3 h-3" />
                <span>Портрет</span>
              </button>
            </div>

            {stageVisualMode === '3d' ? (
              <div className="flex items-center gap-1 flex-wrap">
                {availableAnims.slice(0, 3).map((clip) => {
                  const isAct = clip.toLowerCase() === selectedAnim.toLowerCase();
                  return (
                    <button
                      key={clip}
                      type="button"
                      onClick={() => setSelectedAnim(clip)}
                      className={`min-h-[26px] px-2 rounded border text-[10px] font-mono ${
                        isAct
                          ? 'bg-[#143528] border-[#E6B566] text-[#E6B566]'
                          : 'bg-[#081711]/85 border-[#5C4018] text-[#CFE2D7]'
                      }`}
                    >
                      {ANIM_LABELS[clip.toLowerCase()] ?? clip}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => onUpdateAvatar3DSettings({ autoRotate: !settings.autoRotate })}
                  className="min-h-[26px] px-2 rounded bg-[#081711]/85 border border-[#5C4018] text-[#E6B566] flex items-center gap-1 text-[10px]"
                  title="Вращение 3D-аватара"
                >
                  {settings.autoRotate ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                </button>
                <button
                  type="button"
                  onClick={() => setResetCamSignal((n) => n + 1)}
                  className="min-h-[26px] px-2 rounded bg-[#081711]/85 border border-[#5C4018] text-[#CFE2D7] flex items-center"
                  title="Сбросить ракурс"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenDrawer('body', 'avatar_3d')}
                  className="min-h-[26px] px-2 rounded bg-[#143528] border border-[#C88A3B]/55 text-[#E6B566] text-[10px] font-semibold"
                >
                  Морфы →
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onOpenDrawer('day', 'pedestal')}
                className="min-h-[26px] px-2.5 rounded bg-[#143528] border border-[#C88A3B]/55 text-[#E6B566] text-[10.5px] font-semibold"
              >
                4 Столпа и Фото →
              </button>
            )}
          </div>

          {/* Unobstructed Character Viewport */}
          {stageVisualMode === '3d' ? (
            <Suspense
              fallback={
                <div className="w-full h-[350px] sm:h-[430px] rounded-xl border border-[#C88A3B]/45 bg-[#081711] flex items-center justify-center text-xs font-mono text-[#E6B566]">
                  Инициализация 3D-сцены yoshik_avatar.glb...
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
                className="h-[350px] sm:h-[430px]"
                onStatusChange={setStage3dStatus}
              />
            </Suspense>
          ) : (
            <div className="w-full h-[350px] sm:h-[430px] rounded-xl border border-[#C88A3B]/45 bg-[radial-gradient(circle_at_50%_42%,rgba(200,138,59,0.16),#081711_74%)] flex items-center justify-center p-2 overflow-hidden">
              <img
                src={portraitSrc}
                alt="Ян Драгинский — персонаж Усатый ЖИФ"
                className="h-full w-auto max-w-full object-contain select-none"
              />
            </div>
          )}
        </section>

        {/* 5. BOTTOM HUB PAIR (Статы и Дерево / Прогресс и Лог) + COMPACT QUEST PILL */}
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onOpenDrawer('system', 'tree_stats')}
              className="rounded-xl bg-[#0E291E]/90 border border-[#C88A3B]/50 hover:border-[#E6B566] hud-bevel px-2.5 py-2 text-left transition-colors min-w-0"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <Brain className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="font-display text-sm sm:text-base font-bold text-[#F4EFE6] truncate">
                  Статы и Дерево
                </span>
              </div>
              <p className="font-mono text-[11px] text-emerald-300 tabular-nums truncate mt-0.5">
                {effectiveStats.confirmedAverageRating}/100 · {state.totalXp} XP · AI ${state.finance.monthlyIncomeUsd}
              </p>
            </button>

            <button
              type="button"
              onClick={() => onOpenDrawer('chronicle', 'cause_log')}
              className="rounded-xl bg-[#0E291E]/90 border border-[#C88A3B]/50 hover:border-[#E6B566] hud-bevel px-2.5 py-2 text-left transition-colors min-w-0"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <Target className="w-4 h-4 text-[#E6B566] shrink-0" />
                <span className="font-display text-sm sm:text-base font-bold text-[#F4EFE6] truncate">
                  Прогресс и Лог
                </span>
              </div>
              <p className="font-mono text-[11px] text-[#E6B566] tabular-nums truncate mt-0.5">
                YT {state.youtube.subscribers}/{state.youtube.subscribersGoal} · Лог {state.eventLog.length}
              </p>
            </button>
          </div>

          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => onOpenDrawer(mainStepText ? 'day' : 'finance', mainStepText ? 'day_season' : 'finance')}
              className="max-w-full inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#0E291E]/95 border border-[#C88A3B]/65 hud-bevel hover:border-[#E6B566] text-[11px] text-[#F4EFE6]"
            >
              <Activity className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="truncate font-mono tabular-nums">{questPillText}</span>
            </button>
          </div>
        </div>
      </div>

      {/* 6. DEEP OVERLAY DRAWER / MODAL OVER LIVE HUD STAGE */}
      {activeDrawerTab && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activeGroupSpec.title}
          className="fixed inset-0 z-40 bg-[#081711]/82 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) onCloseDrawer();
          }}
        >
          <div className="w-full max-w-5xl h-[88dvh] sm:h-[86dvh] rounded-t-2xl sm:rounded-2xl bg-[#081711] border-t-2 sm:border border-[#C88A3B]/70 hud-bevel flex flex-col overflow-hidden">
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
            <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-5 py-4 pb-8">
              {renderDrawerContent(activeDrawerTab)}
            </div>
          </div>
        </div>
      )}

      {/* 7. SINGLE CLEAN BOTTOM NAVIGATION BAR (NO DUPLICATE SIDE NAV BUTTONS) */}
      <div className="fixed bottom-0 inset-x-0 z-50 px-2 pb-[max(0.45rem,env(safe-area-inset-bottom))] pt-1 bg-gradient-to-t from-[#081711] via-[#081711]/95 to-transparent">
        <nav
          aria-label="Основная навигация RPG OS"
          className="max-w-xl mx-auto grid grid-cols-5 gap-1 rounded-xl bg-[#0E291E]/96 border border-[#C88A3B]/65 hud-bevel p-1"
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
              className={`flex flex-col items-center justify-center py-1 px-0.5 rounded-lg text-[10.5px] font-semibold transition-colors ${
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
    </div>
  );
};
