import type {
  ActionCategory,
  EventLogEntry,
  PlayerState,
  ResourceDeltas,
  StatKey,
} from '../types/rpg';
import { extractEventDateKey, getLocalDateKey } from './pillarsCalendar';

let eventSequenceCounter = 0;

export function createEventId(prefix = 'ev'): string {
  eventSequenceCounter = (eventSequenceCounter + 1) % 100_000;
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}_${Date.now()}_${eventSequenceCounter}_${rand}`;
}

function normalizeEventEntry(entry: EventLogEntry): EventLogEntry {
  const isoDate = entry.isoDate || extractEventDateKey(entry) || getLocalDateKey();
  const recordedAt =
    typeof entry.recordedAt === 'string' && entry.recordedAt.trim()
      ? entry.recordedAt
      : new Date().toISOString();
  return {
    ...entry,
    id: entry.id || createEventId('ev'),
    isoDate,
    recordedAt,
  };
}

/**
 * Prepends one or more entries into the unified EventLog without any 250-entry truncation cap.
 * Deduplicates by event ID so repeated merges or retries never duplicate ledger entries.
 */
export function appendEventToLog(
  existingLog: EventLogEntry[],
  incoming: EventLogEntry | EventLogEntry[]
): EventLogEntry[] {
  const incomingList = (Array.isArray(incoming) ? incoming : [incoming]).map(normalizeEventEntry);
  if (incomingList.length === 0) return existingLog;

  const seenIds = new Set<string>();
  const result: EventLogEntry[] = [];

  for (const ev of [...incomingList, ...existingLog]) {
    if (!ev || typeof ev !== 'object') continue;
    const key = typeof ev.id === 'string' ? ev.id.trim() : '';
    if (key) {
      if (seenIds.has(key)) continue;
      seenIds.add(key);
    }
    result.push(ev);
  }

  return result;
}

/**
 * Returns the set of original event IDs that have already been reversed by an adjustment event.
 */
export function getReversedEventIdSet(eventLog: EventLogEntry[]): Set<string> {
  const reversed = new Set<string>();
  for (const ev of eventLog) {
    if (ev?.reversesEventId) {
      reversed.add(ev.reversesEventId);
    }
  }
  return reversed;
}

/**
 * Finds the most recent active (non-reversed) positive ledger entry for a canonical actionKey.
 * Used to prevent repeat XP farming on toggle/undo/rollback actions.
 */
export function findActiveLedgerEntry(
  eventLog: EventLogEntry[],
  actionKey: string
): EventLogEntry | null {
  if (!actionKey) return null;
  const reversedIds = getReversedEventIdSet(eventLog);
  for (const ev of eventLog) {
    if (!ev || ev.isReversal) continue;
    if (ev.actionKey === actionKey && !reversedIds.has(ev.id)) {
      return ev;
    }
  }
  return null;
}

/**
 * Finds the highest numeric suffix rewarded for an actionKey prefix (e.g. `benchmark:pullups:` or `book_progress:bk_1:`).
 * Only considers active (non-reversed) ledger entries.
 */
export function getMaxActiveNumericMilestone(
  eventLog: EventLogEntry[],
  actionKeyPrefix: string
): number | null {
  const reversedIds = getReversedEventIdSet(eventLog);
  let best: number | null = null;
  for (const ev of eventLog) {
    if (!ev || ev.isReversal || reversedIds.has(ev.id)) continue;
    if (typeof ev.actionKey !== 'string' || !ev.actionKey.startsWith(actionKeyPrefix)) continue;
    const rawNum = Number(ev.actionKey.slice(actionKeyPrefix.length));
    if (Number.isFinite(rawNum) && (best === null || rawNum > best)) {
      best = rawNum;
    }
  }
  return best;
}

/**
 * Creates a transparent mathematical reversal / adjustment event referencing the original ledger entry.
 */
export function buildReversalEvent(
  original: EventLogEntry,
  params: {
    title: string;
    detail: string;
    isoDate: string;
    timestamp: string;
    proofText?: string;
    type?: EventLogEntry['type'];
  }
): EventLogEntry {
  const reversedXp =
    typeof original.xpDelta === 'number' && original.xpDelta !== 0 ? -original.xpDelta : 0;

  let reversedStats: Partial<Record<StatKey, number>> | undefined;
  if (original.statDeltas) {
    const entries = (Object.entries(original.statDeltas) as [StatKey, number][]).filter(
      ([, v]) => typeof v === 'number' && v !== 0
    );
    if (entries.length > 0) {
      reversedStats = {};
      for (const [k, v] of entries) {
        reversedStats[k] = Number((-v).toFixed(2));
      }
    }
  }

  let reversedResources: ResourceDeltas | undefined;
  if (original.resourceDeltas) {
    const hp = original.resourceDeltas.hp ? -original.resourceDeltas.hp : 0;
    const mana = original.resourceDeltas.mana ? -original.resourceDeltas.mana : 0;
    const spirit = original.resourceDeltas.spirit ? -original.resourceDeltas.spirit : 0;
    if (hp !== 0 || mana !== 0 || spirit !== 0) {
      reversedResources = {
        ...(hp !== 0 ? { hp } : {}),
        ...(mana !== 0 ? { mana } : {}),
        ...(spirit !== 0 ? { spirit } : {}),
      };
    }
  }

  const xpLabel = reversedXp !== 0 ? `${reversedXp > 0 ? '+' : ''}${reversedXp} XP` : '0 XP';

  return {
    id: createEventId('ev_adj'),
    timestamp: params.timestamp,
    isoDate: params.isoDate,
    recordedAt: new Date().toISOString(),
    actionKey: original.actionKey,
    reversesEventId: original.id,
    isReversal: true,
    title: params.title,
    detail: params.detail,
    proofText: params.proofText ?? `Корректировка по событию ${original.id}`,
    formula: `Обратная корректировка (${xpLabel}) по записи «${original.title}»`,
    ...(reversedXp !== 0 ? { xpDelta: reversedXp } : {}),
    ...(reversedStats ? { statDeltas: reversedStats } : {}),
    ...(reversedResources ? { resourceDeltas: reversedResources } : {}),
    type: params.type ?? 'adjustment',
  };
}

/**
 * Applies a reversal/adjustment event to XP, baseStats, and resources with safe bounds.
 */
export function applyLedgerAdjustmentToState(
  prev: PlayerState,
  adjustment: EventLogEntry
): Pick<PlayerState, 'totalXp' | 'baseStats' | 'resources'> {
  const xpDelta = typeof adjustment.xpDelta === 'number' ? adjustment.xpDelta : 0;
  const nextTotalXp = Math.max(0, Math.round(prev.totalXp + xpDelta));

  const nextBaseStats = { ...prev.baseStats };
  if (adjustment.statDeltas) {
    for (const [k, delta] of Object.entries(adjustment.statDeltas) as [StatKey, number][]) {
      if (typeof delta === 'number' && delta !== 0 && typeof nextBaseStats[k] === 'number') {
        nextBaseStats[k] = Math.min(100, Math.max(0, Number((nextBaseStats[k] + delta).toFixed(2))));
      }
    }
  }

  const nextResources = { ...prev.resources };
  if (adjustment.resourceDeltas) {
    if (typeof adjustment.resourceDeltas.hp === 'number') {
      nextResources.hp = Math.min(100, Math.max(0, Math.round(nextResources.hp + adjustment.resourceDeltas.hp)));
    }
    if (typeof adjustment.resourceDeltas.mana === 'number') {
      nextResources.mana = Math.min(
        100,
        Math.max(0, Math.round(nextResources.mana + adjustment.resourceDeltas.mana))
      );
    }
    if (typeof adjustment.resourceDeltas.spirit === 'number') {
      nextResources.spirit = Math.min(
        100,
        Math.max(0, Math.round(nextResources.spirit + adjustment.resourceDeltas.spirit))
      );
    }
  }

  return {
    totalXp: nextTotalXp,
    baseStats: nextBaseStats,
    resources: nextResources,
  };
}

export function diffCalendarDays(fromIsoDate: string, toIsoDate: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromIsoDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toIsoDate)) {
    return null;
  }
  const [fy, fm, fd] = fromIsoDate.split('-').map(Number);
  const [ty, tm, td] = toIsoDate.split('-').map(Number);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / 86_400_000);
}

export interface CalendarAdvanceCheck {
  allowed: boolean;
  daysDelta: number;
  isConsecutiveDay: boolean;
  reason?: string;
}

/**
 * Strictly validates calendar-day transitions so the "New Day" button can never
 * bypass anti-farm counters or inflate streakDays within the same calendar date.
 */
export function canAdvanceToCalendarDay(
  lastActiveDate: string,
  todayDateKey: string,
  eventLog: EventLogEntry[]
): CalendarAdvanceCheck {
  const alreadyAdvancedToday = Boolean(
    findActiveLedgerEntry(eventLog, `day_advance:${todayDateKey}`)
  );
  const delta = diffCalendarDays(lastActiveDate, todayDateKey);

  if (alreadyAdvancedToday || (delta !== null && delta <= 0)) {
    return {
      allowed: false,
      daysDelta: delta ?? 0,
      isConsecutiveDay: false,
      reason: `Сегодняшние календарные сутки (${todayDateKey}) уже активны. Переход на новый день, +1 к серии и сброс анти-фарма открываются только после смены даты (00:00).`,
    };
  }

  return {
    allowed: true,
    daysDelta: delta ?? 1,
    isConsecutiveDay: delta === 1,
  };
}

export interface EventLedgerSummary {
  totalEvents: number;
  rewardEventsCount: number;
  reversalEventsCount: number;
  netLedgerXp: number;
  activeDaysCount: number;
  derivedCalendarStreak: number;
  todayPositiveEvents: number;
}

/**
 * Derives transparent progression telemetry directly from the unified EventLog.
 */
export function computeEventLedgerSummary(
  state: PlayerState,
  todayDateKey: string = getLocalDateKey()
): EventLedgerSummary {
  const log = Array.isArray(state.eventLog) ? state.eventLog : [];
  const reversedIds = getReversedEventIdSet(log);

  let rewardEventsCount = 0;
  let reversalEventsCount = 0;
  let netLedgerXp = 0;
  let todayPositiveEvents = 0;
  const activeDates = new Set<string>();

  for (const ev of log) {
    if (!ev || typeof ev !== 'object') continue;
    const xp = typeof ev.xpDelta === 'number' && Number.isFinite(ev.xpDelta) ? ev.xpDelta : 0;
    netLedgerXp += xp;

    if (ev.isReversal || ev.type === 'adjustment') {
      reversalEventsCount += 1;
      continue;
    }

    if (xp > 0 && !reversedIds.has(ev.id)) {
      rewardEventsCount += 1;
      const dk = ev.isoDate || extractEventDateKey(ev);
      if (dk) {
        activeDates.add(dk);
        if (dk === todayDateKey) {
          todayPositiveEvents += 1;
        }
      }
    }
  }

  // Compute consecutive active calendar days ending on today or yesterday
  let derivedCalendarStreak = 0;
  if (!state.relapseControl?.debuffActive && activeDates.size > 0) {
    const [ty, tm, td] = todayDateKey.split('-').map(Number);
    const cursor = new Date(ty, tm - 1, td);
    const fmt = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    if (!activeDates.has(todayDateKey)) {
      cursor.setDate(cursor.getDate() - 1);
    }
    while (activeDates.has(fmt(cursor))) {
      derivedCalendarStreak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
  }

  return {
    totalEvents: log.length,
    rewardEventsCount,
    reversalEventsCount,
    netLedgerXp,
    activeDaysCount: activeDates.size,
    derivedCalendarStreak,
    todayPositiveEvents,
  };
}

/**
 * Maps an action from any screen (Quests, DEC-8, Quick Actions, Habits, Pillars, Workouts)
 * into a canonical semantic tag so repeating the same real-world fact across different buttons
 * cannot bypass daily anti-farm diminishing returns.
 */
export function computeActionSemanticTag(
  category: ActionCategory,
  title: string,
  proofText?: string
): string {
  const text = `${title} ${proofText ?? ''}`.toLowerCase();
  if (/(ходьб|прогулк|маршрут|шаг.*3\s*км|дорога\s*3\s*км|пешком)/i.test(text)) return 'fact_walk';
  if (/(подтяг|турник)/i.test(text)) return 'fact_pullups';
  if (/(отжим|брусь)/i.test(text)) return 'fact_pushups';
  if (/(присед)/i.test(text)) return 'fact_squats';
  if (/(растяж|йог|зарядк|разминк)/i.test(text)) return 'fact_stretch';
  if (/(медитац|дыхан|тишин)/i.test(text)) return 'fact_meditation';
  if (/(мысл|состояни|разбор|дневник)/i.test(text)) return 'fact_reflection';
  if (/(english|англ|shadowing|словар|документац)/i.test(text)) return 'fact_english';
  if (/(отклик|касани|оффер|клиент|продаж|долг|фонд|доход)/i.test(text)) return 'fact_sales_finance';
  if (/(youtube|усатый|кадр|shorts|ролик|сценари|монтаж|выпуск)/i.test(text)) return 'fact_youtube';
  if (/(код|ai|вайбкод|github|коммит|промпт|демо|репозитор)/i.test(text)) return 'fact_ai_code';
  if (/(постел|посуд|уборк|вод[аыу]|душ|мусор|проветр)/i.test(text)) return 'fact_light_routine';
  return `cat_${category}`;
}

export interface CrossScreenAntiFarmResult {
  categoryRepeatsToday: number;
  sameFactRepeatsToday: number;
  lightTasksToday: number;
  semanticTag: string;
  categoryMult: number;
  crossScreenRepeatMult: number;
  lightFatigueMult: number;
  effectiveAntiFarmMult: number;
  hardCappedToZero: boolean;
  summaryText: string;
}

/**
 * Unified EventLog-backed cross-screen anti-farm:
 * Combines category diminishing returns (0.65^n), cross-screen same-fact repeat decay (0.55^k),
 * and daily light-task fatigue (c <= 0.85) so repeating easy tasks across different screens
 * gives strictly diminishing returns (and 0 XP after 3 same-fact repeats in one day).
 */
export function computeCrossScreenAntiFarm(
  state: PlayerState,
  params: {
    category: ActionCategory;
    title: string;
    proofText?: string;
    difficultyC: number;
    todayDateKey?: string;
    extraActionRepeatsToday?: number;
  }
): CrossScreenAntiFarmResult {
  const todayKey = params.todayDateKey || getLocalDateKey();
  const semanticTag = computeActionSemanticTag(params.category, params.title, params.proofText);
  const log = Array.isArray(state.eventLog) ? state.eventLog : [];
  const reversedIds = getReversedEventIdSet(log);

  let sameFactEventsToday = 0;
  let lightTasksToday = 0;

  for (const ev of log) {
    if (!ev || ev.isReversal || reversedIds.has(ev.id)) continue;
    if ((ev.xpDelta ?? 0) <= 0) continue;
    const dk = ev.isoDate || extractEventDateKey(ev);
    if (dk !== todayKey) continue;

    const evTag =
      ev.semanticActionTag ||
      computeActionSemanticTag(params.category, ev.title ?? '', ev.proofText ?? ev.detail);
    if (evTag === semanticTag) {
      sameFactEventsToday += 1;
    }

    const isLightEvent =
      ev.type === 'quick_action' ||
      (typeof ev.xpDelta === 'number' && ev.xpDelta > 0 && ev.xpDelta <= 22) ||
      evTag === 'fact_light_routine';
    if (isLightEvent) {
      lightTasksToday += 1;
    }
  }

  const categoryRepeatsToday = Math.max(0, state.todayCategoryCounts?.[params.category] ?? 0);
  const sameFactRepeatsToday = Math.max(
    sameFactEventsToday,
    Math.max(0, params.extraActionRepeatsToday ?? 0)
  );

  const categoryMult = Number(Math.pow(0.65, categoryRepeatsToday).toFixed(3));
  const crossScreenRepeatMult =
    sameFactRepeatsToday > 0 ? Number(Math.pow(0.55, sameFactRepeatsToday).toFixed(3)) : 1.0;

  const isLightNow = params.difficultyC <= 0.85 || semanticTag === 'fact_light_routine';
  let lightFatigueMult = 1.0;
  if (isLightNow) {
    if (lightTasksToday >= 4) lightFatigueMult = 0.25;
    else if (lightTasksToday === 3) lightFatigueMult = 0.5;
    else if (lightTasksToday === 2) lightFatigueMult = 0.75;
  }

  // Hard cap: 4th+ repeat of the exact same routine/light fact on the same day yields 0 XP
  const hardCappedToZero = sameFactRepeatsToday >= 3 && (isLightNow || sameFactRepeatsToday >= 4);

  const effectiveAntiFarmMult = hardCappedToZero
    ? 0
    : Number(Math.max(0.1, categoryMult * crossScreenRepeatMult * lightFatigueMult).toFixed(3));

  const parts: string[] = [];
  if (categoryRepeatsToday > 0) parts.push(`кат. #${categoryRepeatsToday + 1} (${categoryMult.toFixed(2)}×)`);
  if (sameFactRepeatsToday > 0) parts.push(`повтор факта #${sameFactRepeatsToday + 1} (${crossScreenRepeatMult.toFixed(2)}×)`);
  if (lightFatigueMult < 1) parts.push(`лёгкие задачи #${lightTasksToday + 1} (${lightFatigueMult.toFixed(2)}×)`);

  const summaryText = hardCappedToZero
    ? `Анти-фарм: лимит повторов одного факта за день (#${sameFactRepeatsToday + 1} → 0 XP)`
    : parts.length > 0
      ? `Анти-фарм ${effectiveAntiFarmMult.toFixed(2)}× (${parts.join(' · ')})`
      : 'Анти-фарм 1.00× (первое действие)';

  return {
    categoryRepeatsToday,
    sameFactRepeatsToday,
    lightTasksToday,
    semanticTag,
    categoryMult,
    crossScreenRepeatMult,
    lightFatigueMult,
    effectiveAntiFarmMult,
    hardCappedToZero,
    summaryText,
  };
}
