import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_DATA_DIR = path.join(ROOT_DIR, 'data');

export interface EnglishDialogueTurn {
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  isVoice?: boolean;
}

export interface EnglishMistakeDraft {
  wrong: string;
  right: string;
  note?: string;
}

export interface EnglishWordDraft {
  word: string;
  translation: string;
  example?: string;
}

export interface EnglishSessionDraft {
  sessionId: string;
  startedAt: string;
  turnCount: number;
  voiceTurns: number;
  topic: string;
  reviewedMistakes: string[];
  newMistakes: EnglishMistakeDraft[];
  newWords: EnglishWordDraft[];
  turns: EnglishDialogueTurn[];
}

export interface EnglishState {
  mode: 'idle' | 'calibrating' | 'practicing';
  updatedAt: string;
  session: EnglishSessionDraft | null;
}

export interface EnglishProfile {
  level: string;
  interests: string[];
  goals: string[];
  correctionStyle: string;
  starterTopic: string;
  summary: string;
  createdAt: string;
  updatedAt: string;
}

export interface EnglishMistakeItem {
  id: string;
  wrong: string;
  right: string;
  note?: string;
  count: number;
  createdAt: string;
  lastSeenAt: string;
  lastReviewedAt?: string;
  mastered: boolean;
}

export interface EnglishVocabItem {
  id: string;
  word: string;
  translation: string;
  example?: string;
  createdAt: string;
  lastReviewedAt?: string;
}

export interface EnglishSessionSummaryLog {
  sessionId: string;
  finishedAt: string;
  durationMinutes: number;
  turns: number;
  voiceTurns: number;
  xpExternalId: string;
  estimatedBaseXp: number;
  wordsLearned: string[];
}

export interface EnglishMemory {
  mistakes: EnglishMistakeItem[];
  vocabulary: EnglishVocabItem[];
  sessions: EnglishSessionSummaryLog[];
}

export interface EnglishChatBucket {
  english_state: EnglishState;
  english_profile: EnglishProfile | null;
  english_memory: EnglishMemory;
}

interface EnglishStoreFile {
  version: 1;
  chats: Record<string, EnglishChatBucket>;
}

export interface EnglishXpBridgeRecord {
  externalId: string;
  recordedAt: string;
  isoDate: string;
  kind: 'action';
  title: string;
  proofText: string;
  category: 'english';
  tags: string[];
  source: string;
  mediaType: 'voice' | 'text';
  hasVoiceOrVideo?: boolean;
  proofTierHint: 'video_voice_verified' | 'log_timer';
  minutes: number;
  baseXp: number;
}

export function resolveEnglishDataDir(): string {
  const override = (process.env.ENGLISH_TRAINER_DATA_DIR || '').trim();
  return override ? path.resolve(override) : DEFAULT_DATA_DIR;
}

export function resolveEnglishStorePath(): string {
  const override = (process.env.ENGLISH_TRAINER_STORE_PATH || '').trim();
  if (override) return path.resolve(override);
  return path.join(resolveEnglishDataDir(), 'english-trainer.json');
}

export function resolveFieldInboxPath(): string {
  const override = (process.env.FIELD_INBOX_PATH || '').trim();
  if (override) return path.resolve(override);
  return path.join(resolveEnglishDataDir(), 'field-inbox.jsonl');
}

function createEmptyBucket(): EnglishChatBucket {
  return {
    english_state: {
      mode: 'idle',
      updatedAt: new Date().toISOString(),
      session: null,
    },
    english_profile: null,
    english_memory: {
      mistakes: [],
      vocabulary: [],
      sessions: [],
    },
  };
}

function readStoreFile(): EnglishStoreFile {
  const filePath = resolveEnglishStorePath();
  if (!fs.existsSync(filePath)) {
    return { version: 1, chats: {} };
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<EnglishStoreFile>;
    if (parsed && typeof parsed === 'object' && parsed.chats && typeof parsed.chats === 'object') {
      return {
        version: 1,
        chats: parsed.chats as Record<string, EnglishChatBucket>,
      };
    }
  } catch (err) {
    console.warn('[english-storage] Failed to parse store, starting fresh:', err);
  }
  return { version: 1, chats: {} };
}

function writeStoreFile(store: EnglishStoreFile): void {
  const filePath = resolveEnglishStorePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(store, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function normalizeChatKey(chatId: string | number): string {
  const key = String(chatId ?? 'default').trim();
  return key || 'default';
}

export function getEnglishChatBucket(chatId: string | number): EnglishChatBucket {
  const store = readStoreFile();
  const key = normalizeChatKey(chatId);
  const existing = store.chats[key];
  if (!existing) {
    return createEmptyBucket();
  }
  return {
    english_state: existing.english_state ?? createEmptyBucket().english_state,
    english_profile: existing.english_profile ?? null,
    english_memory: {
      mistakes: Array.isArray(existing.english_memory?.mistakes)
        ? existing.english_memory.mistakes
        : [],
      vocabulary: Array.isArray(existing.english_memory?.vocabulary)
        ? existing.english_memory.vocabulary
        : [],
      sessions: Array.isArray(existing.english_memory?.sessions)
        ? existing.english_memory.sessions
        : [],
    },
  };
}

export function saveEnglishChatBucket(
  chatId: string | number,
  bucket: EnglishChatBucket
): EnglishChatBucket {
  const store = readStoreFile();
  const key = normalizeChatKey(chatId);

  const trimmedBucket: EnglishChatBucket = {
    english_state: {
      ...bucket.english_state,
      updatedAt: new Date().toISOString(),
      session: bucket.english_state.session
        ? {
            ...bucket.english_state.session,
            turns: bucket.english_state.session.turns.slice(-24),
            newMistakes: bucket.english_state.session.newMistakes.slice(-20),
            newWords: bucket.english_state.session.newWords.slice(-20),
          }
        : null,
    },
    english_profile: bucket.english_profile,
    english_memory: {
      mistakes: bucket.english_memory.mistakes.slice(-100),
      vocabulary: bucket.english_memory.vocabulary.slice(-200),
      sessions: bucket.english_memory.sessions.slice(-50),
    },
  };

  store.chats[key] = trimmedBucket;
  writeStoreFile(store);
  return trimmedBucket;
}

export function mergeMistakesIntoMemory(
  existing: EnglishMistakeItem[],
  incoming: EnglishMistakeDraft[]
): { mistakes: EnglishMistakeItem[]; addedCount: number } {
  const now = new Date().toISOString();
  const list = existing.map((m) => ({ ...m }));
  let addedCount = 0;

  for (const item of incoming) {
    const wrong = item.wrong.trim();
    const right = item.right.trim();
    if (!wrong || !right || wrong.toLowerCase() === right.toLowerCase()) continue;

    const normWrong = wrong.toLowerCase();
    const normRight = right.toLowerCase();
    const found = list.find(
      (m) => m.wrong.toLowerCase() === normWrong || m.right.toLowerCase() === normRight
    );
    if (found) {
      found.count += 1;
      found.lastSeenAt = now;
      found.mastered = false;
      if (item.note && item.note.trim()) {
        found.note = item.note.trim();
      }
    } else {
      list.push({
        id: `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        wrong: wrong.slice(0, 180),
        right: right.slice(0, 180),
        ...(item.note?.trim() ? { note: item.note.trim().slice(0, 200) } : {}),
        count: 1,
        createdAt: now,
        lastSeenAt: now,
        mastered: false,
      });
      addedCount += 1;
    }
  }

  return { mistakes: list.slice(-100), addedCount };
}

export function mergeVocabularyIntoMemory(
  existing: EnglishVocabItem[],
  incoming: EnglishWordDraft[]
): { vocabulary: EnglishVocabItem[]; addedCount: number } {
  const now = new Date().toISOString();
  const list = existing.map((v) => ({ ...v }));
  let addedCount = 0;

  for (const item of incoming) {
    const word = item.word.trim();
    const translation = item.translation.trim();
    if (!word || !translation) continue;

    const norm = word.toLowerCase();
    const found = list.find((v) => v.word.toLowerCase() === norm);
    if (found) {
      found.translation = translation.slice(0, 140);
      if (item.example?.trim()) {
        found.example = item.example.trim().slice(0, 220);
      }
    } else {
      list.push({
        id: `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        word: word.slice(0, 120),
        translation: translation.slice(0, 140),
        ...(item.example?.trim() ? { example: item.example.trim().slice(0, 220) } : {}),
        createdAt: now,
      });
      addedCount += 1;
    }
  }

  return { vocabulary: list.slice(-200), addedCount };
}

export function pickReviewItems(memory: EnglishMemory): {
  mistakes: EnglishMistakeItem[];
  words: EnglishVocabItem[];
} {
  const mistakes = [...memory.mistakes]
    .filter((m) => !m.mastered)
    .sort((a, b) => {
      const revA = a.lastReviewedAt ? Date.parse(a.lastReviewedAt) : 0;
      const revB = b.lastReviewedAt ? Date.parse(b.lastReviewedAt) : 0;
      if (revA !== revB) return revA - revB;
      return b.count - a.count;
    })
    .slice(0, 2);

  const words = [...memory.vocabulary]
    .sort((a, b) => {
      const revA = a.lastReviewedAt ? Date.parse(a.lastReviewedAt) : 0;
      const revB = b.lastReviewedAt ? Date.parse(b.lastReviewedAt) : 0;
      return revA - revB;
    })
    .slice(0, Math.max(0, 2 - mistakes.length));

  return { mistakes, words };
}

/**
 * Записывает завершённую тренировку английского в локальный буфер полевого контура
 * (data/field-inbox.jsonl) строго в контракте zhadnie-igry.field-bridge.v1.
 * Реальный расчёт XP, статов и антифарма выполняет движок «Жадных Игр» (fieldBridge.ts).
 */
export function appendEnglishXpToFieldInbox(record: EnglishXpBridgeRecord): {
  queued: boolean;
  inboxPath: string;
} {
  const inboxPath = resolveFieldInboxPath();
  fs.mkdirSync(path.dirname(inboxPath), { recursive: true });

  const existingIds = new Set<string>();
  if (fs.existsSync(inboxPath)) {
    const content = fs.readFileSync(inboxPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      try {
        const obj = JSON.parse(line) as Record<string, unknown>;
        const id = String(obj.externalId ?? obj.external_id ?? obj.id ?? '').trim();
        if (id) existingIds.add(id);
      } catch {
        // skip malformed line
      }
    }
  }

  if (existingIds.has(record.externalId)) {
    return { queued: false, inboxPath };
  }

  const line = JSON.stringify({
    ...record,
    _receivedAt: new Date().toISOString(),
  });
  fs.appendFileSync(inboxPath, `${line}\n`, 'utf8');
  return { queued: true, inboxPath };
}
