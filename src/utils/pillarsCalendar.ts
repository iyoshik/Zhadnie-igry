import type { EventLogEntry, FoodEntry, TabId } from '../types/rpg';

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

export interface MainStepState {
  text: string;
  completed: boolean;
  artifactUrl?: string;
}

export const DEFAULT_MAIN_STEP_TEXT = '1 ключевое действие на выручку или продукт «Жадные Игры»';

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

/**
 * Resolves the exact local YYYY-MM-DD date of a food entry without EVER silently
 * reassigning undated historical entries to today's date.
 */
export function resolveFoodEntryDateKey(
  entry: Pick<FoodEntry, 'id' | 'isoDate'>,
  historicalFallbackDateKey?: string
): string {
  if (typeof entry.isoDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entry.isoDate)) {
    return entry.isoDate;
  }
  const id = typeof entry.id === 'string' ? entry.id : '';
  // Pattern 1: explicit date inside id, e.g. fd_2026_12_01_mannaya_kasha or fd_2026-12-01_...
  const explicitDateMatch = id.match(/(\d{4})[_-](\d{2})[_-](\d{2})/);
  if (explicitDateMatch) {
    return `${explicitDateMatch[1]}-${explicitDateMatch[2]}-${explicitDateMatch[3]}`;
  }
  // Pattern 2: Unix ms timestamp inside id, e.g. fd_1764652800000_abc
  const epochMatch = id.match(/(\d{13})/);
  if (epochMatch) {
    const ms = Number(epochMatch[1]);
    if (Number.isFinite(ms) && ms > 1_577_836_800_000 && ms < 4_102_444_800_000) {
      return getLocalDateKey(new Date(ms));
    }
  }
  if (
    typeof historicalFallbackDateKey === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(historicalFallbackDateKey)
  ) {
    return historicalFallbackDateKey;
  }
  return '';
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
 * Reconciles daily 4 Pillars completion maps across saved PlayerState maps
 * and chronicle EventLog entries so completed pillars stay consistent across syncs.
 */
export function reconcilePillarsFromChronicle(
  eventLog: EventLogEntry[],
  existingByDate?: Record<string, Record<string, boolean>>
): Record<string, Record<string, boolean>> {
  const result: Record<string, Record<string, boolean>> = {};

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

  // 2. Replay chronicle pillar_completion events oldest -> newest
  const chronological = [...(Array.isArray(eventLog) ? eventLog : [])].reverse();

  for (const ev of chronological) {
    if (ev.type !== 'pillar_completion' && !(ev.title ?? '').includes('Столп')) {
      continue;
    }
    const pillarId = inferPillarIdFromEvent(ev);
    if (!pillarId) continue;
    const dk = extractEventDateKey(ev);
    if (!dk) continue;
    const target = ensureDate(dk);
    const titleLower = (ev.title ?? '').toLowerCase();

    if (titleLower.includes('снята отметка')) {
      target[pillarId] = false;
    } else if (titleLower.includes('выполнен') || ev.type === 'pillar_completion') {
      target[pillarId] = true;
    }
  }

  return result;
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
  const completedToday = options?.completedMap ?? {};
  const customTasks = options?.customTasks ?? {};
  const mainStep = options?.mainStep ?? { text: DEFAULT_MAIN_STEP_TEXT, completed: false };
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
  const completedMap = options?.completedMap ?? {};
  const doneCount = DAILY_PILLARS.filter((p) => Boolean(completedMap[p.id])).length;
  const suffix = doneCount > 0 ? `-done-${doneCount}of4` : '';
  const filename = `greedy-games-4-pillars-${dateKey}${suffix}.ics`;
  const content = buildPillarsIcsContent(now, options);
  return triggerIcsDownload(filename, content);
}
