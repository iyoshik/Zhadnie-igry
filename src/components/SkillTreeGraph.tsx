import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BaseEdge,
  Controls,
  getBezierPath,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Coins,
  Crown,
  Dumbbell,
  Flame,
  Focus,
  Heart,
  Lock,
  Moon,
  Shield,
  Sparkles,
  Target,
  TrendingUp,
  Utensils,
  Video,
  X,
} from 'lucide-react';
import type { PlayerState, StatKey } from '../types/rpg';
import {
  computeEffectiveStats,
  evaluateLevelGate,
  evaluateSystemCascade,
  getLevelInfo,
  STAT_META,
} from '../utils/engine';
import { evaluateSynergyCombos } from '../utils/habitsAndBlindSpots';
import { getLocalDateKey, resolveFoodEntryDateKey } from '../utils/pillarsCalendar';
import { buildCauseLog, type CauseLogEntry } from '../utils/statusEffects';
import { soundEngine } from '../utils/sound';

export type SkillBranchId = 'core' | 'health' | 'career' | 'finance' | 'zhif';
export type SkillNodeStatus = 'unlocked' | 'active' | 'locked' | 'debuffed';

export interface SkillTreeNodeSpec {
  id: string;
  branch: SkillBranchId;
  branchLabel: string;
  title: string;
  shortLabel: string;
  tierRoman: 'I' | 'II' | 'III' | 'IV';
  status: SkillNodeStatus;
  progressText: string;
  progressPct: number;
  conditionText: string;
  proofRule: string;
  multiplierText: string;
  statKeys: StatKey[];
  iconName:
    | 'dumbbell'
    | 'moon'
    | 'utensils'
    | 'heart'
    | 'book'
    | 'code'
    | 'coins'
    | 'shield'
    | 'crown'
    | 'flame'
    | 'video'
    | 'target';
  isMajorHub?: boolean;
  causeKeywords: string[];
  position: { x: number; y: number };
}

interface CrestNodeData extends Record<string, unknown> {
  level: number;
  gateBlocked: boolean;
  avgRating: number;
  coinSrc: string;
  selected: boolean;
}

interface MedallionNodeData extends Record<string, unknown> {
  spec: SkillTreeNodeSpec;
  selected: boolean;
}

interface RootsNodeData extends Record<string, unknown> {
  cleanStreak: number;
  level: number;
}

interface EnergyEdgeData extends Record<string, unknown> {
  active: boolean;
  debuffed?: boolean;
  branch: SkillBranchId;
}

function resolvePublicAsset(relPath: string): string {
  const base =
    typeof import.meta !== 'undefined' &&
    typeof import.meta.env !== 'undefined' &&
    typeof import.meta.env.BASE_URL === 'string'
      ? import.meta.env.BASE_URL
      : '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}${relPath.replace(/^\/+/, '')}`;
}

function renderSkillIcon(name: SkillTreeNodeSpec['iconName'], className: string) {
  switch (name) {
    case 'dumbbell':
      return <Dumbbell className={className} />;
    case 'moon':
      return <Moon className={className} />;
    case 'utensils':
      return <Utensils className={className} />;
    case 'heart':
      return <Heart className={className} />;
    case 'book':
      return <BookOpen className={className} />;
    case 'code':
      return <Focus className={className} />;
    case 'coins':
      return <Coins className={className} />;
    case 'shield':
      return <Shield className={className} />;
    case 'crown':
      return <Crown className={className} />;
    case 'flame':
      return <Flame className={className} />;
    case 'video':
      return <Video className={className} />;
    case 'target':
    default:
      return <Target className={className} />;
  }
}

/* ---------- CUSTOM REACT FLOW EDGE: ORGANIC BRONZE BRANCH & GLOWING GOLDEN CONDUIT ---------- */
const StitchEnergyEdge: React.FC<EdgeProps<Edge<EnergyEdgeData>>> = ({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}) => {
  const [edgePath] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    curvature: 0.34,
  });

  const isActive = Boolean(data?.active);
  const isDebuffed = Boolean(data?.debuffed);

  return (
    <g>
      {/* Underlying weathered bronze root/branch */}
      <BaseEdge
        id={`${id}-base`}
        path={edgePath}
        style={{
          stroke: isDebuffed ? '#B85A1E' : isActive ? '#8F6124' : '#3C4D43',
          strokeWidth: isActive ? 5.5 : 3.2,
          strokeOpacity: isActive ? 0.82 : 0.48,
        }}
      />
      {/* Glowing golden luminous conduit when unlocked/active */}
      {isActive && (
        <>
          <path
            d={edgePath}
            fill="none"
            stroke={isDebuffed ? '#FBBF24' : '#E6B566'}
            strokeWidth={3.6}
            strokeOpacity={0.35}
            style={{ filter: 'blur(3px)' }}
          />
          <path
            d={edgePath}
            fill="none"
            stroke={isDebuffed ? '#FBBF24' : '#F4DFB0'}
            strokeWidth={2}
            strokeDasharray="10 18"
            strokeLinecap="round"
            className="skill-edge-flow"
          />
        </>
      )}
    </g>
  );
};

/* ---------- CUSTOM NODE 1: TOP CREST MEDALLION (STITCH REFERENCE) ---------- */
const CrestMedallionNode: React.FC<NodeProps<Node<CrestNodeData>>> = ({ data }) => {
  return (
    <div
      className={`relative flex flex-col items-center select-none transition-transform duration-200 ${
        data.selected ? 'scale-[1.04]' : 'hover:scale-[1.02]'
      }`}
    >
      <Handle type="source" position={Position.Bottom} className="!opacity-0 !w-2 !h-2" />
      <div className="relative w-[178px] h-[178px] flex items-center justify-center">
        {/* Ornate double antique-bronze ring with curved title text */}
        <svg viewBox="0 0 200 200" className="absolute inset-0 w-full h-full drop-shadow-[0_10px_24px_rgba(8,23,17,0.9)]">
          <defs>
            <linearGradient id="crestBronze" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#E6B566" />
              <stop offset="50%" stopColor="#C88A3B" />
              <stop offset="100%" stopColor="#663E00" />
            </linearGradient>
            <path id="crestUpperArc" d="M 16,104 A 84,84 0 1,1 184,104" />
            <path id="crestLowerArc" d="M 38,118 A 66,66 0 0,0 162,118" />
          </defs>
          <circle cx="100" cy="100" r="94" fill="#0E291E" stroke="url(#crestBronze)" strokeWidth="5" />
          <circle cx="100" cy="100" r="85" fill="none" stroke="#E6B566" strokeOpacity="0.45" strokeWidth="1.2" />
          <circle cx="100" cy="100" r="60" fill="#143528" stroke="url(#crestBronze)" strokeWidth="3.5" />
          <text fill="#F4EFE6" fontSize="8.6" fontWeight="700" letterSpacing="0.8">
            <textPath href="#crestUpperArc" startOffset="50%" textAnchor="middle">
              ЯН ДРАГИНСКИЙ · ПУТЬ ТРАНСФОРМАЦИИ
            </textPath>
          </text>
          <text fill="#E6B566" fontSize="11.5" fontWeight="700" letterSpacing="2.2">
            <textPath href="#crestLowerArc" startOffset="50%" textAnchor="middle">
              НАВЫКИ
            </textPath>
          </text>
        </svg>

        {/* Center Portrait Coin (zoomed cleanly onto portrait face/shoulders with zero duplicate rim text) */}
        <div className="relative z-10 w-[96px] h-[96px] rounded-full overflow-hidden border-2 border-[#E6B566] bg-[#0B2017] shadow-inner">
          <img
            src={data.coinSrc}
            alt="Ян Драгинский"
            className="w-full h-full object-cover scale-[1.72] translate-y-[4%]"
          />
        </div>
      </div>

      {/* Level Plaque Underneath */}
      <div
        className={`-mt-3 relative z-20 px-4 py-1 rounded-full border-2 shadow-lg text-xs font-bold tabular-nums tracking-wide ${
          data.gateBlocked
            ? 'bg-[#B85A1E] border-[#FBBF24] text-[#F4EFE6]'
            : 'bg-gradient-to-b from-[#1B3F30] to-[#0E291E] border-[#C88A3B] text-[#E6B566]'
        }`}
      >
        Уровень {data.level} · {data.avgRating}/100{data.gateBlocked ? ' · Ворота' : ''}
      </div>
    </div>
  );
};

/* ---------- CUSTOM NODE 2: SKILL WAX-SEAL / BRONZE MEDALLION ---------- */
const SkillMedallionNode: React.FC<NodeProps<Node<MedallionNodeData>>> = ({ data }) => {
  const { spec, selected } = data;
  const isMajor = Boolean(spec.isMajorHub);
  const sizeClass = isMajor ? 'w-[94px] h-[94px]' : 'w-[78px] h-[78px]';
  const iconClass = isMajor ? 'w-9 h-9' : 'w-7 h-7';

  const outerStyle =
    spec.status === 'unlocked'
      ? spec.branch === 'zhif'
        ? 'bg-gradient-to-br from-[#E6B566] via-[#C88A3B] to-[#8C5314] border-[#F4DFB0] text-[#081711] shadow-[0_0_24px_rgba(230,181,102,0.42)]'
        : 'bg-gradient-to-br from-[#D97834] via-[#B85A1E] to-[#74340C] border-[#E6B566] text-[#F4EFE6] shadow-[0_0_24px_rgba(200,138,59,0.42)]'
      : spec.status === 'active'
        ? 'bg-gradient-to-br from-[#1B3F30] via-[#143528] to-[#0B2017] border-[#E6B566] text-[#E6B566] skill-node-pulse'
        : spec.status === 'debuffed'
          ? 'bg-gradient-to-br from-[#4C1D13] via-[#2B120C] to-[#140A08] border-[#EF4444] text-[#FBBF24] shadow-[0_0_20px_rgba(239,68,68,0.38)]'
          : 'bg-gradient-to-br from-[#182921] via-[#101D17] to-[#0A1410] border-[#5C4018]/80 text-[#CFE2D7]/50';

  return (
    <div className="relative flex flex-col items-center select-none group">
      <Handle type="target" position={Position.Top} className="!opacity-0 !w-2 !h-2" />
      <Handle type="source" position={Position.Bottom} className="!opacity-0 !w-2 !h-2" />

      {/* Branch Header Above Major Medallions */}
      {isMajor && (
        <div className="mb-1.5 px-2.5 py-0.5 rounded-full bg-[#081711]/90 border border-[#C88A3B]/65 text-[11px] font-display font-bold tracking-wider uppercase text-[#E6B566] whitespace-nowrap shadow">
          {spec.branchLabel}
        </div>
      )}

      {/* Medallion Circle */}
      <div className="relative flex items-center justify-center">
        {/* Ethereal misty halo for locked nodes (matching stitch-refs/jpeg.png) */}
        {spec.status === 'locked' && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-2.5 rounded-full border border-[#E6B566]/25"
            style={{
              boxShadow: 'inset 0 0 14px rgba(230, 181, 102, 0.14), 0 0 14px rgba(230, 181, 102, 0.12)',
            }}
          />
        )}

        {/* Active selection golden reticle */}
        {selected && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-2 rounded-full border-2 border-dashed border-[#E6B566] shadow-[0_0_18px_rgba(230,181,102,0.55)]"
          />
        )}

        <div
          className={`relative ${sizeClass} rounded-full border-[3px] flex flex-col items-center justify-center transition-transform duration-150 ${
            selected ? 'scale-105' : 'group-hover:scale-105'
          } ${outerStyle}`}
        >
          {/* Inner engraved metallic bezel ring */}
          <div className="pointer-events-none absolute inset-[5px] rounded-full border border-white/20" />

          {spec.status === 'locked' ? (
            <div className="flex flex-col items-center">
              <Lock className="w-6 h-6 text-[#C88A3B]/70" />
            </div>
          ) : (
            renderSkillIcon(spec.iconName, iconClass)
          )}

          {/* Roman Tier Badge */}
          <span
            className={`absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full border text-[10.5px] font-bold flex items-center justify-center shadow ${
              spec.status === 'unlocked'
                ? 'bg-[#081711] border-[#E6B566] text-[#E6B566]'
                : spec.status === 'debuffed'
                  ? 'bg-[#EF4444] border-[#F4EFE6] text-[#081711]'
                  : 'bg-[#0E291E] border-[#5C4018] text-[#CFE2D7]'
            }`}
          >
            {spec.tierRoman}
          </span>

          {/* Unlocked checkmark or debuff badge */}
          {spec.status === 'unlocked' && (
            <span className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-[#34D399] border border-[#081711] text-[#081711] flex items-center justify-center shadow">
              <CheckCircle2 className="w-3.5 h-3.5" />
            </span>
          )}
          {spec.status === 'debuffed' && (
            <span className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-[#FBBF24] border border-[#081711] text-[#081711] flex items-center justify-center shadow">
              <AlertTriangle className="w-3.5 h-3.5" />
            </span>
          )}
        </div>
      </div>

      {/* Crisp Title + Live Value Pill Underneath */}
      <div className="mt-1.5 text-center max-w-[132px]">
        <div
          className={`text-[11.5px] font-bold leading-tight ${
            selected
              ? 'text-[#E6B566]'
              : spec.status === 'locked'
                ? 'text-[#CFE2D7]/65'
                : 'text-[#F4EFE6]'
          }`}
        >
          {spec.shortLabel}
        </div>
        <div
          className={`mt-0.5 inline-block px-2 py-0.5 rounded bg-[#081711]/90 border text-[10px] font-semibold tabular-nums ${
            spec.status === 'unlocked'
              ? 'border-[#34D399]/55 text-[#34D399]'
              : spec.status === 'debuffed'
                ? 'border-[#EF4444]/65 text-[#FBBF24]'
                : spec.status === 'active'
                  ? 'border-[#C88A3B]/70 text-[#E6B566]'
                  : 'border-[#5C4018]/60 text-[#CFE2D7]/60'
          }`}
        >
          {spec.progressText}
        </div>
      </div>
    </div>
  );
};

/* ---------- CUSTOM NODE 3: ANCIENT BRONZE ROOTS ANCHOR ---------- */
const RootsAnchorNode: React.FC<NodeProps<Node<RootsNodeData>>> = ({ data }) => {
  return (
    <div className="relative flex flex-col items-center pointer-events-none select-none">
      <Handle type="target" position={Position.Top} className="!opacity-0 !w-2 !h-2" />
      <svg viewBox="0 0 260 96" className="w-[240px] h-[88px] opacity-90">
        <defs>
          <linearGradient id="rootGold" x1="50%" y1="0%" x2="50%" y2="100%">
            <stop offset="0%" stopColor="#E6B566" />
            <stop offset="55%" stopColor="#C88A3B" />
            <stop offset="100%" stopColor="#5C4018" stopOpacity="0.25" />
          </linearGradient>
        </defs>
        <g fill="none" stroke="url(#rootGold)" strokeLinecap="round">
          <path d="M 130 4 C 130 34, 128 52, 130 84" strokeWidth="7" />
          <path d="M 130 22 C 102 42, 72 60, 26 84" strokeWidth="4.2" />
          <path d="M 130 22 C 158 42, 188 60, 234 84" strokeWidth="4.2" />
          <path d="M 128 38 C 98 56, 84 74, 58 90" strokeWidth="2.8" />
          <path d="M 132 38 C 162 56, 176 74, 202 90" strokeWidth="2.8" />
          <path d="M 118 46 C 104 66, 98 78, 92 92" strokeWidth="2.2" />
          <path d="M 142 46 C 156 66, 162 78, 168 92" strokeWidth="2.2" />
        </g>
      </svg>
      <div className="-mt-4 px-3 py-0.5 rounded-full bg-[#0E291E]/95 border border-[#5C4018] text-[10.5px] font-semibold text-[#CFE2D7]/80 tabular-nums">
        Корни Системы · Точка А · Чистых дней: {data.cleanStreak}
      </div>
    </div>
  );
};

const NODE_TYPES = {
  crest: CrestMedallionNode,
  medallion: SkillMedallionNode,
  roots: RootsAnchorNode,
};

const EDGE_TYPES = {
  energy: StitchEnergyEdge,
};

/* ---------- BUILD LIVE SKILL TREE GRAPH FROM REAL PLAYER STATE ---------- */
function buildSkillTreeSpecs(state: PlayerState): SkillTreeNodeSpec[] {
  const effective = computeEffectiveStats(state);
  const cascade = evaluateSystemCascade(state);
  const levelInfo = getLevelInfo(state.totalXp, state);
  const combos = evaluateSynergyCombos(state);

  const todayKey = getLocalDateKey();
  const todayProtein = (state.foodLog ?? []).reduce(
    (sum, item) => (resolveFoodEntryDateKey(item) === todayKey ? sum + (item.protein || 0) : sum),
    0
  );
  const remainingDebt = state.finance.debts.reduce((s, d) => s + Math.max(0, d.remaining), 0);
  const totalDebtStart = state.finance.debts.reduce((s, d) => s + Math.max(0, d.total), 0) || 1050;
  const debtPaid = Math.max(0, totalDebtStart - remainingDebt);
  const debtPaidPct = Math.min(100, Math.round((debtPaid / totalDebtStart) * 100));
  const fundsSaved = state.finance.funds.reduce((s, f) => s + Math.max(0, f.saved), 0);
  const fundsTarget = state.finance.funds.reduce((s, f) => s + Math.max(0, f.target), 0) || 1;

  const pullups = state.benchmarks.pullups;
  const pullupsGoal = state.benchmarks.pullupsGoal || 15;
  const booksRead = state.books.filter((b) => b.completed || b.status === 'completed').length;
  const booksActive = state.books.filter((b) => b.progress > 0).length;
  const profSkills = state.profession?.skills ?? [];
  const avgSkillLevel =
    profSkills.length > 0
      ? Math.round(
          profSkills.reduce(
            (sum, sk) =>
              sum + Math.min(100, (sk.level - 1) * 20 + Math.round((sk.xp / Math.max(1, sk.maxXp)) * 20)),
            0
          ) / profSkills.length
        )
      : 0;
  const maxHabitStreak = (state.habits ?? []).reduce(
    (mx, h) => Math.max(mx, h.bestStreak || 0, h.completedDates?.length || 0),
    0
  );
  const activeComboWeight = combos.some((c) => c.effectiveBonusXp > 0)
    ? cascade.isStabilizing
      ? '50%'
      : '100%'
    : state.relapseControl.debuffActive
      ? '0% (замок)'
      : '100%';

  const bodyMult = cascade.getCategoryEffect('strength_workout', 1.5).multiplier;
  const mindMult = cascade.getCategoryEffect('english', 1.5).multiplier;
  const influenceMult = cascade.getCategoryEffect('sales_finance', 1.5).multiplier;

  const bodyAvg = Math.round(
    (effective.confirmedTotal.strength +
      effective.confirmedTotal.endurance +
      effective.confirmedTotal.flexibility) /
      3
  );
  const careerAvg = Math.round(
    (effective.confirmedTotal.intelligence +
      effective.confirmedTotal.focus +
      effective.confirmedTotal.mastery) /
      3
  );
  const zhifAvg = Math.round(
    (effective.confirmedTotal.discipline +
      effective.confirmedTotal.resilience +
      effective.confirmedTotal.charisma) /
      3
  );

  const isSleepDebuff = state.owner.sleepHours < 6.5;
  const isRelapse = state.relapseControl.debuffActive;

  return [
    // BRANCH 1: ЗДОРОВЬЕ (LEFT)
    {
      id: 'branch_health',
      branch: 'health',
      branchLabel: 'Здоровье',
      title: 'Ветка «Здоровье» · Тело и Энергия',
      shortLabel: 'Здоровье',
      tierRoman: 'I',
      status: isSleepDebuff ? 'debuffed' : bodyAvg >= 28 ? 'unlocked' : 'active',
      progressText: `${bodyAvg}/100 · ×${bodyMult.toFixed(2)}`,
      progressPct: bodyAvg,
      conditionText: 'База тела: Сила, Выносливость, Гибкость + сон ≥ 6.5 ч и регулярные тренировки.',
      proofRule: 'Засчитываются только подтверждённые тренировки, ходьба 3 км, сон и замеры.',
      multiplierText: `Контур Тела: ×${bodyMult.toFixed(2)} (HP ${cascade.effectiveHp}/100)`,
      statKeys: ['strength', 'endurance', 'flexibility'],
      iconName: 'dumbbell',
      isMajorHub: true,
      causeKeywords: ['сон', 'недосып', 'трен', 'подтяг', 'ходьб', 'вес', 'hp', 'еда', 'белок'],
      position: { x: 110, y: 240 },
    },
    {
      id: 'health_sleep',
      branch: 'health',
      branchLabel: 'Здоровье',
      title: 'Восстановление и Режим Сна',
      shortLabel: 'Режим Сна',
      tierRoman: 'I',
      status: isSleepDebuff ? 'debuffed' : state.owner.sleepHours >= 7.0 ? 'unlocked' : 'active',
      progressText: `${state.owner.sleepHours.toFixed(1)} ч · ×${cascade.sleepMult.toFixed(2)}`,
      progressPct: Math.min(100, Math.round((state.owner.sleepHours / 7.5) * 100)),
      conditionText: 'Сон ≥ 7.0 ч снимает штраф 0.78× и потолок Маны 72. Ниже 6.5 ч — дебафф недосыпа.',
      proofRule: 'Фиксация сна в разделе «Тренер / Еда / Замеры» или через Telegram-мост.',
      multiplierText: `Множитель сна: ×${cascade.sleepMult.toFixed(2)}`,
      statKeys: ['resilience', 'endurance'],
      iconName: 'moon',
      causeKeywords: ['сон', 'недосып', 'мана', 'hp'],
      position: { x: 15, y: 420 },
    },
    {
      id: 'health_pullups',
      branch: 'health',
      branchLabel: 'Здоровье',
      title: 'Турник и Силовая База',
      shortLabel: 'Турник 15',
      tierRoman: 'II',
      status: pullups >= pullupsGoal ? 'unlocked' : pullups >= 3 ? 'active' : 'locked',
      progressText: `${pullups}/${pullupsGoal} повт`,
      progressPct: Math.min(100, Math.round((pullups / pullupsGoal) * 100)),
      conditionText: `Цель: ${pullupsGoal} чистых подтягиваний. Промежуточное открытие от 3 повторений.`,
      proofRule: 'Структурированная тренировка или обновление бенчмарка с подходом.',
      multiplierText: `Сила: ${effective.confirmedTotal.strength.toFixed(1)}/100 · ×${bodyMult.toFixed(2)}`,
      statKeys: ['strength', 'endurance'],
      iconName: 'dumbbell',
      causeKeywords: ['подтяг', 'турник', 'трен', 'силов', 'отжим'],
      position: { x: 185, y: 420 },
    },
    {
      id: 'health_nutrition',
      branch: 'health',
      branchLabel: 'Здоровье',
      title: 'Топливо и Белок Дня',
      shortLabel: 'Питание / Белок',
      tierRoman: 'II',
      status:
        todayProtein >= 100
          ? 'unlocked'
          : (state.foodLog?.length ?? 0) > 0
            ? 'active'
            : 'locked',
      progressText: `Б ${Math.round(todayProtein)}г · ${state.owner.weightKg.toFixed(1)} кг`,
      progressPct: Math.min(100, Math.round((todayProtein / 120) * 100)),
      conditionText: 'Держать белок ≥ 100–120 г/день и логировать КБЖУ для чистого роста без срывов.',
      proofRule: 'Запись приёмов пищи в дневнике КБЖУ (только факты без мусорных 0 ккал).',
      multiplierText: `Вес: ${state.owner.weightKg.toFixed(1)} кг · Записей еды: ${state.foodLog?.length ?? 0}`,
      statKeys: ['strength', 'flexibility'],
      iconName: 'utensils',
      causeKeywords: ['еда', 'питани', 'белок', 'ккал', 'вес'],
      position: { x: 65, y: 600 },
    },

    // BRANCH 2: КАРЬЕРА (RIGHT)
    {
      id: 'branch_career',
      branch: 'career',
      branchLabel: 'Карьера',
      title: 'Ветка «Карьера» · AI-Разработка и Навыки',
      shortLabel: 'Карьера',
      tierRoman: 'I',
      status: careerAvg >= 30 ? 'unlocked' : 'active',
      progressText: `${careerAvg}/100 · ×${mindMult.toFixed(2)}`,
      progressPct: careerAvg,
      conditionText: 'Развитие AI-стека, фокуса, английского и библиотеки знаний для выхода на доход.',
      proofRule: 'Подтверждённые сессии кода, Deep Work, английский и заметки по книгам.',
      multiplierText: `Контур Разума: ×${mindMult.toFixed(2)} (Мана ${cascade.effectiveMana}/100)`,
      statKeys: ['intelligence', 'focus', 'mastery'],
      iconName: 'book',
      isMajorHub: true,
      causeKeywords: ['код', 'ai', 'книг', 'англ', 'фокус', 'навык', 'deep work', 'професс'],
      position: { x: 630, y: 240 },
    },
    {
      id: 'career_code',
      branch: 'career',
      branchLabel: 'Карьера',
      title: 'AI-Стек и Главный Шаг',
      shortLabel: 'AI-Код и Продукт',
      tierRoman: 'II',
      status:
        state.finance.monthlyIncomeUsd >= 500 || avgSkillLevel >= 55
          ? 'unlocked'
          : avgSkillLevel >= 15
            ? 'active'
            : 'locked',
      progressText: `Навыки ${avgSkillLevel}% · $${state.finance.monthlyIncomeUsd}`,
      progressPct: Math.min(100, Math.max(avgSkillLevel, Math.round((state.finance.monthlyIncomeUsd / 1000) * 100))),
      conditionText: 'Прокачка AI/Full-stack навыков до ≥ 55% или подтверждённый доход от $500/мес.',
      proofRule: 'Выполненный Главный шаг дня с артефактом/результатом и практика навыков.',
      multiplierText: `Мастерство: ${effective.confirmedTotal.mastery.toFixed(1)}/100 · ×${mindMult.toFixed(2)}`,
      statKeys: ['mastery', 'focus'],
      iconName: 'code',
      causeKeywords: ['код', 'шаг дня', 'доход', 'навык', 'продукт', 'ai'],
      position: { x: 545, y: 420 },
    },
    {
      id: 'career_books',
      branch: 'career',
      branchLabel: 'Карьера',
      title: 'Библиотека и Интеллект',
      shortLabel: 'Книги и Знания',
      tierRoman: 'II',
      status: booksRead >= 2 ? 'unlocked' : booksActive >= 1 ? 'active' : 'locked',
      progressText: `Прочт. ${booksRead} · В работе ${booksActive}`,
      progressPct: Math.min(100, Math.round(((booksRead * 2 + booksActive) / 6) * 100)),
      conditionText: 'Закрыть ≥ 2 профильные книги с конспектом-применением (дают постоянный бонус статам).',
      proofRule: 'Обновление прогресса и практического вывода в разделе «Профессия и Книги».',
      multiplierText: `Интеллект: ${effective.confirmedTotal.intelligence.toFixed(1)}/100`,
      statKeys: ['intelligence', 'mastery'],
      iconName: 'book',
      causeKeywords: ['книг', 'стат', 'интеллект', 'англ'],
      position: { x: 715, y: 420 },
    },

    // BRANCH 3: ФИНАНСЫ (CENTER HEART / BOSS HUB)
    {
      id: 'branch_finance',
      branch: 'finance',
      branchLabel: 'Финансы',
      title: 'Центр «Финансы» и Босс «Чистый ноль»',
      shortLabel: 'Финансы',
      tierRoman: 'II',
      status: remainingDebt === 0 ? 'unlocked' : debtPaid > 0 ? 'active' : 'active',
      progressText: remainingDebt === 0 ? 'Чистый ноль ✓' : `Долг ${remainingDebt} ₴`,
      progressPct: debtPaidPct,
      conditionText: 'Закрыть стартового Босса «Чистый ноль» (Вода 200 · Магазин 250 · Сосед 600 = 1050 ₴).',
      proofRule: 'Каждая выплата фиксируется с доказательством и бьёт по HP Босса в реальном времени.',
      multiplierText: `Влияние/Финансы: ×${influenceMult.toFixed(2)} · Остаток ${remainingDebt} ₴`,
      statKeys: ['discipline', 'mastery'],
      iconName: 'heart',
      isMajorHub: true,
      causeKeywords: ['долг', 'босс', 'чистый ноль', 'финанс', 'доход', 'фонд', 'касс'],
      position: { x: 370, y: 310 },
    },
    {
      id: 'finance_boss',
      branch: 'finance',
      branchLabel: 'Финансы',
      title: 'Победа над Боссом «Чистый ноль»',
      shortLabel: 'Босс 0 ₴',
      tierRoman: 'II',
      status: remainingDebt === 0 ? 'unlocked' : debtPaid > 0 ? 'active' : 'locked',
      progressText: `Снято ${debtPaid}/${totalDebtStart} ₴`,
      progressPct: debtPaidPct,
      conditionText: 'Обязательное условие Ворот Уровня 5: суммарный остаток долгов = 0 ₴.',
      proofRule: 'Погашение Вода (200), Магазин (250), Сосед (600) в разделе «Финансы».',
      multiplierText: remainingDebt === 0 ? 'Босс повержен! Ворота Ур.5 открыты' : `Осталось нанести ${remainingDebt} ₴ урона`,
      statKeys: ['discipline', 'resilience'],
      iconName: 'shield',
      causeKeywords: ['босс', 'долг', 'чистый ноль', 'вода', 'магазин', 'сосед'],
      position: { x: 370, y: 505 },
    },
    {
      id: 'finance_buffer',
      branch: 'finance',
      branchLabel: 'Финансы',
      title: 'Буфер Выживания и Фонды',
      shortLabel: 'Буфер и Фонды',
      tierRoman: 'III',
      status:
        fundsSaved >= fundsTarget && fundsSaved > 0
          ? 'unlocked'
          : fundsSaved > 0 || remainingDebt === 0
            ? 'active'
            : 'locked',
      progressText: `Фонды ${fundsSaved} ₴`,
      progressPct: Math.min(100, Math.round((fundsSaved / fundsTarget) * 100)),
      conditionText: 'Открывается после первых взносов в фонды или закрытия Босса «Чистый ноль».',
      proofRule: 'Пополнение резервных фондов и контроль кассы без эмоциональных трат.',
      multiplierText: `Наличные: ${state.finance.cashUah} ₴ · Фонды: ${fundsSaved} ₴`,
      statKeys: ['discipline', 'intelligence'],
      iconName: 'coins',
      causeKeywords: ['фонд', 'буфер', 'касс', 'финанс', 'доход'],
      position: { x: 255, y: 675 },
    },

    // BRANCH 4: ПРИНЦИПЫ ЖИФ (LOWER RIGHT CROWN + HABITS + YOUTUBE)
    {
      id: 'branch_zhif',
      branch: 'zhif',
      branchLabel: 'Принципы ЖИФ',
      title: 'Ветка «Принципы ЖИФ» · Характер и Влияние',
      shortLabel: 'Принципы ЖИФ',
      tierRoman: 'III',
      status: isRelapse ? 'debuffed' : zhifAvg >= 32 ? 'unlocked' : 'active',
      progressText: `${zhifAvg}/100 · Сеты ${activeComboWeight}`,
      progressPct: zhifAvg,
      conditionText: 'Честная система 21 дня, сеты 100%/50%/0%, отсутствие откатов и голос «Усатый ЖИФ».',
      proofRule: 'Ежедневная фиксация фактов, чистые дни без срыва и выпуски YouTube.',
      multiplierText: `Дух: ${cascade.effectiveSpirit}/100 · Срыв ×${cascade.relapseMult.toFixed(2)}`,
      statKeys: ['discipline', 'resilience', 'charisma'],
      iconName: 'crown',
      isMajorHub: true,
      causeKeywords: ['привыч', 'сет', 'срыв', 'квест возврата', 'youtube', 'усатый', 'дух', 'чист'],
      position: { x: 565, y: 635 },
    },
    {
      id: 'zhif_habits',
      branch: 'zhif',
      branchLabel: 'Принципы ЖИФ',
      title: 'Привычки 21д и Связки (100/50/0%)',
      shortLabel: 'Сеты 21д',
      tierRoman: 'II',
      status: isRelapse ? 'debuffed' : maxHabitStreak >= 7 ? 'unlocked' : maxHabitStreak >= 1 ? 'active' : 'locked',
      progressText: `Макс. ${maxHabitStreak}/21д · ${activeComboWeight}`,
      progressPct: Math.min(100, Math.round((maxHabitStreak / 21) * 100)),
      conditionText: 'Стрик 7/7 даёт x2 бонус недели; при срыве сеты блокируются (0%), при стабилизации — 50%.',
      proofRule: 'Регулярные отметки привычек и связок в разделе «Привычки 21д и Связки».',
      multiplierText: `Вес связок сейчас: ${activeComboWeight}`,
      statKeys: ['discipline', 'resilience'],
      iconName: 'flame',
      causeKeywords: ['привыч', 'стрик', 'связк', 'сет', '21'],
      position: { x: 425, y: 740 },
    },
    {
      id: 'zhif_youtube',
      branch: 'zhif',
      branchLabel: 'Принципы ЖИФ',
      title: 'Канал «Усатый ЖИФ» и Документальный Путь',
      shortLabel: 'Усатый ЖИФ',
      tierRoman: 'III',
      status:
        state.youtube.subscribers >= 100
          ? 'unlocked'
          : state.youtube.watchHours > 0 || state.youtube.subscribers > 0
            ? 'active'
            : 'locked',
      progressText: `YT ${state.youtube.subscribers}/${state.youtube.subscribersGoal}`,
      progressPct: Math.min(
        100,
        Math.round((state.youtube.subscribers / Math.max(1, state.youtube.subscribersGoal)) * 100)
      ),
      conditionText: `Цель: ${state.youtube.subscribersGoal} подписчиков и честные выпуски без инфобиз-шума.`,
      proofRule: 'Опубликованные ролики и подтверждённые шаги контента в разделе Хроники.',
      multiplierText: `Харизма: ${effective.confirmedTotal.charisma.toFixed(1)}/100 · Часы: ${state.youtube.watchHours}/${state.youtube.watchHoursGoal}`,
      statKeys: ['charisma', 'mastery'],
      iconName: 'video',
      causeKeywords: ['youtube', 'видео', 'ролик', 'усатый', 'харизм', 'выпуск'],
      position: { x: 705, y: 600 },
    },
  ];
}

interface InnerSkillTreeProps {
  state: PlayerState;
  onSelectStatKey?: (stat: StatKey) => void;
}

const InnerSkillTreeGraph: React.FC<InnerSkillTreeProps> = ({ state, onSelectStatKey }) => {
  const { fitView } = useReactFlow();
  const [selectedNodeId, setSelectedNodeId] = useState<string>('branch_finance');
  const [activeFilter, setActiveFilter] = useState<'all' | 'health' | 'career' | 'finance' | 'zhif'>('all');

  const specs = useMemo(() => buildSkillTreeSpecs(state), [state]);
  const levelInfo = useMemo(() => getLevelInfo(state.totalXp, state), [state]);
  const effective = useMemo(() => computeEffectiveStats(state), [state]);
  const cascade = useMemo(() => evaluateSystemCascade(state), [state]);
  const nextGate = useMemo(() => evaluateLevelGate(levelInfo.level + 1, state), [levelInfo.level, state]);
  const causeLog = useMemo(() => buildCauseLog(state, 30), [state]);
  const coinSrc = resolvePublicAsset('logo-zhif-coin.png');

  const nodes = useMemo<Node[]>(() => {
    const crestNode: Node<CrestNodeData> = {
      id: 'crest_core',
      type: 'crest',
      position: { x: 326, y: 12 },
      draggable: false,
      data: {
        level: levelInfo.level,
        gateBlocked: levelInfo.gateBlocked,
        avgRating: effective.confirmedAverageRating,
        coinSrc,
        selected: selectedNodeId === 'crest_core',
      },
    };

    const medallionNodes: Node<MedallionNodeData>[] = specs.map((spec) => ({
      id: spec.id,
      type: 'medallion',
      position: spec.position,
      draggable: false,
      data: {
        spec,
        selected: selectedNodeId === spec.id,
      },
    }));

    const rootsNode: Node<RootsNodeData> = {
      id: 'roots_base',
      type: 'roots',
      position: { x: 295, y: 865 },
      draggable: false,
      selectable: false,
      data: {
        cleanStreak: state.relapseControl.cleanDaysStreak,
        level: levelInfo.level,
      },
    };

    return [crestNode, ...medallionNodes, rootsNode];
  }, [specs, levelInfo, effective.confirmedAverageRating, coinSrc, selectedNodeId, state.relapseControl.cleanDaysStreak]);

  const edges = useMemo<Edge<EnergyEdgeData>[]>(() => {
    const statusById = new Map(specs.map((s) => [s.id, s.status]));
    const isLit = (id: string) => {
      const st = statusById.get(id);
      return st === 'unlocked' || st === 'active';
    };
    const isDeb = (id: string) => statusById.get(id) === 'debuffed';

    const pairs: Array<{ id: string; source: string; target: string; branch: SkillBranchId }> = [
      // Crest to top hubs
      { id: 'e-crest-health', source: 'crest_core', target: 'branch_health', branch: 'health' },
      { id: 'e-crest-finance', source: 'crest_core', target: 'branch_finance', branch: 'finance' },
      { id: 'e-crest-career', source: 'crest_core', target: 'branch_career', branch: 'career' },
      // Cross golden triangle (matching stitch-refs/jpeg.png)
      { id: 'e-health-finance', source: 'branch_health', target: 'branch_finance', branch: 'finance' },
      { id: 'e-career-finance', source: 'branch_career', target: 'branch_finance', branch: 'finance' },
      // Health sub-branches
      { id: 'e-health-sleep', source: 'branch_health', target: 'health_sleep', branch: 'health' },
      { id: 'e-health-pullups', source: 'branch_health', target: 'health_pullups', branch: 'health' },
      { id: 'e-sleep-food', source: 'health_sleep', target: 'health_nutrition', branch: 'health' },
      // Career sub-branches
      { id: 'e-career-code', source: 'branch_career', target: 'career_code', branch: 'career' },
      { id: 'e-career-books', source: 'branch_career', target: 'career_books', branch: 'career' },
      { id: 'e-books-yt', source: 'career_books', target: 'zhif_youtube', branch: 'zhif' },
      // Finance sub-branches
      { id: 'e-fin-boss', source: 'branch_finance', target: 'finance_boss', branch: 'finance' },
      { id: 'e-boss-buffer', source: 'finance_boss', target: 'finance_buffer', branch: 'finance' },
      { id: 'e-boss-zhif', source: 'finance_boss', target: 'branch_zhif', branch: 'zhif' },
      // ZHIF sub-branches
      { id: 'e-zhif-habits', source: 'branch_zhif', target: 'zhif_habits', branch: 'zhif' },
      { id: 'e-zhif-yt', source: 'branch_zhif', target: 'zhif_youtube', branch: 'zhif' },
      // Roots anchor connections
      { id: 'e-food-roots', source: 'health_nutrition', target: 'roots_base', branch: 'health' },
      { id: 'e-buffer-roots', source: 'finance_buffer', target: 'roots_base', branch: 'finance' },
      { id: 'e-habits-roots', source: 'zhif_habits', target: 'roots_base', branch: 'zhif' },
    ];

    return pairs.map((p) => {
      const targetIsRoots = p.target === 'roots_base';
      const active = targetIsRoots ? isLit(p.source) : isLit(p.target);
      const debuffed = targetIsRoots ? isDeb(p.source) : isDeb(p.target);
      return {
        id: p.id,
        source: p.source,
        target: p.target,
        type: 'energy',
        data: { active, debuffed, branch: p.branch },
      };
    });
  }, [specs]);

  const handleFocusBranch = useCallback(
    (branch: 'all' | 'health' | 'career' | 'finance' | 'zhif') => {
      soundEngine.playClick();
      setActiveFilter(branch);
      if (branch === 'all') {
        void fitView({ padding: 0.14, duration: 380 });
        return;
      }
      const targetNodes = nodes
        .filter((n) => {
          if (n.id === 'crest_core') return false;
          const sp = specs.find((s) => s.id === n.id);
          return sp?.branch === branch;
        })
        .map((n) => ({ id: n.id }));

      if (targetNodes.length > 0) {
        setSelectedNodeId(targetNodes[0].id);
        void fitView({ nodes: targetNodes, padding: 0.3, duration: 380 });
      }
    },
    [fitView, nodes, specs]
  );

  // Fit cleanly on first mount
  useEffect(() => {
    const t = window.setTimeout(() => {
      void fitView({ padding: 0.12, duration: 260 });
    }, 60);
    return () => window.clearTimeout(t);
  }, [fitView]);

  const selectedSpec = useMemo(
    () => specs.find((s) => s.id === selectedNodeId) ?? null,
    [specs, selectedNodeId]
  );

  const matchingCauseEntries = useMemo<CauseLogEntry[]>(() => {
    if (!selectedSpec) return causeLog.slice(0, 3);
    const kws = selectedSpec.causeKeywords;
    const matched = causeLog.filter((item) => {
      const hay = `${item.whatHappened} ${item.whyFormula} ${item.effectsSummary}`.toLowerCase();
      return kws.some((k) => hay.includes(k));
    });
    return (matched.length > 0 ? matched : causeLog).slice(0, 3);
  }, [selectedSpec, causeLog]);

  const unlockedCount = specs.filter((s) => s.status === 'unlocked').length;
  const activeCount = specs.filter((s) => s.status === 'active').length;
  const lockedCount = specs.filter((s) => s.status === 'locked').length;

  return (
    <div className="space-y-4">
      {/* Branch Focus Bar & Live Unlock Counters */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {(
            [
              { id: 'all', label: 'Всё дерево' },
              { id: 'health', label: 'Здоровье' },
              { id: 'career', label: 'Карьера' },
              { id: 'finance', label: 'Финансы' },
              { id: 'zhif', label: 'Принципы ЖИФ' },
            ] as const
          ).map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => handleFocusBranch(b.id)}
              className={`shrink-0 min-h-[36px] px-3 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                activeFilter === b.id
                  ? 'bg-[#C88A3B] border-[#E6B566] text-[#081711] font-bold'
                  : 'bg-[#0B2017] border-[#5C4018] text-[#CFE2D7] hover:border-[#C88A3B]'
              }`}
            >
              {b.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-[11.5px] font-semibold tabular-nums">
          <span className="px-2 py-0.5 rounded bg-[#143528] border border-[#34D399]/50 text-[#34D399]">
            Открыто: {unlockedCount}
          </span>
          <span className="px-2 py-0.5 rounded bg-[#143528] border border-[#C88A3B]/60 text-[#E6B566]">
            В работе: {activeCount}
          </span>
          <span className="px-2 py-0.5 rounded bg-[#0B2017] border border-[#5C4018] text-[#CFE2D7]/70">
            Замки: {lockedCount}
          </span>
        </div>
      </div>

      {/* ORNATE ART-DECO INTERACTIVE 2D SKILL TREE CANVAS (@xyflow/react) */}
      <div className="relative w-full h-[520px] sm:h-[600px] rounded-2xl overflow-hidden border-2 border-[#C88A3B] bg-[#081711] shadow-[0_14px_38px_rgba(8,23,17,0.88)] stitch-skill-flow">
        {/* Emerald-Bronze Atmospheric Arch & Golden Sparkles Background */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse at 50% 24%, rgba(20, 53, 40, 0.85) 0%, rgba(14, 41, 30, 0.55) 45%, rgba(8, 23, 17, 0.98) 100%)',
          }}
        />
        <svg
          aria-hidden="true"
          viewBox="0 0 800 600"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 w-full h-full opacity-45"
        >
          <path
            d="M 16 584 L 16 140 Q 400 -40 784 140 L 784 584 Z"
            fill="none"
            stroke="#C88A3B"
            strokeWidth="2.5"
          />
          <path
            d="M 28 574 L 28 152 Q 400 -20 772 152 L 772 574 Z"
            fill="none"
            stroke="#E6B566"
            strokeOpacity="0.4"
            strokeWidth="1"
          />
        </svg>

        {/* Top-left subtle pan/touch hint */}
        <div className="pointer-events-none absolute top-2.5 left-3 z-10 px-2.5 py-1 rounded-full bg-[#081711]/85 border border-[#5C4018] text-[10.5px] font-semibold text-[#CFE2D7]/85">
          Перетаскивай пальцем · Нажми на медальон
        </div>

        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          onNodeClick={(_, node) => {
            if (node.id === 'roots_base') return;
            soundEngine.playClick();
            setSelectedNodeId(node.id);
            const matchedSpec = specs.find((s) => s.id === node.id);
            if (matchedSpec && matchedSpec.statKeys[0] && onSelectStatKey) {
              onSelectStatKey(matchedSpec.statKeys[0]);
            }
          }}
          fitView
          fitViewOptions={{ padding: 0.14 }}
          minZoom={0.42}
          maxZoom={1.55}
          panOnDrag
          zoomOnPinch
          zoomOnScroll={false}
          preventScrolling={false}
          nodesDraggable={false}
          nodesConnectable={false}
          proOptions={{ hideAttribution: true }}
        >
          <Controls showInteractive={false} position="bottom-right" />
        </ReactFlow>
      </div>

      {/* INTERACTIVE POPUP / INSPECTION CARD FOR SELECTED MEDALLION + CAUSELOG PROOF */}
      <AnimatePresence mode="wait">
        <motion.div
          key={selectedNodeId}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
          className="deco-panel rounded-xl p-4 sm:p-5 space-y-3.5"
        >
          {selectedSpec ? (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-[#143528] border border-[#C88A3B]/65 text-[11px] font-bold text-[#E6B566]">
                      Ветка «{selectedSpec.branchLabel}» · Ранг {selectedSpec.tierRoman}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
                        selectedSpec.status === 'unlocked'
                          ? 'bg-[#34D399]/15 border-[#34D399]/60 text-[#34D399]'
                          : selectedSpec.status === 'debuffed'
                            ? 'bg-[#EF4444]/15 border-[#EF4444]/60 text-[#FBBF24]'
                            : selectedSpec.status === 'active'
                              ? 'bg-[#C88A3B]/20 border-[#E6B566]/60 text-[#E6B566]'
                              : 'bg-[#0B2017] border-[#5C4018] text-[#CFE2D7]/75'
                      }`}
                    >
                      {selectedSpec.status === 'unlocked'
                        ? 'Открыт и работает'
                        : selectedSpec.status === 'debuffed'
                          ? 'Ослаблен дебаффом'
                          : selectedSpec.status === 'active'
                            ? 'Активная прокачка'
                            : 'Закрыт (туман / замок)'}
                    </span>
                  </div>
                  <h3 className="font-display text-xl sm:text-2xl font-bold text-[#E6B566] leading-tight">
                    {selectedSpec.title}
                  </h3>
                </div>

                <div className="text-right shrink-0">
                  <div className="text-sm sm:text-base font-bold text-[#F4EFE6] tabular-nums">
                    {selectedSpec.progressText}
                  </div>
                  <div className="text-[11px] text-[#CFE2D7]/75 tabular-nums">
                    Прогресс {selectedSpec.progressPct}%
                  </div>
                </div>
              </div>

              {/* Progress Bar */}
              <div className="h-2.5 rounded-full bg-[#0B2017] border border-[#5C4018] overflow-hidden">
                <motion.div
                  className="h-full bar-glow-terracotta rounded-full"
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.max(4, selectedSpec.progressPct)}%` }}
                  transition={{ duration: 0.38, ease: [0.2, 0, 0, 1] }}
                />
              </div>

              {/* Conditions, Proof & Live Cascade */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs sm:text-[13px]">
                <div className="rounded-lg bg-[#0B2017]/85 border border-[#5C4018] p-3 space-y-1">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-[#E6B566]">
                    Условия открытия
                  </div>
                  <p className="text-[#F4EFE6]/90 leading-relaxed">{selectedSpec.conditionText}</p>
                </div>
                <div className="rounded-lg bg-[#0B2017]/85 border border-[#5C4018] p-3 space-y-1">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-[#34D399]">
                    Доказательство и Множитель
                  </div>
                  <p className="text-[#F4EFE6]/90 leading-relaxed">{selectedSpec.proofRule}</p>
                  <p className="text-[#E6B566] font-semibold tabular-nums pt-0.5">
                    {selectedSpec.multiplierText}
                  </p>
                </div>
              </div>

              {/* Linked Attributes */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-[#CFE2D7]/80">Связанные статы:</span>
                {selectedSpec.statKeys.map((sk) => (
                  <button
                    key={sk}
                    type="button"
                    onClick={() => {
                      soundEngine.playClick();
                      onSelectStatKey?.(sk);
                    }}
                    className="px-2.5 py-1 rounded-md bg-[#143528] border border-[#C88A3B]/60 hover:border-[#E6B566] text-xs font-semibold text-[#F4EFE6] tabular-nums transition-colors"
                  >
                    {STAT_META[sk].label}:{' '}
                    <span className="text-[#E6B566]">{effective.confirmedTotal[sk].toFixed(1)}</span>
                  </button>
                ))}
              </div>

              {/* Real Linked CauseLog Entries */}
              <div className="rounded-lg bg-[#0B2017]/80 border border-[#C88A3B]/35 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#E6B566] flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" />
                    Связь с CauseLog (почему так работает)
                  </span>
                  <span className="text-[11px] text-[#CFE2D7]/70 tabular-nums">
                    Показано {matchingCauseEntries.length} из {causeLog.length}
                  </span>
                </div>
                {matchingCauseEntries.length > 0 ? (
                  <div className="space-y-1.5">
                    {matchingCauseEntries.map((entry) => (
                      <div
                        key={entry.id}
                        className="rounded-md bg-[#0E291E]/85 border border-[#5C4018]/75 px-2.5 py-2 text-xs space-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#F4EFE6] truncate">
                            {entry.whatHappened}
                          </span>
                          <span className="text-[10.5px] text-[#CFE2D7]/65 shrink-0 tabular-nums">
                            {entry.timestamp}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#CFE2D7]/85">{entry.whyFormula}</div>
                        <div className="text-[11px] font-semibold text-[#34D399] tabular-nums">
                          {entry.effectsSummary}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[#CFE2D7]/75">
                    Пока нет записей по этой ветке — выполни первый подтверждённый шаг, и он появится в CauseLog.
                  </p>
                )}
              </div>
            </>
          ) : (
            /* Crest Core Medallion Inspection: Level Gate & Overall Contour */
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[#34D399]">
                    Герб персонажа · Ян Драгинский
                  </div>
                  <h3 className="font-display text-2xl font-bold text-[#E6B566]">
                    Путь Трансформации · Уровень {levelInfo.level}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedNodeId('branch_finance')}
                  className="p-1.5 rounded-lg bg-[#0B2017] border border-[#5C4018] text-[#CFE2D7] hover:border-[#C88A3B]"
                  aria-label="Перейти к ветке Финансы"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs sm:text-sm text-[#F4EFE6]/90">
                Контур: <strong className="text-[#E6B566]">{cascade.contourLabel}</strong> ·
                Подтверждённый рейтинг:{' '}
                <strong className="text-[#34D399] tabular-nums">
                  {effective.confirmedAverageRating}/100
                </strong>{' '}
                · Всего XP: <strong className="tabular-nums">{state.totalXp}</strong>.
              </p>
              <div className="rounded-lg bg-[#0B2017]/85 border border-[#5C4018] p-3 space-y-1.5">
                <div className="text-xs font-bold text-[#E6B566] flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5" />
                  Ворота Уровня {levelInfo.level + 1} ({nextGate.passed ? 'Пройдены' : 'Требования'})
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                  {nextGate.requirements.map((req) => (
                    <div
                      key={req.id}
                      className={`px-2.5 py-1.5 rounded border flex items-center justify-between gap-2 ${
                        req.passed
                          ? 'bg-[#143528]/80 border-[#34D399]/50 text-[#34D399]'
                          : 'bg-[#0E291E]/75 border-[#5C4018] text-[#CFE2D7]'
                      }`}
                    >
                      <span className="truncate">{req.label}</span>
                      <span className="font-bold shrink-0">{req.passed ? '✓' : '—'}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
};

export interface SkillTreeGraphProps {
  state: PlayerState;
  onSelectStatKey?: (stat: StatKey) => void;
}

export const SkillTreeGraph: React.FC<SkillTreeGraphProps> = (props) => {
  return (
    <ReactFlowProvider>
      <InnerSkillTreeGraph {...props} />
    </ReactFlowProvider>
  );
};
