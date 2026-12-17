import type { PlayerState, QuarantineRecord } from '../types/rpg';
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
const IDB_SCHEMA_META_KEY = 'schema_meta';
const IDB_QUARANTINE_KEY = 'quarantine_records_v1';
const IDB_AVATAR_GLB_BLOB_KEY = 'avatar_3d_glb_blob_v1';

const EMERGENCY_MIRROR_KEY = 'greedy_games_rpg_os_emergency_mirror_v1';
const EMERGENCY_MIRROR_MAX_CHARS = 1_200_000;

let activeStorageNamespace: 'prod' | 'dev' = 'prod';
let cachedDbPromise: Promise<IDBDatabase | null> | null = null;
let memoryFallbackState: PlayerState | null = null;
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

function getPrimaryStateKey(): string {
  return activeStorageNamespace === 'dev' ? `dev__${IDB_PLAYER_STATE_KEY}` : IDB_PLAYER_STATE_KEY;
}

function getLatestGoodStateKey(): string {
  return activeStorageNamespace === 'dev'
    ? `dev__${IDB_LATEST_GOOD_BACKUP_KEY}`
    : IDB_LATEST_GOOD_BACKUP_KEY;
}

function getEmergencyMirrorKey(): string {
  return activeStorageNamespace === 'dev'
    ? 'greedy_games_rpg_os_emergency_mirror_dev_v1'
    : EMERGENCY_MIRROR_KEY;
}

export function getActiveStorageNamespace(): 'prod' | 'dev' {
  return activeStorageNamespace;
}

export function setActiveStorageNamespace(ns: 'prod' | 'dev'): void {
  if (activeStorageNamespace === ns) return;
  activeStorageNamespace = ns;
  memoryFallbackState = null;
  queuedWriteTask = null;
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
  source: 'idb_primary' | 'idb_latest_good' | 'emergency_mirror';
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
 * Strips heavy base64 images ONLY for the compact synchronous mirror in localStorage.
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

function writeEmergencyMirrorSafely(state: PlayerState): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const json = serializeCompactMirrorJson(state);
    if (json) {
      localStorage.setItem(getEmergencyMirrorKey(), json);
    }
  } catch {
    // Emergency mirror is strictly best-effort; never interrupt IndexedDB saves
  }
}

export function readEmergencyMirrorSnapshot(): PlayerState | null {
  if (typeof localStorage === 'undefined') return null;
  const mirrorKey = getEmergencyMirrorKey();
  try {
    const raw = localStorage.getItem(mirrorKey);
    const inspection = inspectSerializedStatePayload(raw);
    if (inspection.kind === 'valid_state' && isValidPlayerStateObject(inspection.parsed)) {
      return inspection.parsed;
    }
    if (inspection.kind === 'corrupted_json' || inspection.kind === 'incompatible_schema') {
      saveQuarantineToLocalMirror(
        createQuarantineRecord({
          source: mirrorKey,
          category: inspection.kind === 'corrupted_json' ? 'corrupted_storage' : 'incompatible_schema',
          reason: inspection.reason ?? 'Повреждённое локальное зеркало в localStorage',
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

function getSnapshotSavedAtMs(state: PlayerState): number {
  if (typeof state.lastSavedAt !== 'string' || !state.lastSavedAt) return 0;
  const ms = Date.parse(state.lastSavedAt);
  return Number.isFinite(ms) ? ms : 0;
}

const SNAPSHOT_SOURCE_RANK: Record<LocalRecoverySnapshot['source'], number> = {
  idb_primary: 0,
  emergency_mirror: 1,
  idb_latest_good: 2,
};

export async function readAllLocalRecoverySnapshots(): Promise<LocalRecoverySnapshot[]> {
  const snapshots: LocalRecoverySnapshot[] = [];
  const primaryKey = getPrimaryStateKey();
  const latestGoodKey = getLatestGoodStateKey();
  let db = await openAppDatabase();
  if (db) {
    let primaryRes = await readKeyFromDbDetailed(db, primaryKey);
    if (!primaryRes.ok) {
      // Retry once after resetting stale/closed Safari IDB handle
      resetCachedDbConnection(db);
      db = await openAppDatabase();
      if (db) {
        primaryRes = await readKeyFromDbDetailed(db, primaryKey);
      }
    }
    if (db) {
      const latestGood = await readKeyFromDb(db, latestGoodKey);
      if (isValidPlayerStateObject(primaryRes.value)) {
        snapshots.push({
          source: 'idb_primary',
          label: 'IndexedDB (локальный кэш)',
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
    }
  }

  const mirror = readEmergencyMirrorSnapshot();
  if (mirror) {
    snapshots.push({
      source: 'emergency_mirror',
      label: 'Локальное зеркало (localStorage)',
      state: mirror,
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
]);

/**
 * Picks snapshots to hydrate on normal boot:
 * - Prefers non-empty live head snapshots (IndexedDB primary + synchronous localStorage mirror)
 *   so stale recovery backups do not resurrect unchecked habits or older dates on every boot.
 * - Falls back to non-empty recovery backups (latest_good) if live heads are missing/empty.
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

function runSingleIdbWriteAttempt(
  db: IDBDatabase,
  state: PlayerState,
  allowStarterReset: boolean,
  nextIsEmptyStarter: boolean,
  nextVersion: number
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
      const primaryKey = getPrimaryStateKey();
      const latestGoodKey = getLatestGoodStateKey();
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const getReq = store.get(primaryKey);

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

        const versionedState: PlayerState = {
          ...state,
          schemaVersion: PLAYER_STATE_SCHEMA_VERSION,
        };
        store.put(versionedState, primaryKey);
        if (!nextIsEmptyStarter || allowStarterReset) {
          store.put(versionedState, latestGoodKey);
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

  // Write compact synchronous localStorage mirror immediately so abrupt tab reload/close
  // can never lose data even if the async IndexedDB transaction is interrupted.
  if (!nextIsEmptyStarter || allowStarterReset) {
    writeEmergencyMirrorSafely(state);
  }

  let db = await openAppDatabase();
  if (!db) {
    return {
      ok: true,
      backend: 'memory',
      error:
        'IndexedDB недоступна в текущем режиме браузера — прогресс удерживается в памяти вкладки и синхронизируется с облаком.',
    };
  }

  const nextVersion = typeof state.version === 'number' ? state.version : 1;

  const firstAttempt = await runSingleIdbWriteAttempt(
    db,
    state,
    allowStarterReset,
    nextIsEmptyStarter,
    nextVersion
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
    nextVersion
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
 * Best-effort immediate local cache flush on beforeunload / pagehide / visibilitychange(hidden).
 */
export function flushPendingIdbWrite(latestState?: PlayerState): void {
  if (!hydrationComplete) return;
  const target = latestState ?? queuedWriteTask?.state ?? memoryFallbackState;
  if (!target) return;
  if (!isLikelyEmptyDefaultState(target)) {
    writeEmergencyMirrorSafely(target);
  }
  void writePlayerStateToIdb(target);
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
 * survive reloads in IndexedDB without bloating localStorage or cloud sync.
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
