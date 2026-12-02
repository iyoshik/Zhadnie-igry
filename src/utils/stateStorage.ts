import type {
  EveningReviewSummary,
  FinanceWeeklyFunnelState,
  FoodEntry,
  MediaPermissionsState,
  PlayerState,
  SleepLogEntry,
} from '../types/rpg';
import { STORAGE_KEY } from '../data/initialState';
import {
  DAILY_PILLARS,
  PILLARS_CUSTOM_TASKS_KEY,
  type MainStepState,
} from './pillarsCalendar';
import { MEDIA_PERMISSIONS_STORAGE_KEY } from './habitsAndBlindSpots';

const IDB_NAME = 'greedy_games_rpg_os_db';
const IDB_VERSION = 2;
const IDB_STORE = 'kv';
const IDB_PLAYER_STATE_KEY = 'player_state';
const IDB_BACKUP_STATE_KEY = 'player_state_prev_backup';
const IDB_SCHEMA_META_KEY = 'schema_meta';
const IDB_RECOVERY_RAW_KEY = 'recovery_raw';

const LEGACY_FOOD_LOG_MIRROR_KEY = 'rpg_os_food_log_v1';
const LEGACY_RECOVERY_KEY = `${STORAGE_KEY}_recovery`;
const LEGACY_FINANCE_FUNNEL_KEY = 'rpg_os_finance_funnel_weekly';

let cachedDbPromise: Promise<IDBDatabase | null> | null = null;
let memoryFallbackState: PlayerState | null = null;
let lastBackupSchemaVersion: number | null = null;
let activeWritePromise: Promise<StateWriteResult> | null = null;
let queuedWriteState: PlayerState | null = null;
let queuedWaiters: Array<(res: StateWriteResult) => void> = [];

function isIndexedDbSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openAppDatabase(): Promise<IDBDatabase | null> {
  if (!isIndexedDbSupported()) {
    return Promise.resolve(null);
  }
  if (cachedDbPromise) {
    return cachedDbPromise;
  }

  cachedDbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          cachedDbPromise = null;
        };
        db.onversionchange = () => {
          db.close();
          cachedDbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        cachedDbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        resolve(null);
      };
    } catch {
      cachedDbPromise = null;
      resolve(null);
    }
  });

  return cachedDbPromise;
}

export interface StateWriteResult {
  ok: boolean;
  backend: 'indexeddb' | 'memory';
  error?: string;
}

function isValidPlayerStateObject(val: unknown): val is PlayerState {
  return Boolean(val && typeof val === 'object' && 'owner' in (val as Record<string, unknown>));
}

function readKeyFromDb(db: IDBDatabase, key: string): Promise<unknown> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readPlayerStateFromIdb(): Promise<PlayerState | null> {
  const db = await openAppDatabase();
  if (!db) {
    return memoryFallbackState;
  }

  const primary = await readKeyFromDb(db, IDB_PLAYER_STATE_KEY);
  if (isValidPlayerStateObject(primary)) {
    lastBackupSchemaVersion = typeof primary.version === 'number' ? primary.version : 1;
    memoryFallbackState = primary;
    return primary;
  }

  // Fallback to automatic pre-upgrade backup slot inside IndexedDB if primary key is missing/corrupt
  const backup = await readKeyFromDb(db, IDB_BACKUP_STATE_KEY);
  if (isValidPlayerStateObject(backup)) {
    lastBackupSchemaVersion = typeof backup.version === 'number' ? backup.version : 1;
    memoryFallbackState = backup;
    return backup;
  }

  return memoryFallbackState;
}

async function performSingleIdbWrite(state: PlayerState): Promise<StateWriteResult> {
  memoryFallbackState = state;
  const db = await openAppDatabase();
  if (!db) {
    return {
      ok: true,
      backend: 'memory',
      error:
        'IndexedDB недоступна в текущем режиме браузера — прогресс удерживается в памяти вкладки и синхронизируется с Google Drive.',
    };
  }

  const nextVersion = typeof state.version === 'number' ? state.version : 1;
  const shouldRotateBackup =
    lastBackupSchemaVersion === null || lastBackupSchemaVersion !== nextVersion;

  let prevSnapshotForBackup: PlayerState | null = null;
  if (shouldRotateBackup) {
    const existing = await readKeyFromDb(db, IDB_PLAYER_STATE_KEY);
    if (isValidPlayerStateObject(existing)) {
      prevSnapshotForBackup = existing;
    }
  }

  return new Promise<StateWriteResult>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      if (prevSnapshotForBackup) {
        store.put(prevSnapshotForBackup, IDB_BACKUP_STATE_KEY);
      }
      store.put(state, IDB_PLAYER_STATE_KEY);
      store.put(
        { schemaVersion: nextVersion, updatedAt: new Date().toISOString() },
        IDB_SCHEMA_META_KEY
      );
      tx.oncomplete = () => {
        lastBackupSchemaVersion = nextVersion;
        resolve({ ok: true, backend: 'indexeddb' });
      };
      tx.onerror = () =>
        resolve({
          ok: false,
          backend: 'memory',
          error: 'Не удалось записать состояние в IndexedDB — прогресс сохранён в памяти текущей вкладки.',
        });
      tx.onabort = () =>
        resolve({
          ok: false,
          backend: 'memory',
          error: 'Запись в IndexedDB прервана — прогресс сохранён в памяти текущей вкладки.',
        });
    } catch {
      resolve({
        ok: false,
        backend: 'memory',
        error: 'Ошибка доступа к IndexedDB — прогресс сохранён в памяти текущей вкладки.',
      });
    }
  });
}

/**
 * Serialized latest-wins IndexedDB write queue:
 * guarantees concurrent React updates can never race or let an older snapshot overwrite a newer one.
 */
export function writePlayerStateToIdb(state: PlayerState): Promise<StateWriteResult> {
  memoryFallbackState = state;

  if (!activeWritePromise) {
    activeWritePromise = (async () => {
      let currentTarget: PlayerState = state;
      let lastResult: StateWriteResult = { ok: true, backend: 'indexeddb' };
      while (true) {
        lastResult = await performSingleIdbWrite(currentTarget);
        if (queuedWriteState) {
          currentTarget = queuedWriteState;
          queuedWriteState = null;
          continue;
        }
        break;
      }
      const waiters = queuedWaiters;
      queuedWaiters = [];
      activeWritePromise = null;
      for (const resolveWaiter of waiters) {
        resolveWaiter(lastResult);
      }
      return lastResult;
    })();
    return activeWritePromise;
  }

  queuedWriteState = state;
  return new Promise<StateWriteResult>((resolve) => {
    queuedWaiters.push(resolve);
  });
}

/**
 * Best-effort immediate write kick on pagehide / visibilitychange(hidden).
 */
export function flushPendingIdbWrite(latestState?: PlayerState): void {
  const target = latestState ?? queuedWriteState ?? memoryFallbackState;
  if (!target) return;
  void writePlayerStateToIdb(target);
}

export async function saveCorruptRecoveryRawToIdb(raw: string): Promise<void> {
  const db = await openAppDatabase();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(raw, IDB_RECOVERY_RAW_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

// ---------- One-Time Legacy localStorage Migration & Cleanup ----------

export interface LegacyLocalStorageSnapshot {
  hadLegacyData: boolean;
  parsedState: Partial<PlayerState> | null;
  corruptRaw?: string;
  pillarsByDate: Record<string, Record<string, boolean>>;
  sleepByDate: Record<string, number>;
  sleepLogByDate: Record<string, SleepLogEntry>;
  mainStepByDate: Record<string, MainStepState>;
  customPillarTasks: Record<string, string>;
  eveningReviewByDate: Record<string, EveningReviewSummary>;
  financeWeeklyFunnel?: FinanceWeeklyFunnelState;
  foodLogMirror: FoodEntry[];
  mediaPermissions?: MediaPermissionsState;
}

function safeReadLocalStorageItem(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

export function readLegacyLocalStorageSnapshot(): LegacyLocalStorageSnapshot {
  const snapshot: LegacyLocalStorageSnapshot = {
    hadLegacyData: false,
    parsedState: null,
    pillarsByDate: {},
    sleepByDate: {},
    sleepLogByDate: {},
    mainStepByDate: {},
    customPillarTasks: {},
    eveningReviewByDate: {},
    foodLogMirror: [],
  };

  if (typeof localStorage === 'undefined') {
    return snapshot;
  }

  // 1. Main legacy state key
  const mainRaw = safeReadLocalStorageItem(STORAGE_KEY);
  if (mainRaw && mainRaw.trim().length > 0) {
    snapshot.hadLegacyData = true;
    try {
      const parsed = JSON.parse(mainRaw) as Partial<PlayerState>;
      if (parsed && typeof parsed === 'object') {
        snapshot.parsedState = parsed;
      } else {
        snapshot.corruptRaw = mainRaw;
      }
    } catch {
      snapshot.corruptRaw = mainRaw;
    }
  }

  // 2. Scan legacy per-day / split keys
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k) keys.push(k);
    }

    for (const key of keys) {
      if (key === LEGACY_FOOD_LOG_MIRROR_KEY) {
        const raw = safeReadLocalStorageItem(key);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed) && parsed.length > 0) {
            snapshot.hadLegacyData = true;
            snapshot.foodLogMirror = parsed.filter((f): f is FoodEntry =>
              Boolean(f && typeof f === 'object' && typeof (f as FoodEntry).name === 'string')
            );
          }
        } catch {
          // Ignore malformed legacy entry
        }
        continue;
      }

      if (key === PILLARS_CUSTOM_TASKS_KEY) {
        const raw = safeReadLocalStorageItem(key);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          if (parsed && typeof parsed === 'object') {
            for (const p of DAILY_PILLARS) {
              const v = parsed[p.id];
              if (typeof v === 'string' && v.trim()) {
                snapshot.customPillarTasks[p.id] = v.trim();
                snapshot.hadLegacyData = true;
              }
            }
          }
        } catch {
          // Ignore
        }
        continue;
      }

      if (key === LEGACY_FINANCE_FUNNEL_KEY) {
        const raw = safeReadLocalStorageItem(key);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as Partial<FinanceWeeklyFunnelState>;
          if (parsed && typeof parsed.weekStart === 'string') {
            snapshot.hadLegacyData = true;
            snapshot.financeWeeklyFunnel = {
              weekStart: parsed.weekStart,
              touches: typeof parsed.touches === 'number' ? Math.max(0, parsed.touches) : 0,
              demos: typeof parsed.demos === 'number' ? Math.max(0, parsed.demos) : 0,
              entries: Array.isArray(parsed.entries) ? parsed.entries.slice(0, 12) : [],
            };
          }
        } catch {
          // Ignore
        }
        continue;
      }

      if (key === MEDIA_PERMISSIONS_STORAGE_KEY) {
        const raw = safeReadLocalStorageItem(key);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as Partial<MediaPermissionsState>;
          if (parsed && typeof parsed === 'object') {
            snapshot.hadLegacyData = true;
            snapshot.mediaPermissions = {
              cameraConfirmed: Boolean(parsed.cameraConfirmed),
              micConfirmed: Boolean(parsed.micConfirmed),
              cameraConfirmedAt:
                typeof parsed.cameraConfirmedAt === 'string' ? parsed.cameraConfirmedAt : undefined,
              micConfirmedAt:
                typeof parsed.micConfirmedAt === 'string' ? parsed.micConfirmedAt : undefined,
            };
          }
        } catch {
          // Ignore
        }
        continue;
      }

      if (key.startsWith('rpg_os_pillars_') && key !== PILLARS_CUSTOM_TASKS_KEY) {
        const dk = key.slice('rpg_os_pillars_'.length);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dk)) continue;
        const raw = safeReadLocalStorageItem(key);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          if (parsed && typeof parsed === 'object') {
            const map: Record<string, boolean> = {};
            for (const p of DAILY_PILLARS) {
              if (parsed[p.id]) map[p.id] = true;
            }
            if (Object.keys(map).length > 0) {
              snapshot.pillarsByDate[dk] = map;
              snapshot.hadLegacyData = true;
            }
          }
        } catch {
          // Ignore
        }
        continue;
      }

      if (key.startsWith('rpg_os_sleep_log_')) {
        const dk = key.slice('rpg_os_sleep_log_'.length);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dk)) continue;
        const raw = safeReadLocalStorageItem(key);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as Partial<SleepLogEntry>;
          if (
            parsed &&
            typeof parsed.bedtime === 'string' &&
            typeof parsed.wakeTime === 'string' &&
            typeof parsed.hours === 'number' &&
            parsed.hours > 0
          ) {
            snapshot.sleepLogByDate[dk] = {
              bedtime: parsed.bedtime,
              wakeTime: parsed.wakeTime,
              hours: Number(parsed.hours.toFixed(1)),
            };
            snapshot.sleepByDate[dk] = Number(parsed.hours.toFixed(1));
            snapshot.hadLegacyData = true;
          }
        } catch {
          // Ignore
        }
        continue;
      }

      if (key.startsWith('rpg_os_sleep_')) {
        const dk = key.slice('rpg_os_sleep_'.length);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dk)) continue;
        const raw = safeReadLocalStorageItem(key);
        const num = raw ? Number(raw) : NaN;
        if (Number.isFinite(num) && num > 0 && num <= 16) {
          snapshot.sleepByDate[dk] = Number(num.toFixed(1));
          snapshot.hadLegacyData = true;
        }
        continue;
      }

      if (key.startsWith('rpg_os_main_step_')) {
        const dk = key.slice('rpg_os_main_step_'.length);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dk)) continue;
        const raw = safeReadLocalStorageItem(key);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as Partial<MainStepState>;
          if (parsed && typeof parsed.text === 'string' && parsed.text.trim()) {
            snapshot.mainStepByDate[dk] = {
              text: parsed.text.trim(),
              completed: Boolean(parsed.completed),
              ...(typeof parsed.artifactUrl === 'string' && parsed.artifactUrl.trim()
                ? { artifactUrl: parsed.artifactUrl.trim() }
                : {}),
            };
            snapshot.hadLegacyData = true;
          }
        } catch {
          // Ignore
        }
        continue;
      }

      if (key.startsWith('rpg_os_evening_review_')) {
        const dk = key.slice('rpg_os_evening_review_'.length);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dk)) continue;
        const raw = safeReadLocalStorageItem(key);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as Partial<EveningReviewSummary>;
          if (parsed && typeof parsed.moved === 'string' && typeof parsed.tomorrowStep === 'string') {
            snapshot.eveningReviewByDate[dk] = {
              moved: parsed.moved,
              trigger: typeof parsed.trigger === 'string' ? parsed.trigger : '',
              tomorrowStep: parsed.tomorrowStep,
              tomorrowDateKey:
                typeof parsed.tomorrowDateKey === 'string' ? parsed.tomorrowDateKey : '',
            };
            snapshot.hadLegacyData = true;
          }
        } catch {
          // Ignore
        }
      }
    }
  } catch {
    // Ignore restricted storage iteration
  }

  return snapshot;
}

/**
 * Removes migrated user-data keys from localStorage once safely persisted in IndexedDB,
 * freeing the 5 MB localStorage quota completely. Small UI/Drive metadata keys remain intact.
 */
export function cleanupLegacyLocalStorageStateKeys(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k) continue;
      const isUserStateKey =
        k === STORAGE_KEY ||
        k === LEGACY_RECOVERY_KEY ||
        k === LEGACY_FOOD_LOG_MIRROR_KEY ||
        k === PILLARS_CUSTOM_TASKS_KEY ||
        k === LEGACY_FINANCE_FUNNEL_KEY ||
        k === MEDIA_PERMISSIONS_STORAGE_KEY ||
        /^rpg_os_pillars_\d{4}-\d{2}-\d{2}$/.test(k) ||
        /^rpg_os_sleep_\d{4}-\d{2}-\d{2}$/.test(k) ||
        /^rpg_os_sleep_log_\d{4}-\d{2}-\d{2}$/.test(k) ||
        /^rpg_os_main_step_\d{4}-\d{2}-\d{2}$/.test(k) ||
        /^rpg_os_evening_review_\d{4}-\d{2}-\d{2}$/.test(k);
      if (isUserStateKey) {
        keysToRemove.push(k);
      }
    }
    for (const key of keysToRemove) {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore restricted storage cleanup errors
  }
}
