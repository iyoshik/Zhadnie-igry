import type { EventLogEntry, FoodEntry, SleepLogEntry, TabId } from '../types/rpg';

export interface DailyPillarItem {
  id: 'body_discipline' | 'english_it' | 'vibe_coding' | 'finance_income';
  time: string;
  startMinutes: number;
  durationMinutes: number;
  title: string;
  task: string;
  tab?: TabId;
  tabLabel?: string;
}

export const DAILY_PILLARS: DailyPillarItem[] = [
  {
    id: 'body_discipline',
    time: '07:30',
    startMinutes: 7 * 60 + 30,
    durationMinutes: 25,
    title: 'Тело · Дисциплина',
    task: 'Утренний блок тела по целям дня + фиксация',
    tab: 'trainer_food',
    tabLabel: 'Тренер',
  },
  {
    id: 'english_it',
    time: '10:00',
    startMinutes: 10 * 60,
    durationMinutes: 30,
    title: 'Английский · IT',
    task: 'Прикладной блок English A2→B1 / чтение источника',
    tab: 'profession_books',
    tabLabel: 'Книги',
  },
  {
    id: 'vibe_coding',
    time: '12:00',
    startMinutes: 12 * 60,
    durationMinutes: 45,
    title: 'Вайб-кодинг · Продукт',
    task: '1 задача по отстающей ветке AI / коммит со ссылкой',
  },
  {
    id: 'finance_income',
    time: '15:00',
    startMinutes: 15 * 60,
    durationMinutes: 30,
    title: 'Финансы · Доход',
    task: '1 целевое действие на выручку / воронку / долг',
    tab: 'finance',
    tabLabel: 'Финансы',
  },
];

export const VERIFIED_DEC1_DATE_KEY = '2026-12-01';

export function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTomorrowLocalDateKey(date: Date = new Date()): string {
  const tomorrow = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
  return getLocalDateKey(tomorrow);
}

export const DAILY_SYNC_EVENT = 'rpg-os-daily-pillars-sync';

export function notifyDailyStorageChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(DAILY_SYNC_EVENT));
  }
}

export function getPillarsStorageKey(dateKey: string): string {
  return `rpg_os_pillars_${dateKey}`;
}

export function loadDailyPillars(dateKey: string): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(getPillarsStorageKey(dateKey));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const result: Record<string, boolean> = {};
      for (const pillar of DAILY_PILLARS) {
        result[pillar.id] = Boolean((parsed as Record<string, unknown>)[pillar.id]);
      }
      return result;
    }
    return {};
  } catch {
    return {};
  }
}

export function saveDailyPillars(
  dateKey: string,
  map: Record<string, boolean>,
  options?: { silent?: boolean }
): void {
  try {
    const cleaned: Record<string, boolean> = {};
    for (const pillar of DAILY_PILLARS) {
      cleaned[pillar.id] = Boolean(map[pillar.id]);
    }
    localStorage.setItem(getPillarsStorageKey(dateKey), JSON.stringify(cleaned));
    if (!options?.silent) {
      notifyDailyStorageChanged();
    }
  } catch {
    // Ignore storage quota/privacy mode failures
  }
}

export function getSleepStorageKey(dateKey: string): string {
  return `rpg_os_sleep_${dateKey}`;
}

export function loadDailySleep(dateKey: string): number | null {
  try {
    const raw = localStorage.getItem(getSleepStorageKey(dateKey));
    if (raw === null) return null;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= 16) {
      return Number(parsed.toFixed(1));
    }
    return null;
  } catch {
    return null;
  }
}

export function saveDailySleep(dateKey: string, hours: number): boolean {
  try {
    if (!Number.isFinite(hours) || hours <= 0 || hours > 16) return false;
    localStorage.setItem(getSleepStorageKey(dateKey), String(Number(hours.toFixed(1))));
    return true;
  } catch {
    // Ignore storage quota/privacy mode failures
    return false;
  }
}

export function getSleepLogStorageKey(dateKey: string): string {
  return `rpg_os_sleep_log_${dateKey}`;
}

export function loadDailySleepLog(dateKey: string): SleepLogEntry | null {
  try {
    const raw = localStorage.getItem(getSleepLogStorageKey(dateKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SleepLogEntry>;
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof parsed.bedtime === 'string' &&
      /^([01]\d|2[0-3]):([0-5]\d)$/.test(parsed.bedtime) &&
      typeof parsed.wakeTime === 'string' &&
      /^([01]\d|2[0-3]):([0-5]\d)$/.test(parsed.wakeTime) &&
      typeof parsed.hours === 'number' &&
      Number.isFinite(parsed.hours) &&
      parsed.hours > 0 &&
      parsed.hours <= 16
    ) {
      return {
        bedtime: parsed.bedtime,
        wakeTime: parsed.wakeTime,
        hours: Number(parsed.hours.toFixed(1)),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveDailySleepLog(dateKey: string, entry: SleepLogEntry): boolean {
  const hoursSaved = saveDailySleep(dateKey, entry.hours);
  try {
    if (
      !entry ||
      !/^([01]\d|2[0-3]):([0-5]\d)$/.test(entry.bedtime) ||
      !/^([01]\d|2[0-3]):([0-5]\d)$/.test(entry.wakeTime) ||
      !Number.isFinite(entry.hours) ||
      entry.hours <= 0 ||
      entry.hours > 16
    ) {
      return hoursSaved;
    }
    localStorage.setItem(
      getSleepLogStorageKey(dateKey),
      JSON.stringify({
        bedtime: entry.bedtime,
        wakeTime: entry.wakeTime,
        hours: Number(entry.hours.toFixed(1)),
      })
    );
    return hoursSaved;
  } catch {
    return false;
  }
}

export interface MainStepState {
  text: string;
  completed: boolean;
  artifactUrl?: string;
}

export const DEFAULT_MAIN_STEP_TEXT = '1 ключевое действие на выручку или продукт «Жадные Игры»';

export function getMainStepStorageKey(dateKey: string): string {
  return `rpg_os_main_step_${dateKey}`;
}

export function loadMainStep(dateKey: string): MainStepState {
  try {
    const raw = localStorage.getItem(getMainStepStorageKey(dateKey));
    if (!raw) {
      return { text: DEFAULT_MAIN_STEP_TEXT, completed: false };
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const obj = parsed as Record<string, unknown>;
        const text =
          typeof obj.text === 'string' && obj.text.trim().length > 0
            ? obj.text.trim()
            : DEFAULT_MAIN_STEP_TEXT;
        const artifactUrl =
          typeof obj.artifactUrl === 'string' && obj.artifactUrl.trim().length > 0
            ? obj.artifactUrl.trim()
            : undefined;
        return {
          text,
          completed: Boolean(obj.completed),
          ...(artifactUrl ? { artifactUrl } : {}),
        };
      }
      if (typeof parsed === 'string' && parsed.trim().length > 0) {
        return { text: parsed.trim(), completed: false };
      }
    } catch {
      if (raw.trim().length > 0) {
        return { text: raw.trim(), completed: false };
      }
    }
    return { text: DEFAULT_MAIN_STEP_TEXT, completed: false };
  } catch {
    return { text: DEFAULT_MAIN_STEP_TEXT, completed: false };
  }
}

export function saveMainStep(
  dateKey: string,
  data: MainStepState,
  options?: { silent?: boolean }
): void {
  try {
    const cleaned: MainStepState = {
      text: data.text.trim().length > 0 ? data.text.trim() : DEFAULT_MAIN_STEP_TEXT,
      completed: Boolean(data.completed),
      ...(data.artifactUrl?.trim() ? { artifactUrl: data.artifactUrl.trim() } : {}),
    };
    localStorage.setItem(getMainStepStorageKey(dateKey), JSON.stringify(cleaned));
    if (!options?.silent) {
      notifyDailyStorageChanged();
    }
  } catch {
    // Ignore storage quota/privacy mode failures
  }
}

export const PILLARS_CUSTOM_TASKS_KEY = 'rpg_os_pillars_custom_tasks';

export function loadCustomPillarTasks(): Record<string, string> {
  try {
    const raw = localStorage.getItem(PILLARS_CUSTOM_TASKS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const result: Record<string, string> = {};
      for (const pillar of DAILY_PILLARS) {
        const val = (parsed as Record<string, unknown>)[pillar.id];
        if (typeof val === 'string' && val.trim().length > 0) {
          result[pillar.id] = val.trim();
        }
      }
      return result;
    }
    return {};
  } catch {
    return {};
  }
}

export function saveCustomPillarTasks(map: Record<string, string>): void {
  try {
    const cleaned: Record<string, string> = {};
    for (const pillar of DAILY_PILLARS) {
      const val = map[pillar.id]?.trim();
      if (val && val !== pillar.task) {
        cleaned[pillar.id] = val;
      }
    }
    if (Object.keys(cleaned).length === 0) {
      localStorage.removeItem(PILLARS_CUSTOM_TASKS_KEY);
    } else {
      localStorage.setItem(PILLARS_CUSTOM_TASKS_KEY, JSON.stringify(cleaned));
    }
  } catch {
    // Ignore storage quota/privacy mode failures
  }
}

export function clearCustomPillarTasks(): void {
  try {
    localStorage.removeItem(PILLARS_CUSTOM_TASKS_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function getPillarMicroAction(
  pillar: DailyPillarItem,
  customTasks?: Record<string, string>
): string {
  const custom = customTasks?.[pillar.id]?.trim();
  return custom && custom.length > 0 ? custom : pillar.task;
}

/**
 * Extracts a YYYY-MM-DD local date key from an event log entry using isoDate or DD.MM(.YYYY) timestamp.
 */
export function extractEventDateKey(ev: EventLogEntry, fallbackYear?: number): string | null {
  if (typeof ev.isoDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ev.isoDate)) {
    return ev.isoDate;
  }
  const ts = typeof ev.timestamp === 'string' ? ev.timestamp : '';
  const fullMatch = ts.match(/(\d{2})\.(\d{2})\.(\d{4})/);
  if (fullMatch) {
    return `${fullMatch[3]}-${fullMatch[2]}-${fullMatch[1]}`;
  }
  const shortMatch = ts.match(/(\d{2})\.(\d{2})/);
  if (shortMatch) {
    const yr = fallbackYear ?? new Date().getFullYear();
    return `${yr}-${shortMatch[2]}-${shortMatch[1]}`;
  }
  return null;
}

export function inferPillarIdFromEvent(ev: EventLogEntry): DailyPillarItem['id'] | null {
  const hay = `${ev.title ?? ''} ${ev.detail ?? ''} ${ev.proofText ?? ''}`.toLowerCase();
  if (hay.includes('07:30') || hay.includes('тело') || hay.includes('планка 60с')) {
    return 'body_discipline';
  }
  if (hay.includes('10:00') || hay.includes('английский')) {
    return 'english_it';
  }
  if (hay.includes('12:00') || hay.includes('вайб-кодинг')) {
    return 'vibe_coding';
  }
  if (hay.includes('15:00') || hay.includes('финансы · доход') || hay.includes('финансы')) {
    if (hay.includes('столп')) return 'finance_income';
  }
  return null;
}

/**
 * Reconciles daily 4 Pillars completion maps across saved PlayerState maps, localStorage keys,
 * and chronicle EventLog entries so completed pillars never reset on code updates or reloads.
 */
export function reconcilePillarsFromChronicle(
  eventLog: EventLogEntry[],
  existingByDate?: Record<string, Record<string, boolean>>,
  todayKey: string = getLocalDateKey(),
  options?: { includeLocalStorage?: boolean }
): {
  pillarsByDate: Record<string, Record<string, boolean>>;
  restoredDec1Entry: EventLogEntry | null;
} {
  const result: Record<string, Record<string, boolean>> = {};
  const includeLocalStorage = options?.includeLocalStorage !== false;

  const ensureDate = (dk: string) => {
    if (!result[dk]) {
      result[dk] = {};
    }
    return result[dk];
  };

  // 1. Seed from existing state map
  if (existingByDate && typeof existingByDate === 'object') {
    for (const [dk, map] of Object.entries(existingByDate)) {
      if (!map || typeof map !== 'object') continue;
      const target = ensureDate(dk);
      for (const p of DAILY_PILLARS) {
        if (map[p.id]) {
          target[p.id] = true;
        }
      }
    }
  }

  // 2. Merge any per-day localStorage pillar keys only during local hydration (never when importing/merging cloud JSON)
  if (includeLocalStorage) {
    const candidateKeys = new Set<string>([todayKey, VERIFIED_DEC1_DATE_KEY]);
    try {
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (key && key.startsWith('rpg_os_pillars_') && key !== PILLARS_CUSTOM_TASKS_KEY) {
          const dk = key.slice('rpg_os_pillars_'.length);
          if (/^\d{4}-\d{2}-\d{2}$/.test(dk)) {
            candidateKeys.add(dk);
          }
        }
      }
    } catch {
      // Ignore restricted storage iteration
    }

    for (const dk of candidateKeys) {
      const stored = loadDailyPillars(dk);
      if (Object.values(stored).some(Boolean)) {
        const target = ensureDate(dk);
        for (const p of DAILY_PILLARS) {
          if (stored[p.id]) {
            target[p.id] = true;
          }
        }
      }
    }
  }

  // 3. Replay chronicle pillar_completion events oldest -> newest
  const explicitlyUnchecked = new Set<string>();
  const chronological = [...(Array.isArray(eventLog) ? eventLog : [])].reverse();
  let hasDec1BodyChronicle = false;

  for (const ev of chronological) {
    if (ev.type !== 'pillar_completion' && !(ev.title ?? '').includes('Столп')) {
      continue;
    }
    const pillarId = inferPillarIdFromEvent(ev);
    if (!pillarId) continue;
    const dk = extractEventDateKey(ev) ?? todayKey;
    const target = ensureDate(dk);
    const titleLower = (ev.title ?? '').toLowerCase();

    if (titleLower.includes('снята отметка')) {
      target[pillarId] = false;
      explicitlyUnchecked.add(`${dk}::${pillarId}`);
    } else if (titleLower.includes('выполнен') || ev.type === 'pillar_completion') {
      target[pillarId] = true;
      explicitlyUnchecked.delete(`${dk}::${pillarId}`);
      if (dk === VERIFIED_DEC1_DATE_KEY && pillarId === 'body_discipline') {
        hasDec1BodyChronicle = true;
      }
    }
  }

  // 4. Restore verified factual completion from 01.12.2026 chronicle (07:30 Тело · Дисциплина)
  // unless the user explicitly unchecked it on 2026-12-01.
  let restoredDec1Entry: EventLogEntry | null = null;
  if (!explicitlyUnchecked.has(`${VERIFIED_DEC1_DATE_KEY}::body_discipline`)) {
    const dec1Map = ensureDate(VERIFIED_DEC1_DATE_KEY);
    dec1Map.body_discipline = true;

    // If the user's current local date is 01.12.2026 (or timezone offset puts it on 2026-11-30 late night while chronicle says 01.12.2026)
    if (todayKey === VERIFIED_DEC1_DATE_KEY) {
      ensureDate(todayKey).body_discipline = true;
    }

    if (!hasDec1BodyChronicle) {
      restoredDec1Entry = {
        id: 'ev_pillar_2026_12_01_body_discipline',
        timestamp: '01.12.2026, 07:30',
        isoDate: VERIFIED_DEC1_DATE_KEY,
        title: 'Столп дня выполнен: 07:30 · Тело · Дисциплина',
        detail: 'Факт восстановлен из хроники за 01.12.2026 · Планка 60с / 20 отжиманий + фиксация',
        proofText: 'Выполнен столп «Тело · Дисциплина» (07:30): Планка 60с / 20 отжиманий + фиксация',
        type: 'pillar_completion',
      };
    }
  }

  return { pillarsByDate: result, restoredDec1Entry };
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function formatIcsLocalDateTime(baseDate: Date, totalMinutes: number): string {
  const d = new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate(),
    Math.floor(totalMinutes / 60),
    totalMinutes % 60,
    0
  );
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}${mm}${dd}T${hh}${min}00`;
}

function formatIcsUtcStamp(date: Date): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const min = String(date.getUTCMinutes()).padStart(2, '0');
  const sec = String(date.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}${mm}${dd}T${hh}${min}${sec}Z`;
}

export interface BuildPillarsIcsOptions {
  completedMap?: Record<string, boolean>;
  customTasks?: Record<string, string>;
  resolvedTasks?: Partial<Record<DailyPillarItem['id'], string>>;
  resolvedReasons?: Partial<Record<DailyPillarItem['id'], string>>;
  artifactUrls?: Partial<Record<DailyPillarItem['id'], string>>;
  mainStep?: MainStepState;
  onlyPillarId?: DailyPillarItem['id'];
}

/**
 * Generates an RFC 5545 compliant iCalendar (.ics) file for today's 4 Pillars (or a single pillar).
 * Exports concrete date-scoped events (without infinite RRULE:FREQ=DAILY) so each day's
 * adaptive goals/steps are never frozen in a Groundhog Day loop in Google Calendar.
 */
export function buildPillarsIcsContent(
  now: Date = new Date(),
  options?: BuildPillarsIcsOptions
): string {
  const dateKey = getLocalDateKey(now);
  const completedToday = options?.completedMap ?? loadDailyPillars(dateKey);
  const customTasks = options?.customTasks ?? loadCustomPillarTasks();
  const mainStep = options?.mainStep ?? loadMainStep(dateKey);
  const dtStamp = formatIcsUtcStamp(now);

  const pillarsToExport = options?.onlyPillarId
    ? DAILY_PILLARS.filter((p) => p.id === options.onlyPillarId)
    : DAILY_PILLARS;

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Greedy Games RPG OS//4 Pillars Daily//RU',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Жадные Игры — 4 Столпа',
  ];

  for (const pillar of pillarsToExport) {
    const dtStart = formatIcsLocalDateTime(now, pillar.startMinutes);
    const dtEnd = formatIcsLocalDateTime(now, pillar.startMinutes + pillar.durationMinutes);
    const isDone = Boolean(completedToday[pillar.id]);
    const microAction =
      options?.resolvedTasks?.[pillar.id]?.trim() || getPillarMicroAction(pillar, customTasks);
    const reasonLine = options?.resolvedReasons?.[pillar.id]?.trim();
    const artifactUrl = options?.artifactUrls?.[pillar.id]?.trim();

    const summary = isDone
      ? `[ВЫПОЛНЕНО] 4 Столпа · ${pillar.title}`
      : `4 Столпа · ${pillar.title}`;

    const statusLine = isDone ? '[ВЫПОЛНЕНО]' : 'В плане на сегодня';
    const descriptionParts = [
      isDone ? `[ВЫПОЛНЕНО] ${microAction}` : microAction,
      reasonLine ? `Почему сегодня: ${reasonLine}` : null,
      artifactUrl ? `Артефакт: ${artifactUrl}` : null,
      `Статус (${dateKey}): ${statusLine}`,
      `Главный шаг дня: ${mainStep.completed ? '[ВЫПОЛНЕНО] ' : ''}${mainStep.text}${
        mainStep.artifactUrl ? ` (${mainStep.artifactUrl})` : ''
      }`,
      'Жадные Игры — RPG OS',
    ].filter(Boolean) as string[];
    const description = descriptionParts.join('\n');

    const uid = `greedy-games-pillar-${pillar.id}-${dateKey}@rpg-os.local`;

    lines.push(
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `SEQUENCE:${isDone ? 2 : 1}`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART:${dtStart}`,
      `DTEND:${dtEnd}`,
      `SUMMARY:${escapeIcsText(summary)}`,
      `DESCRIPTION:${escapeIcsText(description)}`,
      'STATUS:CONFIRMED',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-PT5M',
      `DESCRIPTION:${escapeIcsText(`${isDone ? '[ВЫПОЛНЕНО] ' : 'Через 5 мин: '}${pillar.title} — ${microAction}`)}`,
      'END:VALARM',
      'END:VEVENT'
    );
  }

  lines.push('END:VCALENDAR', '');
  return lines.join('\r\n');
}

function triggerIcsDownload(filename: string, content: string): string {
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return filename;
}

export function downloadPillarsIcs(options?: BuildPillarsIcsOptions): string {
  const now = new Date();
  const dateKey = getLocalDateKey(now);
  const completedMap = options?.completedMap ?? loadDailyPillars(dateKey);
  const doneCount = DAILY_PILLARS.filter((p) => Boolean(completedMap[p.id])).length;
  const suffix = doneCount > 0 ? `-done-${doneCount}of4` : '';
  const filename = `greedy-games-4-pillars-${dateKey}${suffix}.ics`;
  const content = buildPillarsIcsContent(now, options);
  return triggerIcsDownload(filename, content);
}

export function downloadSinglePillarIcs(
  pillarId: DailyPillarItem['id'],
  completedMap?: Record<string, boolean>,
  customTasks?: Record<string, string>,
  mainStep?: MainStepState,
  extra?: Pick<BuildPillarsIcsOptions, 'resolvedTasks' | 'resolvedReasons' | 'artifactUrls'>
): string {
  const now = new Date();
  const dateKey = getLocalDateKey(now);
  const resolvedCompleted = completedMap ?? loadDailyPillars(dateKey);
  const statusTag = resolvedCompleted[pillarId] ? 'vypolneno' : 'plan';
  const filename = `greedy-games-${pillarId}-${dateKey}-${statusTag}.ics`;
  const content = buildPillarsIcsContent(now, {
    completedMap: resolvedCompleted,
    customTasks,
    mainStep,
    resolvedTasks: extra?.resolvedTasks,
    resolvedReasons: extra?.resolvedReasons,
    artifactUrls: extra?.artifactUrls,
    onlyPillarId: pillarId,
  });
  return triggerIcsDownload(filename, content);
}

export function buildDailyPlanReportText(params: {
  dateKey: string;
  completedMap: Record<string, boolean>;
  customTasks?: Record<string, string>;
  resolvedTasks?: Partial<Record<DailyPillarItem['id'], string>>;
  artifactUrls?: Partial<Record<DailyPillarItem['id'], string>>;
  mainStep: MainStepState;
  foodLog?: FoodEntry[];
  totalXp?: number;
  level?: number;
}): string {
  const {
    dateKey,
    completedMap,
    customTasks,
    resolvedTasks,
    artifactUrls,
    mainStep,
    foodLog = [],
    totalXp,
    level,
  } = params;
  const doneCount = DAILY_PILLARS.filter((p) => Boolean(completedMap[p.id])).length;

  const [yyyy, mm, dd] = dateKey.split('-');
  const readableDate = yyyy && mm && dd ? `${dd}.${mm}.${yyyy}` : dateKey;

  const pillarLines = DAILY_PILLARS.map((p) => {
    const isDone = Boolean(completedMap[p.id]);
    const action = resolvedTasks?.[p.id]?.trim() || getPillarMicroAction(p, customTasks);
    const art = artifactUrls?.[p.id]?.trim();
    return `${isDone ? '[ВЫПОЛНЕНО]' : '[В ПЛАНЕ]'} ${p.time} · ${p.title} — ${action}${
      art ? ` · Артефакт: ${art}` : ''
    }`;
  });

  const todayFoods = foodLog.filter((f) => !f.isoDate || f.isoDate === dateKey);
  const foodTotals = todayFoods.reduce(
    (acc, item) => ({
      calories: acc.calories + item.calories,
      protein: acc.protein + item.protein,
      fat: acc.fat + item.fat,
      carbs: acc.carbs + item.carbs,
    }),
    { calories: 0, protein: 0, fat: 0, carbs: 0 }
  );

  const lines: string[] = [
    `ОТЧЁТ ДНЯ · ЖАДНЫЕ ИГРЫ — RPG OS (${readableDate})`,
    `Главный шаг дня: ${mainStep.completed ? '[ВЫПОЛНЕНО]' : '[В ПЛАНЕ]'} ${mainStep.text}${
      mainStep.artifactUrl ? ` · Артефакт: ${mainStep.artifactUrl}` : ''
    }`,
    `4 Столпа · Минимум дня (${doneCount}/${DAILY_PILLARS.length}):`,
    ...pillarLines,
  ];

  if (todayFoods.length > 0) {
    lines.push(
      `Питание (${todayFoods.length} приём.): ${foodTotals.calories} ккал · Б ${foodTotals.protein}г · Ж ${foodTotals.fat}г · У ${foodTotals.carbs}г`
    );
  }
  if (typeof level === 'number' && typeof totalXp === 'number') {
    lines.push(`Прогресс персонажа: Ур. ${level} · ${totalXp} XP`);
  }

  return lines.join('\n');
}

