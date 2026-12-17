import type {
  EveningReviewSummary,
  FinanceWeeklyFunnelState,
  FoodEntry,
  MediaPermissionsState,
  PlayerState,
  QuarantineRecord,
  SleepLogEntry,
} from '../types/rpg';
import { STORAGE_KEY } from '../data/initialState';
import {
  DAILY_PILLARS,
  PILLARS_CUSTOM_TASKS_KEY,
  type MainStepState,
} from './pillarsCalendar';
import { MEDIA_PERMISSIONS_STORAGE_KEY } from './habitsAndBlindSpots';
import {
  appendQuarantineRecords,
  clearQuarantineLocalMirror,
  createQuarantineRecord,
  inspectSerializedStatePayload,
  PLAYER_STATE_SCHEMA_VERSION,
  readQuarantineFromLocalMirror,
  saveQuarantineToLocalMirror,
} from './storageGuard';

const IDB_NAME = 'greedy_games_rpg_os_db';
const IDB_VERSION = 2;
const IDB_STORE = 'kv';
const IDB_PLAYER_STATE_KEY = 'player_state';
const IDB_LATEST_GOOD_BACKUP_KEY = 'player_state_latest_good';
const IDB_BACKUP_STATE_KEY = 'player_state_prev_backup';
const IDB_DAILY_BACKUP_PREFIX = 'player_state_daily_';
const IDB_MAX_DAILY_BACKUPS = 7;
const IDB_DAILY_REFRESH_EVERY_N_WRITES = 10;
const IDB_SCHEMA_META_KEY = 'schema_meta';
const IDB_RECOVERY_RAW_KEY = 'recovery_raw';
const IDB_QUARANTINE_KEY = 'quarantine_records_v1';
const IDB_AVATAR_GLB_BLOB_KEY = 'avatar_3d_glb_blob_v1';

const EMERGENCY_MIRROR_KEY = 'greedy_games_rpg_os_emergency_mirror_v1';
const EMERGENCY_MIRROR_MAX_CHARS = 1_200_000;
const DEV_LAST_GOOD_STATE_KEY = 'dev_last_good_state';

const LEGACY_FOOD_LOG_MIRROR_KEY = 'rpg_os_food_log_v1';
const LEGACY_RECOVERY_KEY = `${STORAGE_KEY}_recovery`;
const LEGACY_FINANCE_FUNNEL_KEY = 'rpg_os_finance_funnel_weekly';

let cachedDbPromise: Promise<IDBDatabase | null> | null = null;
let memoryFallbackState: PlayerState | null = null;
let lastBackupSchemaVersion: number | null = null;
let activeWritePromise: Promise<StateWriteResult> | null = null;
let queuedWriteTask: {
  state: PlayerState;
  allowStarterReset: boolean;
  bypassHydrationLock: boolean;
} | null = null;
let queuedWaiters: Array<(res: StateWriteResult) => void> = [];

let hydrationComplete = false;
let deferredPreHydrationState: PlayerState | null = null;
let persistentStorageGranted: boolean | null = null;
let lastDailyBackupDateKey: string | null = null;
let successfulWritesSinceDailyBackup = 0;

function getLocalTodayKeyForBackup(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isDevRuntime(): boolean {
  try {
    return Boolean(import.meta.env?.DEV);
  } catch {
    return false;
  }
}

export function isHydrationComplete(): boolean {
  return hydrationComplete;
}

export function resetHydrationLockForBoot(): void {
  hydrationComplete = false;
  deferredPreHydrationState = null;
  resetCachedDbConnection();
}

export function markHydrationComplete(options?: { flushDeferred?: boolean }): void {
  hydrationComplete = true;
  const pending = deferredPreHydrationState;
  deferredPreHydrationState = null;
  if (options?.flushDeferred && pending && !isLikelyEmptyDefaultState(pending)) {
    void writePlayerStateToIdb(pending);
  }
}

export function getPersistentStorageCachedStatus(): 'granted' | 'denied' | 'unknown' {
  if (persistentStorageGranted === true) return 'granted';
  if (persistentStorageGranted === false) return 'denied';
  return 'unknown';
}

export async function requestPersistentStorage(): Promise<'granted' | 'denied' | 'unsupported'> {
  if (persistentStorageGranted === true) {
    return 'granted';
  }
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.persist !== 'function'
  ) {
    return 'unsupported';
  }
  try {
    const already =
      typeof navigator.storage.persisted === 'function'
        ? await navigator.storage.persisted()
        : false;
    if (already) {
      persistentStorageGranted = true;
      return 'granted';
    }
    const granted = await navigator.storage.persist();
    persistentStorageGranted = granted;
    console.info('[Storage] Persistent storage:', granted ? 'granted' : 'denied');
    return granted ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

function resetCachedDbConnection(dbToClose?: IDBDatabase | null): void {
  cachedDbPromise = null;
  if (dbToClose) {
    try {
      dbToClose.close();
    } catch {
      // Ignore close errors on already-terminated Safari/WebKit IDB handles
    }
  }
}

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
        cachedDbPromise = null;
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
  blockedByHydrationLock?: boolean;
  error?: string;
}

export interface LocalRecoverySnapshot {
  source:
    | 'idb_primary'
    | 'idb_latest_good'
    | 'idb_prev_backup'
    | 'idb_daily_backup'
    | 'emergency_mirror'
    | 'dev_last_good';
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
  const sleepHoursCount = st.sleepByDate ? Object.keys(st.sleepByDate).length : 0;
  const hasManualSleep =
    typeof st.sleepManuallySetAt === 'string' && st.sleepManuallySetAt.trim().length > 0;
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
  const completedMainSteps = st.mainStepByDate
    ? Object.values(st.mainStepByDate).filter((m) => Boolean(m && (m.completed || m.artifactUrl)))
        .length
    : 0;
  const completedQuestsCount = Array.isArray(st.quests)
    ? st.quests.filter((q) => Boolean(q?.completedToday || (q?.completedCount ?? 0) > 0)).length
    : 0;
  const workoutsCount = Array.isArray(st.workoutHistory) ? st.workoutHistory.length : 0;
  const thoughtsCount = Array.isArray(st.thoughts) ? st.thoughts.length : 0;
  const streakDays = typeof st.streakDays === 'number' ? st.streakDays : 0;

  return (
    xp <= 120 &&
    foods === 0 &&
    events <= 4 &&
    quickCount === 0 &&
    sleepLogs === 0 &&
    sleepHoursCount === 0 &&
    !hasManualSleep &&
    favs === 0 &&
    habitCheckins === 0 &&
    completedPillarsCount === 0 &&
    completedMainSteps === 0 &&
    completedQuestsCount === 0 &&
    workoutsCount === 0 &&
    thoughtsCount === 0 &&
    streakDays === 0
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

function serializeCompactMirrorJson(state: PlayerState): string | null {
  const compact = buildCompactEmergencyMirror(state);
  const fullJson = JSON.stringify(compact);
  if (fullJson.length <= EMERGENCY_MIRROR_MAX_CHARS) {
    return fullJson;
  }
  const recentEvents = Array.isArray(compact.eventLog) ? compact.eventLog.slice(0, 80) : [];
  const recentEventIds = new Set(recentEvents.map((ev) => ev?.id).filter(Boolean));
  const preservedDayAdvances = Array.isArray(compact.eventLog)
    ? compact.eventLog
        .filter(
          (ev) =>
            ev &&
            typeof ev.actionKey === 'string' &&
            ev.actionKey.startsWith('day_advance:') &&
            !recentEventIds.has(ev.id)
        )
        .slice(0, 14)
    : [];
  const trimmed: PlayerState = {
    ...compact,
    eventLog: [...recentEvents, ...preservedDayAdvances],
    aiHqFavorites: Array.isArray(compact.aiHqFavorites) ? compact.aiHqFavorites.slice(0, 20) : undefined,
    quickActionLog: Array.isArray(compact.quickActionLog) ? compact.quickActionLog.slice(0, 50) : [],
    quarantine: Array.isArray(compact.quarantine)
      ? compact.quarantine.slice(0, 15).map((q) => ({
          ...q,
          rawPayload:
            typeof q.rawPayload === 'string' && q.rawPayload.length > 1000
              ? `${q.rawPayload.slice(0, 1000)}...[truncated]`
              : q.rawPayload,
        }))
      : undefined,
    flowStudio: compact.flowStudio
      ? {
          ...compact.flowStudio,
          runs: Array.isArray(compact.flowStudio.runs) ? compact.flowStudio.runs.slice(0, 30) : [],
        }
      : undefined,
    lastOutcomeCard: null,
  };
  const trimmedJson = JSON.stringify(trimmed);
  return trimmedJson.length <= EMERGENCY_MIRROR_MAX_CHARS ? trimmedJson : null;
}

export function writeEmergencyMirrorSync(state: PlayerState): void {
  writeEmergencyMirrorSafely(state);
}

function writeEmergencyMirrorSafely(state: PlayerState): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const json = serializeCompactMirrorJson(state);
    if (json) {
      localStorage.setItem(EMERGENCY_MIRROR_KEY, json);
    }
  } catch {
    // Emergency mirror is strictly best-effort; never interrupt IndexedDB saves
  }
}

export function writeDevLastGoodState(state: PlayerState): boolean {
  if (!isDevRuntime() || typeof localStorage === 'undefined') return false;
  if (isLikelyEmptyDefaultState(state)) return false;
  try {
    const json = serializeCompactMirrorJson(state);
    if (!json) return false;
    localStorage.setItem(DEV_LAST_GOOD_STATE_KEY, json);
    return true;
  } catch {
    return false;
  }
}

export function readDevLastGoodState(): PlayerState | null {
  if (!isDevRuntime() || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(DEV_LAST_GOOD_STATE_KEY);
    const inspection = inspectSerializedStatePayload(raw);
    if (inspection.kind === 'valid_state' && isValidPlayerStateObject(inspection.parsed)) {
      return inspection.parsed;
    }
    if (inspection.kind === 'corrupted_json' || inspection.kind === 'incompatible_schema') {
      saveQuarantineToLocalMirror(
        createQuarantineRecord({
          source: DEV_LAST_GOOD_STATE_KEY,
          category: inspection.kind === 'corrupted_json' ? 'corrupted_storage' : 'incompatible_schema',
          reason: inspection.reason ?? 'Повреждённый dev-бэкап в localStorage',
          rawPayload: inspection.rawPayload ?? String(raw ?? ''),
        })
      );
    }
    return null;
  } catch {
    return null;
  }
}

export function readEmergencyMirrorSnapshot(): PlayerState | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(EMERGENCY_MIRROR_KEY);
    const inspection = inspectSerializedStatePayload(raw);
    if (inspection.kind === 'valid_state' && isValidPlayerStateObject(inspection.parsed)) {
      return inspection.parsed;
    }
    if (inspection.kind === 'corrupted_json' || inspection.kind === 'incompatible_schema') {
      saveQuarantineToLocalMirror(
        createQuarantineRecord({
          source: EMERGENCY_MIRROR_KEY,
          category: inspection.kind === 'corrupted_json' ? 'corrupted_storage' : 'incompatible_schema',
          reason: inspection.reason ?? 'Повреждённое аварийное зеркало в localStorage',
          rawPayload: inspection.rawPayload ?? String(raw ?? ''),
        })
      );
    }
    return null;
  } catch {
    return null;
  }
}

function readKeyFromDbDetailed(
  db: IDBDatabase,
  key: string
): Promise<{ ok: boolean; value: unknown }> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve({ ok: true, value: req.result });
      req.onerror = () => {
        resetCachedDbConnection(db);
        resolve({ ok: false, value: null });
      };
      tx.onabort = () => {
        resetCachedDbConnection(db);
        resolve({ ok: false, value: null });
      };
    } catch {
      resetCachedDbConnection(db);
      resolve({ ok: false, value: null });
    }
  });
}

function readKeyFromDb(db: IDBDatabase, key: string): Promise<unknown> {
  return readKeyFromDbDetailed(db, key).then((res) => res.value);
}

function listDailyBackupKeysFromDb(db: IDBDatabase): Promise<string[]> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.getAllKeys();
      req.onsuccess = () => {
        const keys = Array.isArray(req.result)
          ? req.result
              .filter(
                (k): k is string =>
                  typeof k === 'string' &&
                  k.startsWith(IDB_DAILY_BACKUP_PREFIX) &&
                  /^\d{4}-\d{2}-\d{2}$/.test(k.slice(IDB_DAILY_BACKUP_PREFIX.length))
              )
              .sort()
              .reverse()
          : [];
        resolve(keys);
      };
      req.onerror = () => {
        resetCachedDbConnection(db);
        resolve([]);
      };
      tx.onabort = () => {
        resetCachedDbConnection(db);
        resolve([]);
      };
    } catch {
      resetCachedDbConnection(db);
      resolve([]);
    }
  });
}

function pruneOldDailyBackups(db: IDBDatabase): void {
  void listDailyBackupKeysFromDb(db).then((keys) => {
    if (keys.length <= IDB_MAX_DAILY_BACKUPS) return;
    const staleKeys = keys.slice(IDB_MAX_DAILY_BACKUPS);
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      for (const staleKey of staleKeys) {
        store.delete(staleKey);
      }
    } catch {
      // Non-critical housekeeping
    }
  });
}

function getSnapshotSavedAtMs(state: PlayerState): number {
  if (typeof state.lastSavedAt !== 'string' || !state.lastSavedAt) return 0;
  const ms = Date.parse(state.lastSavedAt);
  return Number.isFinite(ms) ? ms : 0;
}

const SNAPSHOT_SOURCE_RANK: Record<LocalRecoverySnapshot['source'], number> = {
  idb_primary: 0,
  emergency_mirror: 1,
  idb_latest_good: 2,
  dev_last_good: 3,
  idb_daily_backup: 4,
  idb_prev_backup: 5,
};

export async function readAllLocalRecoverySnapshots(): Promise<LocalRecoverySnapshot[]> {
  const snapshots: LocalRecoverySnapshot[] = [];
  let db = await openAppDatabase();
  if (db) {
    let primaryRes = await readKeyFromDbDetailed(db, IDB_PLAYER_STATE_KEY);
    if (!primaryRes.ok) {
      // Retry once after resetting stale/closed Safari IDB handle
      resetCachedDbConnection(db);
      db = await openAppDatabase();
      if (db) {
        primaryRes = await readKeyFromDbDetailed(db, IDB_PLAYER_STATE_KEY);
      }
    }
    if (db) {
      const [latestGood, prevBackup, dailyKeys] = await Promise.all([
        readKeyFromDb(db, IDB_LATEST_GOOD_BACKUP_KEY),
        readKeyFromDb(db, IDB_BACKUP_STATE_KEY),
        listDailyBackupKeysFromDb(db),
      ]);
      if (isValidPlayerStateObject(primaryRes.value)) {
        snapshots.push({
          source: 'idb_primary',
          label: 'IndexedDB (основная база)',
          state: primaryRes.value,
        });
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
      const recentDailyKeys = dailyKeys.slice(0, 2);
      if (recentDailyKeys.length > 0) {
        const dailyValues = await Promise.all(recentDailyKeys.map((k) => readKeyFromDb(db!, k)));
        dailyValues.forEach((val, idx) => {
          if (isValidPlayerStateObject(val)) {
            const dk = recentDailyKeys[idx].slice(IDB_DAILY_BACKUP_PREFIX.length);
            snapshots.push({
              source: 'idb_daily_backup',
              label: `IndexedDB (дневной бэкап ${dk})`,
              state: val,
            });
          }
        });
      }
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

  const devGood = readDevLastGoodState();
  if (devGood) {
    snapshots.push({
      source: 'dev_last_good',
      label: 'Dev-бэкап (localStorage)',
      state: devGood,
    });
  }

  snapshots.sort((a, b) => {
    const aEmpty = isLikelyEmptyDefaultState(a.state) ? 1 : 0;
    const bEmpty = isLikelyEmptyDefaultState(b.state) ? 1 : 0;
    if (aEmpty !== bEmpty) return aEmpty - bEmpty;
    const diffMs = getSnapshotSavedAtMs(b.state) - getSnapshotSavedAtMs(a.state);
    if (Math.abs(diffMs) > 1000) return diffMs;
    return SNAPSHOT_SOURCE_RANK[a.source] - SNAPSHOT_SOURCE_RANK[b.source];
  });

  return snapshots;
}

const LIVE_HEAD_SNAPSHOT_SOURCES = new Set<LocalRecoverySnapshot['source']>([
  'idb_primary',
  'emergency_mirror',
  'dev_last_good',
]);

/**
 * Picks snapshots to hydrate on normal boot:
 * - Prefers non-empty live head snapshots (IndexedDB primary + synchronous localStorage mirror)
 *   so stale daily/archive backups do not resurrect unchecked habits or older dates on every boot.
 * - Falls back to non-empty recovery backups (latest_good / daily / prev) if live heads are missing/empty.
 */
export function selectLiveBootSnapshots(
  snapshots: LocalRecoverySnapshot[]
): LocalRecoverySnapshot[] {
  if (snapshots.length === 0) return [];
  const nonEmptyLive = snapshots.filter(
    (s) => LIVE_HEAD_SNAPSHOT_SOURCES.has(s.source) && !isLikelyEmptyDefaultState(s.state)
  );
  if (nonEmptyLive.length > 0) {
    return nonEmptyLive;
  }
  const nonEmptyBackups = snapshots.filter((s) => !isLikelyEmptyDefaultState(s.state));
  if (nonEmptyBackups.length > 0) {
    return nonEmptyBackups;
  }
  return snapshots.slice(0, 1);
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

function runSingleIdbWriteAttempt(
  db: IDBDatabase,
  state: PlayerState,
  allowStarterReset: boolean,
  nextIsEmptyStarter: boolean,
  nextVersion: number,
  todayKey: string,
  shouldWriteDailyBackup: boolean
): Promise<{ result: StateWriteResult; retryable: boolean }> {
  return new Promise<{ result: StateWriteResult; retryable: boolean }>((resolve) => {
    let blockedStarter = false;
    let settled = false;
    const finish = (payload: { result: StateWriteResult; retryable: boolean }) => {
      if (settled) return;
      settled = true;
      resolve(payload);
    };

    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const getReq = store.get(IDB_PLAYER_STATE_KEY);

      getReq.onsuccess = () => {
        const existing = getReq.result;
        const existingValid = isValidPlayerStateObject(existing) ? existing : null;

        // Atomic Guard: NEVER overwrite existing non-empty IndexedDB data with an empty default starter state
        // unless user explicitly confirmed a full reset.
        if (
          !allowStarterReset &&
          nextIsEmptyStarter &&
          existingValid &&
          !isLikelyEmptyDefaultState(existingValid)
        ) {
          blockedStarter = true;
          return;
        }

        const shouldRotateBackup =
          existingValid !== null &&
          (lastBackupSchemaVersion === null || lastBackupSchemaVersion !== nextVersion);

        if (shouldRotateBackup && existingValid) {
          store.put(existingValid, IDB_BACKUP_STATE_KEY);
        }
        const versionedState: PlayerState = {
          ...state,
          schemaVersion: PLAYER_STATE_SCHEMA_VERSION,
        };
        store.put(versionedState, IDB_PLAYER_STATE_KEY);
        if (!nextIsEmptyStarter || allowStarterReset) {
          store.put(versionedState, IDB_LATEST_GOOD_BACKUP_KEY);
        }
        if (shouldWriteDailyBackup) {
          store.put(versionedState, `${IDB_DAILY_BACKUP_PREFIX}${todayKey}`);
        }
        store.put(
          {
            schemaVersion: PLAYER_STATE_SCHEMA_VERSION,
            idbVersion: nextVersion,
            updatedAt: new Date().toISOString(),
          },
          IDB_SCHEMA_META_KEY
        );
      };

      tx.oncomplete = () => {
        if (blockedStarter) {
          finish({
            retryable: false,
            result: {
              ok: false,
              backend: 'indexeddb',
              blockedStarterOverwrite: true,
              error:
                'Защита данных: пустое стартовое состояние не перезаписало существующий прогресс в IndexedDB.',
            },
          });
          return;
        }
        lastBackupSchemaVersion = nextVersion;
        if (shouldWriteDailyBackup) {
          const isNewDay = lastDailyBackupDateKey !== todayKey;
          lastDailyBackupDateKey = todayKey;
          successfulWritesSinceDailyBackup = 0;
          if (isNewDay) {
            pruneOldDailyBackups(db);
          }
        } else if (!nextIsEmptyStarter) {
          successfulWritesSinceDailyBackup += 1;
        }
        finish({ retryable: false, result: { ok: true, backend: 'indexeddb' } });
      };
      tx.onerror = () => {
        resetCachedDbConnection(db);
        finish({
          retryable: true,
          result: {
            ok: false,
            backend: 'memory',
            error:
              'Не удалось записать состояние в IndexedDB — прогресс сохранён в памяти текущей вкладки.',
          },
        });
      };
      tx.onabort = () => {
        resetCachedDbConnection(db);
        finish({
          retryable: true,
          result: {
            ok: false,
            backend: 'memory',
            error: 'Запись в IndexedDB прервана — прогресс сохранён в памяти текущей вкладки.',
          },
        });
      };
    } catch {
      resetCachedDbConnection(db);
      finish({
        retryable: true,
        result: {
          ok: false,
          backend: 'memory',
          error: 'Ошибка доступа к IndexedDB — прогресс сохранён в памяти текущей вкладки.',
        },
      });
    }
  });
}

async function performSingleIdbWrite(
  state: PlayerState,
  allowStarterReset = false
): Promise<StateWriteResult> {
  memoryFallbackState = state;
  const nextIsEmptyStarter = isLikelyEmptyDefaultState(state);

  // Write compact synchronous localStorage mirrors immediately so abrupt tab reload/close
  // can never lose data even if the async IndexedDB transaction is interrupted.
  if (!nextIsEmptyStarter || allowStarterReset) {
    writeEmergencyMirrorSafely(state);
    if (!nextIsEmptyStarter) {
      writeDevLastGoodState(state);
    }
  }

  let db = await openAppDatabase();
  if (!db) {
    return {
      ok: true,
      backend: 'memory',
      error:
        'IndexedDB недоступна в текущем режиме браузера — прогресс удерживается в памяти вкладки и синхронизируется с Google Drive.',
    };
  }

  const nextVersion = typeof state.version === 'number' ? state.version : 1;
  const todayKey = getLocalTodayKeyForBackup();
  const shouldWriteDailyBackup =
    !nextIsEmptyStarter &&
    (lastDailyBackupDateKey !== todayKey ||
      successfulWritesSinceDailyBackup >= IDB_DAILY_REFRESH_EVERY_N_WRITES);

  const firstAttempt = await runSingleIdbWriteAttempt(
    db,
    state,
    allowStarterReset,
    nextIsEmptyStarter,
    nextVersion,
    todayKey,
    shouldWriteDailyBackup
  );
  if (!firstAttempt.retryable) {
    return firstAttempt.result;
  }

  // Safari/WebKit backgrounding can invalidate cached IDBDatabase handles without firing onclose.
  // Reopen once cleanly and retry the write transaction.
  db = await openAppDatabase();
  if (!db) {
    return firstAttempt.result;
  }
  const retryAttempt = await runSingleIdbWriteAttempt(
    db,
    state,
    allowStarterReset,
    nextIsEmptyStarter,
    nextVersion,
    todayKey,
    shouldWriteDailyBackup
  );
  return retryAttempt.result;
}

/**
 * Serialized latest-wins IndexedDB write queue with Hydration Lock:
 * blocks any premature write before hydration completes and guarantees concurrent
 * React updates can never race or let an older snapshot overwrite a newer one.
 */
export function writePlayerStateToIdb(
  state: PlayerState,
  options?: { allowStarterReset?: boolean; bypassHydrationLock?: boolean }
): Promise<StateWriteResult> {
  const allowStarterReset = Boolean(options?.allowStarterReset);
  const bypassHydrationLock = Boolean(options?.bypassHydrationLock);

  if (!hydrationComplete && !bypassHydrationLock && !allowStarterReset) {
    if (!isLikelyEmptyDefaultState(state)) {
      deferredPreHydrationState = state;
      memoryFallbackState = state;
    }
    return Promise.resolve({
      ok: false,
      backend: 'memory',
      blockedByHydrationLock: true,
    });
  }

  memoryFallbackState = state;

  // Always update synchronous localStorage mirror immediately — even when another IDB write is in flight —
  // so abrupt iOS Safari tab switches / pagehide never drop queued sleep/food/habit updates.
  const nextIsEmptyStarter = isLikelyEmptyDefaultState(state);
  if (!nextIsEmptyStarter || allowStarterReset) {
    writeEmergencyMirrorSafely(state);
    if (!nextIsEmptyStarter) {
      writeDevLastGoodState(state);
    }
  }

  if (!activeWritePromise) {
    activeWritePromise = (async () => {
      let currentTarget = { state, allowStarterReset, bypassHydrationLock };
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

  queuedWriteTask = { state, allowStarterReset, bypassHydrationLock };
  return new Promise<StateWriteResult>((resolve) => {
    queuedWaiters.push(resolve);
  });
}

/**
 * Best-effort immediate write kick on beforeunload / pagehide / visibilitychange(hidden).
 */
export function flushPendingIdbWrite(latestState?: PlayerState): void {
  if (!hydrationComplete) return;
  const target = latestState ?? queuedWriteTask?.state ?? memoryFallbackState;
  if (!target) return;
  if (!isLikelyEmptyDefaultState(target)) {
    writeEmergencyMirrorSafely(target);
    writeDevLastGoodState(target);
  }
  void writePlayerStateToIdb(target);
}

export async function saveCorruptRecoveryRawToIdb(raw: string): Promise<void> {
  saveQuarantineToLocalMirror(
    createQuarantineRecord({
      source: 'legacy_recovery_raw',
      category: 'corrupted_storage',
      reason: 'Повреждённый JSON в хранилище сохранён в карантин без перезаписи.',
      rawPayload: raw,
    })
  );
  const db = await openAppDatabase();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(raw, IDB_RECOVERY_RAW_KEY);
      const getReq = store.get(IDB_QUARANTINE_KEY);
      getReq.onsuccess = () => {
        const existing = Array.isArray(getReq.result) ? (getReq.result as QuarantineRecord[]) : [];
        const next = appendQuarantineRecords(
          existing,
          createQuarantineRecord({
            source: 'idb_recovery_raw',
            category: 'corrupted_storage',
            reason: 'Повреждённый JSON переведён в карантин.',
            rawPayload: raw,
          })
        );
        store.put(next, IDB_QUARANTINE_KEY);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function saveQuarantineRecordToIdb(
  record: QuarantineRecord | QuarantineRecord[]
): Promise<QuarantineRecord[]> {
  const localNext = saveQuarantineToLocalMirror(record);
  const db = await openAppDatabase();
  if (!db) return localNext;
  return new Promise<QuarantineRecord[]>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      let merged = localNext;
      const getReq = store.get(IDB_QUARANTINE_KEY);
      getReq.onsuccess = () => {
        const existing = Array.isArray(getReq.result) ? (getReq.result as QuarantineRecord[]) : [];
        merged = appendQuarantineRecords(existing, record);
        store.put(merged, IDB_QUARANTINE_KEY);
      };
      tx.oncomplete = () => resolve(merged);
      tx.onerror = () => resolve(localNext);
      tx.onabort = () => resolve(localNext);
    } catch {
      resolve(localNext);
    }
  });
}

export async function readQuarantineRecordsFromIdb(): Promise<QuarantineRecord[]> {
  const local = readQuarantineFromLocalMirror();
  const db = await openAppDatabase();
  if (!db) return local;
  const fromIdb = await readKeyFromDb(db, IDB_QUARANTINE_KEY);
  const idbList = Array.isArray(fromIdb) ? (fromIdb as QuarantineRecord[]) : [];
  return appendQuarantineRecords(idbList, local);
}

export async function clearQuarantineRecordsFromIdb(): Promise<void> {
  clearQuarantineLocalMirror();
  const db = await openAppDatabase();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(IDB_QUARANTINE_KEY);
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
