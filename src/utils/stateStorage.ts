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
const IDB_LATEST_GOOD_BACKUP_KEY = 'player_state_latest_good';
const IDB_BACKUP_STATE_KEY = 'player_state_prev_backup';
const IDB_SCHEMA_META_KEY = 'schema_meta';
const IDB_RECOVERY_RAW_KEY = 'recovery_raw';
const IDB_AVATAR_GLB_BLOB_KEY = 'avatar_3d_glb_blob_v1';

const EMERGENCY_MIRROR_KEY = 'greedy_games_rpg_os_emergency_mirror_v1';
const EMERGENCY_MIRROR_MAX_CHARS = 450_000;

const LEGACY_FOOD_LOG_MIRROR_KEY = 'rpg_os_food_log_v1';
const LEGACY_RECOVERY_KEY = `${STORAGE_KEY}_recovery`;
const LEGACY_FINANCE_FUNNEL_KEY = 'rpg_os_finance_funnel_weekly';

let cachedDbPromise: Promise<IDBDatabase | null> | null = null;
let memoryFallbackState: PlayerState | null = null;
let lastBackupSchemaVersion: number | null = null;
let activeWritePromise: Promise<StateWriteResult> | null = null;
let queuedWriteTask: { state: PlayerState; allowStarterReset: boolean } | null = null;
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
  blockedStarterOverwrite?: boolean;
  error?: string;
}

export interface LocalRecoverySnapshot {
  source: 'idb_primary' | 'idb_latest_good' | 'idb_prev_backup' | 'emergency_mirror';
  label: string;
  state: PlayerState;
}

function isValidPlayerStateObject(val: unknown): val is PlayerState {
  return Boolean(val && typeof val === 'object' && 'owner' in (val as Record<string, unknown>));
}

export function isLikelyEmptyDefaultState(st: Partial<PlayerState> | null | undefined): boolean {
  if (!st || typeof st !== 'object') return true;
  const xp = typeof st.totalXp === 'number' ? st.totalXp : 0;
  const foods = Array.isArray(st.foodLog) ? st.foodLog.length : 0;
  const events = Array.isArray(st.eventLog) ? st.eventLog.length : 0;
  const quickCount = Array.isArray(st.quickActionLog) ? st.quickActionLog.length : 0;
  const sleepLogs = st.sleepLogByDate ? Object.keys(st.sleepLogByDate).length : 0;
  const favs = Array.isArray(st.aiHqFavorites) ? st.aiHqFavorites.length : 0;
  const habitCheckins = Array.isArray(st.habits)
    ? st.habits.reduce(
        (s, h) => s + (Array.isArray(h.completedDates) ? h.completedDates.length : 0),
        0
      )
    : 0;
  const completedPillarsCount = st.dailyPillarsByDate
    ? Object.values(st.dailyPillarsByDate).reduce(
        (acc, dayMap) => acc + Object.values(dayMap ?? {}).filter(Boolean).length,
        0
      )
    : 0;

  return (
    xp <= 120 &&
    foods === 0 &&
    events <= 4 &&
    quickCount === 0 &&
    sleepLogs === 0 &&
    favs === 0 &&
    habitCheckins === 0 &&
    completedPillarsCount === 0
  );
}

/**
 * Strips heavy base64 images ONLY for the compact emergency fallback mirror in localStorage.
 * Main IndexedDB storage keeps full data untouched (no 5 MB limit).
 */
function buildCompactEmergencyMirror(state: PlayerState): PlayerState {
  return {
    ...state,
    foodLog: Array.isArray(state.foodLog)
      ? state.foodLog.map(({ photoDataUrl: _p, ...rest }) => rest)
      : [],
    inventory: Array.isArray(state.inventory)
      ? state.inventory.map(({ photoDataUrl: _p, ...rest }) => rest)
      : [],
    weightHistory: Array.isArray(state.weightHistory)
      ? state.weightHistory.map(({ photoDataUrl: _p, ...rest }) => rest)
      : [],
  };
}

function writeEmergencyMirrorSafely(state: PlayerState): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const compact = buildCompactEmergencyMirror(state);
    const json = JSON.stringify(compact);
    if (json.length <= EMERGENCY_MIRROR_MAX_CHARS) {
      localStorage.setItem(EMERGENCY_MIRROR_KEY, json);
    }
  } catch {
    // Emergency mirror is strictly best-effort; never interrupt IndexedDB saves
  }
}

export function readEmergencyMirrorSnapshot(): PlayerState | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(EMERGENCY_MIRROR_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return isValidPlayerStateObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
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

export async function readAllLocalRecoverySnapshots(): Promise<LocalRecoverySnapshot[]> {
  const snapshots: LocalRecoverySnapshot[] = [];
  const db = await openAppDatabase();
  if (db) {
    const [primary, latestGood, prevBackup] = await Promise.all([
      readKeyFromDb(db, IDB_PLAYER_STATE_KEY),
      readKeyFromDb(db, IDB_LATEST_GOOD_BACKUP_KEY),
      readKeyFromDb(db, IDB_BACKUP_STATE_KEY),
    ]);
    if (isValidPlayerStateObject(primary)) {
      snapshots.push({ source: 'idb_primary', label: 'IndexedDB (основная база)', state: primary });
    }
    if (isValidPlayerStateObject(latestGood)) {
      snapshots.push({
        source: 'idb_latest_good',
        label: 'IndexedDB (резервный снимок)',
        state: latestGood,
      });
    }
    if (isValidPlayerStateObject(prevBackup)) {
      snapshots.push({
        source: 'idb_prev_backup',
        label: 'IndexedDB (архив до обновления)',
        state: prevBackup,
      });
    }
  }

  const mirror = readEmergencyMirrorSnapshot();
  if (mirror) {
    snapshots.push({
      source: 'emergency_mirror',
      label: 'Аварийное текстовое зеркало',
      state: mirror,
    });
  }

  return snapshots;
}

export async function readPlayerStateFromIdb(): Promise<PlayerState | null> {
  const snapshots = await readAllLocalRecoverySnapshots();
  if (snapshots.length === 0) {
    return memoryFallbackState;
  }

  // Prefer the first non-empty snapshot so an accidental empty primary never shadows real user data
  const bestNonEmpty = snapshots.find((s) => !isLikelyEmptyDefaultState(s.state));
  const chosen = bestNonEmpty ?? snapshots[0];
  lastBackupSchemaVersion = typeof chosen.state.version === 'number' ? chosen.state.version : 1;
  memoryFallbackState = chosen.state;
  return chosen.state;
}

async function performSingleIdbWrite(
  state: PlayerState,
  allowStarterReset = false
): Promise<StateWriteResult> {
  memoryFallbackState = state;
  const db = await openAppDatabase();
  if (!db) {
    if (allowStarterReset || !isLikelyEmptyDefaultState(state)) {
      writeEmergencyMirrorSafely(state);
    }
    return {
      ok: true,
      backend: 'memory',
      error:
        'IndexedDB недоступна в текущем режиме браузера — прогресс удерживается в памяти вкладки и синхронизируется с Google Drive.',
    };
  }

  const nextVersion = typeof state.version === 'number' ? state.version : 1;
  const nextIsEmptyStarter = isLikelyEmptyDefaultState(state);

  // Guard: NEVER overwrite existing non-empty IndexedDB data with an empty default starter state
  // unless user explicitly confirmed a full reset.
  const existing = await readKeyFromDb(db, IDB_PLAYER_STATE_KEY);
  const existingValid = isValidPlayerStateObject(existing) ? existing : null;
  if (!allowStarterReset && nextIsEmptyStarter && existingValid && !isLikelyEmptyDefaultState(existingValid)) {
    return {
      ok: false,
      backend: 'indexeddb',
      blockedStarterOverwrite: true,
      error: 'Защита данных: пустое стартовое состояние не перезаписало существующий прогресс в IndexedDB.',
    };
  }

  const shouldRotateBackup =
    existingValid !== null &&
    (lastBackupSchemaVersion === null || lastBackupSchemaVersion !== nextVersion);

  return new Promise<StateWriteResult>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      if (shouldRotateBackup && existingValid) {
        store.put(existingValid, IDB_BACKUP_STATE_KEY);
      }
      store.put(state, IDB_PLAYER_STATE_KEY);
      if (!nextIsEmptyStarter || allowStarterReset) {
        store.put(state, IDB_LATEST_GOOD_BACKUP_KEY);
      }
      store.put(
        { schemaVersion: nextVersion, updatedAt: new Date().toISOString() },
        IDB_SCHEMA_META_KEY
      );
      tx.oncomplete = () => {
        lastBackupSchemaVersion = nextVersion;
        if (!nextIsEmptyStarter || allowStarterReset) {
          writeEmergencyMirrorSafely(state);
        }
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
export function writePlayerStateToIdb(
  state: PlayerState,
  options?: { allowStarterReset?: boolean }
): Promise<StateWriteResult> {
  const allowStarterReset = Boolean(options?.allowStarterReset);
  memoryFallbackState = state;

  if (!activeWritePromise) {
    activeWritePromise = (async () => {
      let currentTarget = { state, allowStarterReset };
      let lastResult: StateWriteResult = { ok: true, backend: 'indexeddb' };
      while (true) {
        lastResult = await performSingleIdbWrite(
          currentTarget.state,
          currentTarget.allowStarterReset
        );
        if (queuedWriteTask) {
          currentTarget = queuedWriteTask;
          queuedWriteTask = null;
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

  queuedWriteTask = { state, allowStarterReset };
  return new Promise<StateWriteResult>((resolve) => {
    queuedWaiters.push(resolve);
  });
}

/**
 * Best-effort immediate write kick on pagehide / visibilitychange(hidden).
 */
export function flushPendingIdbWrite(latestState?: PlayerState): void {
  const target = latestState ?? queuedWriteTask?.state ?? memoryFallbackState;
  if (!target) return;
  if (!isLikelyEmptyDefaultState(target)) {
    writeEmergencyMirrorSafely(target);
  }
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

export interface StoredAvatarGlbRecord {
  name: string;
  size: number;
  updatedAt: string;
  buffer: ArrayBuffer;
}

/**
 * Stores the binary .glb model separately from player_state JSON so large meshes
 * survive reloads in IndexedDB without bloating localStorage or JSON Drive sync.
 */
export async function saveAvatarGlbToIdb(
  buffer: ArrayBuffer,
  name: string
): Promise<boolean> {
  const db = await openAppDatabase();
  if (!db) return false;
  const record: StoredAvatarGlbRecord = {
    name,
    size: buffer.byteLength,
    updatedAt: new Date().toISOString(),
    buffer,
  };
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(record, IDB_AVATAR_GLB_BLOB_KEY);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function readAvatarGlbFromIdb(): Promise<StoredAvatarGlbRecord | null> {
  const db = await openAppDatabase();
  if (!db) return null;
  const raw = await readKeyFromDb(db, IDB_AVATAR_GLB_BLOB_KEY);
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Partial<StoredAvatarGlbRecord>;
  if (rec.buffer instanceof ArrayBuffer && rec.buffer.byteLength > 0) {
    return {
      name: typeof rec.name === 'string' && rec.name ? rec.name : 'avatar.glb',
      size: typeof rec.size === 'number' ? rec.size : rec.buffer.byteLength,
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : '',
      buffer: rec.buffer,
    };
  }
  return null;
}

export async function clearAvatarGlbFromIdb(): Promise<void> {
  const db = await openAppDatabase();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(IDB_AVATAR_GLB_BLOB_KEY);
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
