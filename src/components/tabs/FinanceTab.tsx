import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Coins,
  Compass,
  Cpu,
  PiggyBank,
  RotateCcw,
  Send,
  ShieldAlert,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import type {
  FinanceWeeklyFunnelEntry,
  FinanceWeeklyFunnelState,
  PlayerState,
} from '../../types/rpg';
import {
  evaluateSystemCascade,
  getLevelInfo,
  MIN_PROOF_LENGTH,
  validateProofText,
} from '../../utils/engine';
import { buildFinanceStrategist } from '../../utils/advisors';
import { getLocalDateKey } from '../../utils/pillarsCalendar';
import {
  findVerifiedProofForTarget,
  PILLAR_PROOF_CONTRACTS,
} from '../../utils/proofContract';
import { soundEngine } from '../../utils/sound';

const WEEKLY_TOUCHES_GOAL = 15;
const WEEKLY_DEMOS_GOAL = 2;

type WeeklyFunnelEntry = FinanceWeeklyFunnelEntry;
type WeeklyFunnelState = FinanceWeeklyFunnelState;

function getMondayDateKey(date: Date = new Date()): string {
  const day = date.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate() + diffToMonday);
  const y = monday.getFullYear();
  const m = String(monday.getMonth() + 1).padStart(2, '0');
  const d = String(monday.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function createEmptyWeeklyFunnel(weekStart: string = getMondayDateKey()): WeeklyFunnelState {
  return {
    weekStart,
    touches: 0,
    demos: 0,
    entries: [],
  };
}

function resolveStateWeeklyFunnel(stateFunnel?: FinanceWeeklyFunnelState): WeeklyFunnelState {
  const currentMonday = getMondayDateKey();
  if (!stateFunnel || stateFunnel.weekStart !== currentMonday) {
    return createEmptyWeeklyFunnel(currentMonday);
  }
  return {
    weekStart: currentMonday,
    touches: typeof stateFunnel.touches === 'number' && stateFunnel.touches >= 0 ? stateFunnel.touches : 0,
    demos: typeof stateFunnel.demos === 'number' && stateFunnel.demos >= 0 ? stateFunnel.demos : 0,
    entries: Array.isArray(stateFunnel.entries) ? stateFunnel.entries.slice(0, 12) : [],
  };
}

interface FinanceTabProps {
  state: PlayerState;
  onAdjustCash: (deltaUah: number, note: string, proofText: string) => void;
  onPayDebt: (
    debtId: string,
    amountUah: number,
    proofText: string,
    coords: { x: number; y: number }
  ) => void;
  onAddIncomeUsd: (
    amountUsd: number,
    proofText: string,
    coords: { x: number; y: number }
  ) => void;
  onDepositFund: (
    fundId: string,
    amountUah: number,
    proofText: string,
    coords: { x: number; y: number }
  ) => void;
  onCompleteFinanceQuest: (
    questId: string,
    proofText: string,
    coords: { x: number; y: number }
  ) => void;
  onLogOutreachTouch?: (payload: {
    targetText: string;
    weekCount: number;
    weekGoal: number;
    coords: { x: number; y: number };
  }) => void;
  onLogAiMiniDemo?: (payload: {
    demoText: string;
    weekCount: number;
    weekGoal: number;
    coords: { x: number; y: number };
  }) => void;
  onSyncWeeklyFunnel?: (funnel: FinanceWeeklyFunnelState) => void;
}

export const FinanceTab: React.FC<FinanceTabProps> = ({
  state,
  onAdjustCash,
  onPayDebt,
  onAddIncomeUsd,
  onDepositFund,
  onCompleteFinanceQuest,
  onLogOutreachTouch,
  onLogAiMiniDemo,
  onSyncWeeklyFunnel,
}) => {
  // Strictly empty defaults — no pre-filled numbers ready for fake clicking
  const [cashInput, setCashInput] = useState('');
  const [cashProof, setCashProof] = useState('');

  const [incomeUsdInput, setIncomeUsdInput] = useState('');
  const [incomeProof, setIncomeProof] = useState('');

  const [debtAmounts, setDebtAmounts] = useState<Record<string, string>>({});
  const [debtProofs, setDebtProofs] = useState<Record<string, string>>({});

  const [fundAmounts, setFundAmounts] = useState<Record<string, string>>({});
  const [fundProofs, setFundProofs] = useState<Record<string, string>>({});

  const [questProofs, setQuestProofs] = useState<Record<string, string>>({});

  // Weekly No-Call Money Funnel state (auto-resets every Monday, stored in PlayerState → IndexedDB + Drive)
  const [funnel, setFunnel] = useState<WeeklyFunnelState>(() =>
    resolveStateWeeklyFunnel(state.financeWeeklyFunnel)
  );
  const [touchTargetInput, setTouchTargetInput] = useState('');
  const [demoBuiltInput, setDemoBuiltInput] = useState('');

  useEffect(() => {
    setFunnel(resolveStateWeeklyFunnel(state.financeWeeklyFunnel));
  }, [state.financeWeeklyFunnel]);

  useEffect(() => {
    const checkMondayReset = () => {
      const currentMonday = getMondayDateKey();
      setFunnel((prev) => {
        if (prev.weekStart !== currentMonday) {
          const fresh = createEmptyWeeklyFunnel(currentMonday);
          onSyncWeeklyFunnel?.(fresh);
          return fresh;
        }
        return prev;
      });
    };
    window.addEventListener('focus', checkMondayReset);
    return () => window.removeEventListener('focus', checkMondayReset);
  }, [onSyncWeeklyFunnel]);

  const touchesPct = Math.min(100, Math.round((funnel.touches / WEEKLY_TOUCHES_GOAL) * 100));
  const demosPct = Math.min(100, Math.round((funnel.demos / WEEKLY_DEMOS_GOAL) * 100));
  const canAddTouch = touchTargetInput.trim().length >= 2;
  const canAddDemo = demoBuiltInput.trim().length >= 2;

  const handleAddTouch = (e: React.MouseEvent<HTMLButtonElement>) => {
    const clean = touchTargetInput.trim();
    if (clean.length < 2) return;
    const currentMonday = getMondayDateKey();
    const base = funnel.weekStart === currentMonday ? funnel : createEmptyWeeklyFunnel(currentMonday);
    const nextTouches = base.touches + 1;
    const nextState: WeeklyFunnelState = {
      ...base,
      touches: nextTouches,
      entries: [
        {
          id: `ft_${Date.now()}`,
          kind: 'touch',
          text: clean,
          time: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }),
        },
        ...base.entries.slice(0, 11),
      ],
    };
    setFunnel(nextState);
    onSyncWeeklyFunnel?.(nextState);
    setTouchTargetInput('');

    const rect = e.currentTarget.getBoundingClientRect();
    onLogOutreachTouch?.({
      targetText: clean,
      weekCount: nextTouches,
      weekGoal: WEEKLY_TOUCHES_GOAL,
      coords: { x: rect.left + rect.width / 2, y: rect.top },
    });
  };

  const handleAddDemo = (e: React.MouseEvent<HTMLButtonElement>) => {
    const clean = demoBuiltInput.trim();
    if (clean.length < 2) return;
    const currentMonday = getMondayDateKey();
    const base = funnel.weekStart === currentMonday ? funnel : createEmptyWeeklyFunnel(currentMonday);
    const nextDemos = base.demos + 1;
    const nextState: WeeklyFunnelState = {
      ...base,
      demos: nextDemos,
      entries: [
        {
          id: `fdm_${Date.now()}`,
          kind: 'demo',
          text: clean,
          time: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }),
        },
        ...base.entries.slice(0, 11),
      ],
    };
    setFunnel(nextState);
    onSyncWeeklyFunnel?.(nextState);
    setDemoBuiltInput('');

    const rect = e.currentTarget.getBoundingClientRect();
    onLogAiMiniDemo?.({
      demoText: clean,
      weekCount: nextDemos,
      weekGoal: WEEKLY_DEMOS_GOAL,
      coords: { x: rect.left + rect.width / 2, y: rect.top },
    });
  };

  const handleManualResetFunnel = () => {
    soundEngine.playClick();
    const fresh = createEmptyWeeklyFunnel(getMondayDateKey());
    setFunnel(fresh);
    onSyncWeeklyFunnel?.(fresh);
  };

  const strategist = buildFinanceStrategist(state);
  const systemCascade = evaluateSystemCascade(state);
  const salesCascade = systemCascade.getCategoryEffect('sales_finance', 1.0);
  const levelInfo = getLevelInfo(state.totalXp, state);
  const financeGateReqs = (levelInfo.nextLevelGate?.requirements ?? []).filter(
    (r) =>
      r.id.includes('debt') ||
      r.id.includes('boss') ||
      r.id.includes('income')
  );

  const totalDebtInitial = state.finance.debts.reduce((s, d) => s + d.total, 0);
  const totalDebtRemaining = state.finance.debts.reduce((s, d) => s + d.remaining, 0);
  const totalDebtPaid = Math.max(0, totalDebtInitial - totalDebtRemaining);
  const bossHpPct =
    totalDebtInitial > 0 ? Math.round((totalDebtRemaining / totalDebtInitial) * 100) : 0;
  const bossDefeated = totalDebtRemaining === 0;

  const incomePct = Math.min(
    100,
    Math.round((state.finance.monthlyIncomeUsd / state.finance.monthlyIncomeGoalUsd) * 100)
  );

  const parsedCash = cashInput.trim() === '' ? 0 : Math.max(0, Math.round(Number(cashInput) || 0));
  const cashProofCheck = validateProofText(cashProof);
  const canSubmitCash = parsedCash > 0 && cashProofCheck.valid;

  const parsedIncome =
    incomeUsdInput.trim() === '' ? 0 : Math.max(0, Math.round(Number(incomeUsdInput) || 0));
  const incomeProofCheck = validateProofText(incomeProof);
  const canSubmitIncome = parsedIncome > 0 && incomeProofCheck.valid;

  return (
    <div className="space-y-5">
      {/* Embedded «Финансовый стратег» Advisor */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-2.5">
        <div className="text-sm font-bold text-[#E6B566] flex items-center gap-2">
          <Compass className="w-4 h-4 text-[#C88A3B] shrink-0" />
          <span>Финансовый стратег · План выхода из долгов к $1 000/мес</span>
        </div>
        <div className="rounded-lg bg-[#0B2017]/85 border border-[#C88A3B]/35 px-3 py-2 text-xs sm:text-sm text-[#F4EFE6] font-medium leading-relaxed">
          {strategist.priorityAction}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs text-[#CFE2D7] leading-relaxed">
          <div className="rounded-lg bg-[#0B2017]/75 border border-[#5C4018] p-2.5">
            <div className="text-[11px] font-semibold text-rose-300 mb-0.5">Босс «Чистый ноль»</div>
            {strategist.debtStrategy}
          </div>
          <div className="rounded-lg bg-[#0B2017]/75 border border-[#5C4018] p-2.5">
            <div className="text-[11px] font-semibold text-[#E6B566] mb-0.5">Наличные и фонды</div>
            {strategist.cashAndFundsNote}
          </div>
          <div className="rounded-lg bg-[#0B2017]/75 border border-[#5C4018] p-2.5">
            <div className="text-[11px] font-semibold text-emerald-300 mb-0.5">Путь к $1 000/мес</div>
            {strategist.incomePathNote}
          </div>
        </div>
      </div>

      {/* No-Call First Money Funnel (Weekly Tracker) */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3.5 border-[#C88A3B]/40">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
              <Send className="w-4 h-4 text-[#C88A3B] shrink-0" />
              <span>Воронка первых денег без звонков (Неделя)</span>
            </h3>
            <p className="text-xs text-[#CFE2D7]/75">
              Автосброс каждый понедельник (неделя с {funnel.weekStart}) · База +20/+45 XP масштабируется движком: каскад ×{salesCascade.multiplier.toFixed(2)} · срыв ×{systemCascade.relapseMult.toFixed(2)} ({salesCascade.reason})
            </p>
          </div>
          <button
            type="button"
            onClick={handleManualResetFunnel}
            className="btn-3d-navy min-h-[34px] px-2.5 rounded-lg text-[11px] text-[#CFE2D7] hover:text-[#E6B566] flex items-center gap-1.5 whitespace-nowrap shrink-0"
            title="Сбросить счётчики текущей недели вручную"
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#C88A3B]" />
            <span>Сброс недели</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* Counter 1: Text Outreach / Touches */}
          <div className="rounded-lg bg-[#0B2017]/85 border border-[#C88A3B]/30 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#F4EFE6] flex items-center gap-1.5">
                <Send className="w-3.5 h-3.5 text-[#C88A3B] shrink-0" />
                <span>Текстовые отклики / касания</span>
              </span>
              <span
                className={`font-mono text-sm font-bold tabular-nums ${
                  funnel.touches >= WEEKLY_TOUCHES_GOAL ? 'text-emerald-300' : 'text-[#E6B566]'
                }`}
              >
                {funnel.touches} / {WEEKLY_TOUCHES_GOAL}
              </span>
            </div>

            <div className="h-2 rounded-sm bg-[#0B2017] border border-[#5C4018] overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  funnel.touches >= WEEKLY_TOUCHES_GOAL
                    ? 'bg-emerald-400'
                    : 'bg-gradient-to-r from-[#5C4018] via-[#C88A3B] to-[#E6B566]'
                }`}
                style={{ width: `${touchesPct}%` }}
              />
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={touchTargetInput}
                onChange={(e) => setTouchTargetInput(e.target.value)}
                placeholder="Кому / куда написал (Telegram, Upwork, чат...)"
                aria-label="Кому или куда написал"
                className="flex-1 min-w-0 min-h-[38px] rounded-md bg-[#143528] border border-[#5C4018] px-2.5 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
              />
              <button
                type="button"
                disabled={!canAddTouch}
                onClick={handleAddTouch}
                className="btn-3d-gold min-h-[38px] px-3 rounded-md text-xs whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
              >
                +1 касание (+20 XP)
              </button>
            </div>
          </div>

          {/* Counter 2: AI Mini-Demos / Prototypes */}
          <div className="rounded-lg bg-[#0B2017]/85 border border-[#C88A3B]/45 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#F4EFE6] flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-[#E6B566] shrink-0" />
                <span>Мини-демо / прототипы на AI</span>
              </span>
              <span
                className={`font-mono text-sm font-bold tabular-nums ${
                  funnel.demos >= WEEKLY_DEMOS_GOAL ? 'text-emerald-300' : 'text-[#E6B566]'
                }`}
              >
                {funnel.demos} / {WEEKLY_DEMOS_GOAL}
              </span>
            </div>

            <div className="h-2 rounded-sm bg-[#0B2017] border border-[#5C4018] overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  funnel.demos >= WEEKLY_DEMOS_GOAL
                    ? 'bg-emerald-400'
                    : 'bg-gradient-to-r from-[#B85A1E] via-[#C88A3B] to-[#E6B566]'
                }`}
                style={{ width: `${demosPct}%` }}
              />
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={demoBuiltInput}
                onChange={(e) => setDemoBuiltInput(e.target.value)}
                placeholder="Что собрал (мини-сайт, бот, калькулятор...)"
                aria-label="Что собрал в мини-демо"
                className="flex-1 min-w-0 min-h-[38px] rounded-md bg-[#143528] border border-[#5C4018] px-2.5 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#E6B566]"
              />
              <button
                type="button"
                disabled={!canAddDemo}
                onClick={handleAddDemo}
                className="btn-3d-emerald min-h-[38px] px-3 rounded-md text-xs whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
              >
                +1 демо (+45 XP)
              </button>
            </div>
          </div>
        </div>

        {funnel.entries.length > 0 && (
          <div className="space-y-1 pt-1 border-t border-[#5C4018]">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#CFE2D7]/75">
              Последние шаги воронки на этой неделе
            </div>
            <div className="flex flex-wrap gap-1.5">
              {funnel.entries.slice(0, 4).map((entry) => (
                <span
                  key={entry.id}
                  className={`rounded-md border px-2 py-1 text-[11px] leading-snug ${
                    entry.kind === 'demo'
                      ? 'bg-[#143528] border-[#C88A3B]/50 text-[#E6B566]'
                      : 'bg-[#0B2017]/85 border-[#C88A3B]/30 text-[#F4EFE6]/90'
                  }`}
                >
                  <span className="font-mono text-[10px] text-[#CFE2D7]/75 mr-1">{entry.time}</span>
                  <strong className={entry.kind === 'demo' ? 'text-[#E6B566]' : 'text-[#E6B566]'}>
                    {entry.kind === 'demo' ? 'Демо:' : 'Касание:'}
                  </strong>{' '}
                  {entry.text}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Real Economy Overview */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#E6B566]">
            Финансы (Реальная экономика)
          </h2>
          <p className="text-xs text-[#CFE2D7]/75">
            Раздельный учёт с подтверждением каждой операции: сумма &gt; 0 и фактический комментарий (мин. {MIN_PROOF_LENGTH} симв.)
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {/* Cash on Hand */}
          <div className="rounded-lg bg-[#0B2017]/85 border border-[#C88A3B]/30 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-[#CFE2D7]/75 flex items-center gap-1.5">
                <Wallet className="w-4 h-4 text-[#C88A3B]" />
                На руках сейчас
              </span>
              <span className="font-mono text-xl font-bold text-white tabular-nums">
                {state.finance.cashUah.toLocaleString('ru-RU')} грн
              </span>
            </div>

            <input
              type="text"
              value={cashProof}
              onChange={(e) => setCashProof(e.target.value)}
              placeholder={`Откуда приход / на что расход (мин. ${MIN_PROOF_LENGTH} симв.)`}
              className="w-full min-h-[40px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
              aria-label="Комментарий операции с наличными"
            />

            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                inputMode="numeric"
                value={cashInput}
                onChange={(e) => setCashInput(e.target.value)}
                placeholder="Грн"
                className="w-24 min-h-[40px] rounded-lg bg-[#143528] border border-[#5C4018] px-2.5 text-sm font-mono text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                aria-label="Сумма в гривнах"
              />
              <button
                type="button"
                disabled={!canSubmitCash}
                onClick={() => {
                  if (!canSubmitCash) return;
                  onAdjustCash(parsedCash, `Приход +${parsedCash} грн`, cashProofCheck.trimmed);
                  setCashInput('');
                  setCashProof('');
                }}
                className="btn-3d-emerald flex-1 min-h-[40px] rounded-lg text-xs whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
              >
                + Приход
              </button>
              <button
                type="button"
                disabled={!canSubmitCash}
                onClick={() => {
                  if (!canSubmitCash) return;
                  onAdjustCash(-parsedCash, `Расход -${parsedCash} грн`, cashProofCheck.trimmed);
                  setCashInput('');
                  setCashProof('');
                }}
                className="btn-3d-navy flex-1 min-h-[40px] rounded-lg text-xs text-rose-300 whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
              >
                − Расход
              </button>
            </div>

            {!canSubmitCash && (
              <div className="text-[11px] text-amber-300/90 flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Нужно:{' '}
                  {[
                    parsedCash <= 0 ? 'сумма > 0 грн' : null,
                    !cashProofCheck.valid ? `факт (ещё ${cashProofCheck.remaining} симв.)` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
            )}
          </div>

          {/* Monthly Income Goal $1000/mo */}
          <div className="rounded-lg bg-[#0B2017]/85 border border-emerald-500/30 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-[#CFE2D7]/75 flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-emerald-400" />
                Доход за месяц
              </span>
              <span className="font-mono text-lg font-bold text-emerald-300 tabular-nums">
                ${state.finance.monthlyIncomeUsd} / ${state.finance.monthlyIncomeGoalUsd}
              </span>
            </div>
            <div className="h-2.5 rounded-sm bg-[#0B2017] border border-[#5C4018] overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-emerald-600 to-emerald-300 transition-all"
                style={{ width: `${incomePct}%` }}
              />
            </div>

            <input
              type="text"
              value={incomeProof}
              onChange={(e) => setIncomeProof(e.target.value)}
              placeholder={`Клиент / проект / источник оплаты (мин. ${MIN_PROOF_LENGTH} симв.)`}
              className="w-full min-h-[40px] rounded-lg bg-[#143528] border border-[#5C4018] px-3 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
              aria-label="Подтверждение дохода"
            />

            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                inputMode="numeric"
                value={incomeUsdInput}
                onChange={(e) => setIncomeUsdInput(e.target.value)}
                placeholder="USD"
                className="w-24 min-h-[40px] rounded-lg bg-[#143528] border border-[#5C4018] px-2.5 text-sm font-mono text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                aria-label="Доход в долларах"
              />
              <button
                type="button"
                disabled={!canSubmitIncome}
                onClick={(e) => {
                  if (!canSubmitIncome) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  onAddIncomeUsd(parsedIncome, incomeProofCheck.trimmed, {
                    x: r.left + r.width / 2,
                    y: r.top,
                  });
                  setIncomeUsdInput('');
                  setIncomeProof('');
                }}
                className="btn-3d-gold flex-1 min-h-[40px] rounded-lg text-xs whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
              >
                + Зачесть доход ($)
              </button>
            </div>

            {!canSubmitIncome && (
              <div className="text-[11px] text-amber-300/90 flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Нужно:{' '}
                  {[
                    parsedIncome <= 0 ? 'сумма > 0 $' : null,
                    !incomeProofCheck.valid ? `источник (ещё ${incomeProofCheck.remaining} симв.)` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Boss Quest: «Чистый ноль» (1 050 грн) */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs text-rose-300 font-semibold flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4" />
              <span>
                {bossDefeated ? 'БОСС ПОВЕРЖЕН · ЧИСТЫЙ НОЛЬ ДОСТИГНУТ' : 'АКТИВНЫЙ БОСС-КВЕСТ'}
              </span>
            </div>
            <h3 className="font-display text-2xl font-bold text-[#E6B566]">
              Босс «Чистый ноль» — {totalDebtInitial.toLocaleString('ru-RU')} грн
            </h3>
            <p className="text-[11px] text-[#CFE2D7]/75 mt-0.5 font-mono tabular-nums">
              Погашено: {totalDebtPaid.toLocaleString('ru-RU')} грн · Ворота уровней: Ур.3 (≥200 грн) · Ур.4 (≤450 грн) · Ур.5+ (0 грн)
            </p>
          </div>
          <div className="font-mono text-right tabular-nums">
            <div className="text-lg font-bold text-rose-300">
              HP: {totalDebtRemaining} / {totalDebtInitial} грн
            </div>
            <div className="text-[11px] text-[#CFE2D7]/75">Осталось закрыть</div>
          </div>
        </div>

        {/* Segmented Boss HP Gauge by Creditors (Stitch html 8.html) */}
        <div className="space-y-1.5">
          <div className="h-3.5 w-full rounded-full bg-[#0B2017] border border-[#5C4018] overflow-hidden flex gap-0.5 p-0.5">
            {bossDefeated ? (
              <div className="h-full w-full bg-[#34D399] rounded-full transition-all duration-300" />
            ) : (
              state.finance.debts.map((d, idx) => {
                const segPct =
                  totalDebtInitial > 0 ? Math.max(0, (d.remaining / totalDebtInitial) * 100) : 0;
                const segColor =
                  idx === 0 ? 'bg-[#B85A1E]' : idx === 1 ? 'bg-[#C88A3B]' : 'bg-[#FBBF24]';
                if (segPct <= 0) return null;
                return (
                  <div
                    key={d.id}
                    className={`h-full ${segColor} first:rounded-l-full last:rounded-r-full transition-[width] duration-300`}
                    style={{ width: `${segPct}%` }}
                    title={`${d.creditor}: ${d.remaining} грн`}
                  />
                );
              })
            )}
          </div>
          <div className="grid grid-cols-3 gap-1.5 text-[11px] tabular-nums">
            {state.finance.debts.map((d, idx) => {
              const dotColor =
                idx === 0 ? 'bg-[#B85A1E]' : idx === 1 ? 'bg-[#C88A3B]' : 'bg-[#FBBF24]';
              return (
                <div
                  key={d.id}
                  className="rounded bg-[#143528] border border-[#5C4018] px-2 py-1 flex items-center justify-between gap-1"
                >
                  <span className="inline-flex items-center gap-1 min-w-0 text-[#F4EFE6] truncate font-medium">
                    <span className={`w-1.5 h-1.5 rounded-full ${dotColor} shrink-0`} />
                    <span className="truncate">{d.creditor}</span>
                  </span>
                  <span className="font-bold text-[#E6B566] shrink-0">{d.remaining}</span>
                </div>
              );
            })}
          </div>
        </div>

        {financeGateReqs.length > 0 && (
          <div
            className={`rounded-lg border px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2 ${
              financeGateReqs.every((r) => r.passed)
                ? 'bg-emerald-950/35 border-emerald-500/40 text-emerald-200'
                : levelInfo.gateBlocked
                  ? 'bg-amber-950/45 border-amber-500/50 text-amber-100'
                  : 'bg-[#0B2017]/80 border-[#5C4018] text-[#CFE2D7]'
            }`}
          >
            <div className="space-y-0.5">
              <div className="font-semibold">
                Связка с Воротами Ур. {levelInfo.level + 1}
                {levelInfo.gateBlocked ? ` (запас +${levelInfo.overflowXp} XP ждёт выполнения)` : ''}
              </div>
              {financeGateReqs.map((req) => (
                <div key={req.id} className="text-[11px] font-mono tabular-nums">
                  {req.passed ? '✓' : '○'} {req.label}: {req.currentText} / {req.targetText}
                </div>
              ))}
            </div>
            <span className="text-[11px] font-mono text-[#CFE2D7] shrink-0">
              Контур финансов: ×{salesCascade.multiplier.toFixed(2)}
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {state.finance.debts.map((debt) => {
            const closed = debt.remaining === 0;
            const pctLeft = Math.round((debt.remaining / debt.total) * 100);
            const rawAmt = debtAmounts[debt.id] ?? '';
            const parsedAmt = rawAmt.trim() === '' ? 0 : Math.max(0, Math.round(Number(rawAmt) || 0));
            const effectiveAmt = Math.min(parsedAmt, debt.remaining);
            const proofVal = debtProofs[debt.id] ?? '';
            const proofCheck = validateProofText(proofVal);
            const canPay = !closed && effectiveAmt > 0 && proofCheck.valid;

            return (
              <div
                key={debt.id}
                className={`rounded-lg border p-3.5 space-y-2.5 ${
                  closed
                    ? 'bg-emerald-950/30 border-emerald-500/40'
                    : 'bg-[#0B2017]/80 border-[#5C4018]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-[#F4EFE6]">{debt.creditor}</span>
                  <span
                    className={`font-mono text-xs font-bold tabular-nums ${
                      closed ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {debt.remaining} / {debt.total} грн
                  </span>
                </div>
                <div className="h-1.5 rounded-sm bg-[#0B2017] overflow-hidden">
                  <div
                    className={closed ? 'h-full bg-emerald-400' : 'h-full bg-rose-500'}
                    style={{ width: `${closed ? 100 : pctLeft}%` }}
                  />
                </div>
                {closed ? (
                  <div className="text-xs text-emerald-300 font-semibold flex items-center gap-1 pt-1">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Закрыто</span>
                  </div>
                ) : (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        max={debt.remaining}
                        inputMode="numeric"
                        value={rawAmt}
                        onChange={(e) =>
                          setDebtAmounts((prev) => ({ ...prev, [debt.id]: e.target.value }))
                        }
                        placeholder="Сумма грн"
                        className="flex-1 min-h-[38px] rounded-md bg-[#143528] border border-[#5C4018] px-2.5 text-xs font-mono text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                        aria-label={`Сумма погашения ${debt.creditor}`}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setDebtAmounts((prev) => ({
                            ...prev,
                            [debt.id]: String(Math.min(100, debt.remaining)),
                          }))
                        }
                        className="min-h-[38px] px-2 rounded-md bg-[#143528] hover:bg-[#1B3F30] text-[11px] font-mono text-[#F4EFE6]/90"
                        title="Подставить 100 грн"
                      >
                        100
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDebtAmounts((prev) => ({
                            ...prev,
                            [debt.id]: String(debt.remaining),
                          }))
                        }
                        className="min-h-[38px] px-2 rounded-md bg-[#143528] hover:bg-[#1B3F30] text-[11px] font-mono text-[#E6B566]"
                        title="Подставить весь остаток"
                      >
                        Всё
                      </button>
                    </div>

                    <input
                      type="text"
                      value={proofVal}
                      onChange={(e) =>
                        setDebtProofs((prev) => ({ ...prev, [debt.id]: e.target.value }))
                      }
                      placeholder={`Как передано / перевод / чек (мин. ${MIN_PROOF_LENGTH} симв.)`}
                      className="w-full min-h-[38px] rounded-md bg-[#143528] border border-[#5C4018] px-2.5 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                      aria-label={`Подтверждение погашения ${debt.creditor}`}
                    />

                    <button
                      type="button"
                      disabled={!canPay}
                      onClick={(e) => {
                        if (!canPay) return;
                        const r = e.currentTarget.getBoundingClientRect();
                        onPayDebt(debt.id, effectiveAmt, proofCheck.trimmed, {
                          x: r.left + r.width / 2,
                          y: r.top,
                        });
                        setDebtAmounts((prev) => ({ ...prev, [debt.id]: '' }));
                        setDebtProofs((prev) => ({ ...prev, [debt.id]: '' }));
                      }}
                      className="btn-3d-gold w-full min-h-[40px] rounded-md text-xs disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      {canPay ? `Подтвердить урон (−${effectiveAmt} грн)` : 'Подтвердить погашение'}
                    </button>

                    {!canPay && (
                      <div className="text-[11px] text-amber-300/90 leading-snug">
                        {[
                          effectiveAmt <= 0 ? 'укажите сумму > 0' : null,
                          !proofCheck.valid ? `подтверждение (ещё ${proofCheck.remaining} симв.)` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Savings Funds (PC & iPhone 14/15) + Financial Literacy Quests */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
          <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
            <PiggyBank className="w-5 h-5 text-[#C88A3B]" />
            Фонды на ПК и iPhone 14/15
          </h3>
          <div className="space-y-4">
            {state.finance.funds.map((fund) => {
              const pct = Math.min(100, Math.round((fund.saved / fund.target) * 100));
              const rawAmt = fundAmounts[fund.id] ?? '';
              const parsedAmt = rawAmt.trim() === '' ? 0 : Math.max(0, Math.round(Number(rawAmt) || 0));
              const proofVal = fundProofs[fund.id] ?? '';
              const proofCheck = validateProofText(proofVal);
              const canDeposit = parsedAmt > 0 && proofCheck.valid;

              return (
                <div
                  key={fund.id}
                  className="rounded-lg bg-[#0B2017]/80 border border-[#5C4018] p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#F4EFE6]">{fund.name}</span>
                    <span className="font-mono text-xs text-[#E6B566] font-bold tabular-nums">
                      {pct}%
                    </span>
                  </div>
                  <div className="text-xs font-mono text-[#CFE2D7] tabular-nums">
                    {fund.saved.toLocaleString('ru-RU')} / {fund.target.toLocaleString('ru-RU')} грн
                  </div>
                  <div className="h-2 rounded-sm bg-[#0B2017] border border-[#5C4018] overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#5C4018] to-[#E6B566] transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  <input
                    type="text"
                    value={proofVal}
                    onChange={(e) =>
                      setFundProofs((prev) => ({ ...prev, [fund.id]: e.target.value }))
                    }
                    placeholder={`Откуда отложено / куда переведено (мин. ${MIN_PROOF_LENGTH} симв.)`}
                    className="w-full min-h-[38px] rounded-md bg-[#143528] border border-[#5C4018] px-2.5 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                    aria-label={`Подтверждение взноса в ${fund.name}`}
                  />

                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      inputMode="numeric"
                      value={rawAmt}
                      onChange={(e) =>
                        setFundAmounts((prev) => ({ ...prev, [fund.id]: e.target.value }))
                      }
                      placeholder="Грн"
                      className="w-24 min-h-[40px] rounded-md bg-[#143528] border border-[#5C4018] px-2.5 text-xs font-mono text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                      aria-label={`Сумма пополнения ${fund.name}`}
                    />
                    <button
                      type="button"
                      disabled={!canDeposit}
                      onClick={(e) => {
                        if (!canDeposit) return;
                        const r = e.currentTarget.getBoundingClientRect();
                        onDepositFund(fund.id, parsedAmt, proofCheck.trimmed, {
                          x: r.left + r.width / 2,
                          y: r.top,
                        });
                        setFundAmounts((prev) => ({ ...prev, [fund.id]: '' }));
                        setFundProofs((prev) => ({ ...prev, [fund.id]: '' }));
                      }}
                      className="btn-3d-navy flex-1 min-h-[40px] rounded-md text-xs text-[#E6B566] disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      + Пополнить фонд
                    </button>
                  </div>

                  {!canDeposit && (
                    <div className="text-[11px] text-amber-300/90 flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {[
                          parsedAmt <= 0 ? 'сумма > 0 грн' : null,
                          !proofCheck.valid ? `факт (ещё ${proofCheck.remaining} симв.)` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-3.5">
          <h3 className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2">
            <Coins className="w-5 h-5 text-[#C88A3B]" />
            Квесты финансовой грамотности
          </h3>
          <div className="divide-y divide-[#5C4018]">
            {state.finance.quests.map((fq) => {
              const proofVal = questProofs[fq.id] ?? '';
              const proofCheck = validateProofText(proofVal);
              const financeProof = findVerifiedProofForTarget(state, {
                dateKey: getLocalDateKey(),
                targetType: 'pillar',
                targetId: 'finance_income',
                proofText: proofVal,
              });
              const canComplete = !fq.completed && proofCheck.valid && financeProof.verified;

              return (
                <div key={fq.id} className="py-3.5 first:pt-1 last:pb-0 space-y-2">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-[#F4EFE6]">
                        {fq.title}
                      </div>
                      <p className="text-xs text-[#CFE2D7]/75 leading-relaxed">{fq.description}</p>
                    </div>
                    {fq.completed && (
                      <span className="min-h-[34px] px-2.5 rounded-lg bg-emerald-950/60 border border-emerald-500/40 text-emerald-300 text-xs font-semibold flex items-center gap-1 shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Готово</span>
                      </span>
                    )}
                  </div>

                  {!fq.completed && (
                    <div className="space-y-1.5">
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={proofVal}
                          onChange={(e) =>
                            setQuestProofs((prev) => ({ ...prev, [fq.id]: e.target.value }))
                          }
                          placeholder={`Что конкретно выполнено + ссылка-артефакт (или TG ${PILLAR_PROOF_CONTRACTS.finance_income.primaryHashtag})`}
                          className="flex-1 min-h-[38px] rounded-md bg-[#143528] border border-[#5C4018] px-2.5 text-xs text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#C88A3B]"
                        />
                        <button
                          type="button"
                          disabled={!canComplete}
                          onClick={(e) => {
                            if (!canComplete) return;
                            const r = e.currentTarget.getBoundingClientRect();
                            onCompleteFinanceQuest(fq.id, proofCheck.trimmed, {
                              x: r.left + r.width / 2,
                              y: r.top,
                            });
                            setQuestProofs((prev) => ({ ...prev, [fq.id]: '' }));
                          }}
                          className="btn-3d-gold min-h-[38px] px-3.5 rounded-lg text-xs shrink-0 whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          Зачесть (+{fq.baseXp} XP)
                        </button>
                      </div>
                      {(!proofCheck.valid || !financeProof.verified) && (
                        <div className="text-[11px] text-amber-300/90">
                          {!proofCheck.valid
                            ? proofCheck.reason
                            : PILLAR_PROOF_CONTRACTS.finance_income.hintText}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
