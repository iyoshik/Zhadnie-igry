import type { TabId } from '../types/rpg';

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
    task: 'Планка 60с / 20 отжиманий + фиксация',
    tab: 'trainer_food',
    tabLabel: 'Тренер',
  },
  {
    id: 'english_it',
    time: '10:00',
    startMinutes: 10 * 60,
    durationMinutes: 30,
    title: 'Английский · IT',
    task: '10 терминов + 5 мин пересказа вслух',
    tab: 'profession_books',
    tabLabel: 'Книги',
  },
  {
    id: 'vibe_coding',
    time: '12:00',
    startMinutes: 12 * 60,
    durationMinutes: 45,
    title: 'Вайб-кодинг · Продукт',
    task: '1 микро-фича / коммит в "Жадных Играх"',
  },
  {
    id: 'finance_income',
    time: '15:00',
    startMinutes: 15 * 60,
    durationMinutes: 30,
    title: 'Финансы · Доход',
    task: '1 целевое действие на выручку / закрытие долга',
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

export interface MainStepState {
  text: string;
  completed: boolean;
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
        return {
          text,
          completed: Boolean(obj.completed),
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

export function saveMainStep(dateKey: string, data: MainStepState): void {
  try {
    const cleaned: MainStepState = {
      text: data.text.trim().length > 0 ? data.text.trim() : DEFAULT_MAIN_STEP_TEXT,
      completed: Boolean(data.completed),
    };
    localStorage.setItem(getMainStepStorageKey(dateKey), JSON.stringify(cleaned));
    notifyDailyStorageChanged();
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

/**
 * Generates an RFC 5545 compliant iCalendar (.ics) file containing all 4 Pillars
 * as recurring daily events with 5-minute display reminders for Google Calendar import.
 */
export function buildPillarsIcsContent(now: Date = new Date()): string {
  const dateKey = getLocalDateKey(now);
  const completedToday = loadDailyPillars(dateKey);
  const customTasks = loadCustomPillarTasks();
  const dtStamp = formatIcsUtcStamp(now);

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Greedy Games RPG OS//4 Pillars Daily//RU',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Жадные Игры — 4 Столпа',
  ];

  for (const pillar of DAILY_PILLARS) {
    const dtStart = formatIcsLocalDateTime(now, pillar.startMinutes);
    const dtEnd = formatIcsLocalDateTime(now, pillar.startMinutes + pillar.durationMinutes);
    const statusToday = completedToday[pillar.id] ? 'Выполнено сегодня' : 'В плане на сегодня';
    const microAction = getPillarMicroAction(pillar, customTasks);
    const summary = `4 Столпа · ${pillar.title}`;
    const description = `${microAction}\nСтатус (${dateKey}): ${statusToday}\nЖадные Игры — RPG OS`;

    lines.push(
      'BEGIN:VEVENT',
      `UID:greedy-games-pillar-${pillar.id}@rpg-os.local`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART:${dtStart}`,
      `DTEND:${dtEnd}`,
      'RRULE:FREQ=DAILY',
      `SUMMARY:${escapeIcsText(summary)}`,
      `DESCRIPTION:${escapeIcsText(description)}`,
      'STATUS:CONFIRMED',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-PT5M',
      `DESCRIPTION:${escapeIcsText(`Через 5 мин: ${pillar.title} — ${microAction}`)}`,
      'END:VALARM',
      'END:VEVENT'
    );
  }

  lines.push('END:VCALENDAR', '');
  return lines.join('\r\n');
}

export function downloadPillarsIcs(): string {
  const now = new Date();
  const dateKey = getLocalDateKey(now);
  const filename = `greedy-games-4-pillars-${dateKey}.ics`;
  const content = buildPillarsIcsContent(now);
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
