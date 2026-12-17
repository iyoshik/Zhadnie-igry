import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  AiHqFavoriteItem,
  BookItem,
  DeferredTaskItem,
  EventLogEntry,
  FoodEntry,
  GoalArtifact,
  HabitItem,
  InventoryItem,
  MediaPermissionsState,
  PlayerState,
  Quest,
  SleepLogEntry,
  StatKey,
  TaskImportance,
  WeightMeasurement,
} from '../types/rpg';
import {
  DAILY_PILLARS,
  DEFAULT_MAIN_STEP_TEXT,
  extractEventDateKey,
  getLocalDateKey,
  inferPillarIdFromEvent,
  resolveFoodEntryDateKey,
} from './pillarsCalendar';
import { normalizeUniqueSortedDates } from './habitsAndBlindSpots';

export const SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.activity',
  'https://www.googleapis.com/auth/drive.activity.readonly',
  'https://www.googleapis.com/auth/drive.appdata',
  'https://www.googleapis.com/auth/drive.apps.readonly',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.install',
  'https://www.googleapis.com/auth/drive.meet.readonly',
  'https://www.googleapis.com/auth/drive.metadata',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/drive.photos.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.scripts',
] as const;

export const DRIVE_BACKUP_FOLDER_NAME = 'Greedy Games RPG OS Backups';
export const DRIVE_SYNC_FILENAME = 'greedy-games-rpg-sync.json';
export const DRIVE_AUTH_EVENT = 'rpg-os-drive-auth-sync';

const DRIVE_STARTUP_SYNC_KEY = 'rpg_os_drive_startup_sync';
const DRIVE_SYNC_META_KEY = 'rpg_os_drive_sync_meta';

/**
 * Non-sensitive Drive sync metadata persisted in localStorage.
 * OAuth access tokens are NEVER stored here — they live strictly in memory.
 */
export interface DriveSyncMeta {
  lastSyncedAt?: string;
  lastFileName: string;
  folderName: string;
  folderId?: string;
  fileId?: string;
  accountEmail?: string;
  accountName?: string;
}

export function loadDriveStartupSyncEnabled(): boolean {
  try {
    const raw = localStorage.getItem(DRIVE_STARTUP_SYNC_KEY);
    // Enabled by default unless the user explicitly disabled it
    if (raw === null) return true;
    return raw !== 'false';
  } catch {
    return true;
  }
}

export function saveDriveStartupSyncEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(DRIVE_STARTUP_SYNC_KEY, enabled ? 'true' : 'false');
    broadcastDriveAuthChange();
  } catch {
    // Ignore storage quota/privacy failures
  }
}

export function loadDriveSyncMeta(): DriveSyncMeta | null {
  try {
    const raw = localStorage.getItem(DRIVE_SYNC_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DriveSyncMeta>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : undefined,
      lastFileName:
        typeof parsed.lastFileName === 'string' && parsed.lastFileName.trim()
          ? parsed.lastFileName
          : DRIVE_SYNC_FILENAME,
      folderName:
        typeof parsed.folderName === 'string' && parsed.folderName.trim()
          ? parsed.folderName
          : DRIVE_BACKUP_FOLDER_NAME,
      folderId: typeof parsed.folderId === 'string' && parsed.folderId ? parsed.folderId : undefined,
      fileId: typeof parsed.fileId === 'string' && parsed.fileId ? parsed.fileId : undefined,
      accountEmail:
        typeof parsed.accountEmail === 'string' && parsed.accountEmail
          ? parsed.accountEmail
          : undefined,
      accountName:
        typeof parsed.accountName === 'string' && parsed.accountName
          ? parsed.accountName
          : undefined,
    };
  } catch {
    return null;
  }
}

export function saveDriveSyncMeta(meta: DriveSyncMeta): void {
  try {
    localStorage.setItem(DRIVE_SYNC_META_KEY, JSON.stringify(meta));
    broadcastDriveAuthChange();
  } catch {
    // Ignore storage quota/privacy failures
  }
}

export function updateDriveSyncMeta(patch: Partial<DriveSyncMeta>): DriveSyncMeta {
  const existing = loadDriveSyncMeta();
  const next: DriveSyncMeta = {
    lastFileName: existing?.lastFileName ?? DRIVE_SYNC_FILENAME,
    folderName: existing?.folderName ?? DRIVE_BACKUP_FOLDER_NAME,
    ...existing,
    ...patch,
  };
  saveDriveSyncMeta(next);
  return next;
}

export function clearDriveAccountMeta(): void {
  const existing = loadDriveSyncMeta();
  if (!existing) return;
  saveDriveSyncMeta({
    lastSyncedAt: existing.lastSyncedAt,
    lastFileName: existing.lastFileName,
    folderName: existing.folderName,
  });
}

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

function createGoogleProvider(loginHint?: string): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of SCOPES) {
    provider.addScope(scope);
  }
  if (loginHint) {
    provider.setCustomParameters({ login_hint: loginHint });
  }
  return provider;
}

// Flag to indicate if we are in the middle of a sign-in flow.
let isSigningIn = false;
// Cache the OAuth access token strictly in memory (never in localStorage/sessionStorage).
let cachedAccessToken: string | null = null;
// Session-only explicit confirmation for automatic Drive updates after changes.
let autoSyncConfirmedInSession = false;
// Gate ensuring primary cloud read & merge finishes before debounce auto-save can overwrite cloud.
let initialDriveSyncCompleted = false;

export function broadcastDriveAuthChange(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(DRIVE_AUTH_EVENT));
  }
}

export const getCurrentAuthUser = (): User | null => auth.currentUser;

export const isDriveAutoSyncConfirmed = (): boolean =>
  autoSyncConfirmedInSession && Boolean(cachedAccessToken);

export const isInitialDriveSyncCompleted = (): boolean =>
  initialDriveSyncCompleted && Boolean(cachedAccessToken);

export const setInitialDriveSyncCompleted = (completed: boolean): void => {
  initialDriveSyncCompleted = completed && Boolean(cachedAccessToken);
  broadcastDriveAuthChange();
};

export const setDriveAutoSyncConfirmed = (confirmed: boolean): void => {
  autoSyncConfirmedInSession = confirmed && Boolean(cachedAccessToken);
  broadcastDriveAuthChange();
};

export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: (persistedUser: User | null) => void
) => {
  const syncCurrentState = (user: User | null) => {
    if (user) {
      // Keep remembered account email/name synchronized (non-sensitive metadata only)
      const currentMeta = loadDriveSyncMeta();
      if (
        (user.email && currentMeta?.accountEmail !== user.email) ||
        (user.displayName && currentMeta?.accountName !== user.displayName)
      ) {
        updateDriveSyncMeta({
          accountEmail: user.email ?? currentMeta?.accountEmail,
          accountName: user.displayName ?? currentMeta?.accountName,
        });
      }

      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        autoSyncConfirmedInSession = false;
        initialDriveSyncCompleted = false;
        onAuthFailure?.(user);
      }
    } else {
      cachedAccessToken = null;
      autoSyncConfirmedInSession = false;
      initialDriveSyncCompleted = false;
      onAuthFailure?.(null);
    }
  };

  const unsubscribeAuth = onAuthStateChanged(auth, (user: User | null) => {
    syncCurrentState(user);
  });

  const handleBroadcast = () => {
    syncCurrentState(auth.currentUser);
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(DRIVE_AUTH_EVENT, handleBroadcast);
  }

  return () => {
    unsubscribeAuth();
    if (typeof window !== 'undefined') {
      window.removeEventListener(DRIVE_AUTH_EVENT, handleBroadcast);
    }
  };
};

// Must be called directly from a user click/interaction.
export const googleSignIn = async (): Promise<{ user: User; accessToken: string }> => {
  try {
    isSigningIn = true;
    const savedMeta = loadDriveSyncMeta();
    const loginHint = auth.currentUser?.email ?? savedMeta?.accountEmail;
    const provider = createGoogleProvider(loginHint);
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Не удалось получить токен доступа Google Drive.');
    }

    cachedAccessToken = credential.accessToken;
    updateDriveSyncMeta({
      accountEmail: result.user.email ?? savedMeta?.accountEmail,
      accountName: result.user.displayName ?? savedMeta?.accountName,
    });
    broadcastDriveAuthChange();
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

export const getAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const logoutGoogle = async (): Promise<void> => {
  cachedAccessToken = null;
  autoSyncConfirmedInSession = false;
  initialDriveSyncCompleted = false;
  clearDriveAccountMeta();
  await auth.signOut();
  broadcastDriveAuthChange();
};

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: string;
}

export class DriveAuthExpiredError extends Error {
  constructor() {
    super('Сессия Google Drive истекла. Нажмите «Обновить доступ Google Drive» (локальные данные сохранены).');
    this.name = 'DriveAuthExpiredError';
  }
}

export interface TimestampComparisonResult {
  relation: 'local_newer' | 'drive_newer' | 'equal' | 'unknown';
  localMs: number | null;
  driveMs: number | null;
  effectiveDriveIso?: string;
}

/**
 * Compares local lastSavedAt with Drive file timestamps so older cloud files
 * never silently overwrite newer local progress.
 */
export function compareLocalVsDriveTimestamps(
  localLastSavedAt?: string,
  driveModifiedTime?: string,
  drivePayloadLastSavedAt?: string
): TimestampComparisonResult {
  const parseMs = (iso?: string): number | null => {
    if (!iso) return null;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : null;
  };

  const localMs = parseMs(localLastSavedAt);
  const payloadMs = parseMs(drivePayloadLastSavedAt);
  const modifiedMs = parseMs(driveModifiedTime);

  const driveMs =
    payloadMs !== null && modifiedMs !== null
      ? Math.max(payloadMs, modifiedMs)
      : (payloadMs ?? modifiedMs);

  const effectiveDriveIso =
    payloadMs !== null && (modifiedMs === null || payloadMs >= modifiedMs)
      ? drivePayloadLastSavedAt
      : driveModifiedTime;

  if (localMs === null || driveMs === null) {
    return { relation: 'unknown', localMs, driveMs, effectiveDriveIso };
  }

  const diff = localMs - driveMs;
  if (Math.abs(diff) <= 2500) {
    return { relation: 'equal', localMs, driveMs, effectiveDriveIso };
  }
  return {
    relation: diff > 0 ? 'local_newer' : 'drive_newer',
    localMs,
    driveMs,
    effectiveDriveIso,
  };
}

async function ensureOkResponse(res: Response): Promise<Response> {
  if (res.status === 401) {
    cachedAccessToken = null;
    autoSyncConfirmedInSession = false;
    broadcastDriveAuthChange();
    throw new DriveAuthExpiredError();
  }
  if (!res.ok) {
    let message = `Ошибка Google Drive (${res.status})`;
    try {
      const data = (await res.json()) as { error?: { message?: string } };
      if (data?.error?.message) {
        message = data.error.message;
      }
    } catch {
      // Ignore non-JSON error body
    }
    throw new Error(message);
  }
  return res;
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function findBackupFolder(accessToken: string): Promise<DriveFileItem | null> {
  const safeName = escapeDriveQueryValue(DRIVE_BACKUP_FOLDER_NAME);
  const params = new URLSearchParams({
    q: `mimeType = 'application/vnd.google-apps.folder' and name = '${safeName}' and trashed = false`,
    fields: 'files(id,name,mimeType,modifiedTime)',
    orderBy: 'modifiedTime desc',
    pageSize: '5',
  });

  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  await ensureOkResponse(res);
  const data = (await res.json()) as { files?: DriveFileItem[] };
  const folder = Array.isArray(data.files) && data.files.length > 0 ? data.files[0] : null;
  if (folder) {
    updateDriveSyncMeta({ folderId: folder.id, folderName: folder.name });
  }
  return folder;
}

export async function findOrCreateBackupFolder(accessToken: string): Promise<DriveFileItem> {
  const existing = await findBackupFolder(accessToken);
  if (existing) return existing;

  const res = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,modifiedTime',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        name: DRIVE_BACKUP_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
        description: 'Выделенная папка резервных копий «Жадные Игры — RPG OS»',
      }),
    }
  );
  await ensureOkResponse(res);
  const created = (await res.json()) as DriveFileItem;
  updateDriveSyncMeta({ folderId: created.id, folderName: created.name });
  return created;
}

export async function listDriveFiles(
  accessToken: string,
  options?: {
    folderId?: string;
    onlyBackups?: boolean;
    query?: string;
    pageSize?: number;
  }
): Promise<DriveFileItem[]> {
  const clauses: string[] = [
    'trashed = false',
    "mimeType != 'application/vnd.google-apps.folder'",
  ];
  if (options?.folderId) {
    clauses.push(`'${escapeDriveQueryValue(options.folderId)}' in parents`);
  }
  if (options?.onlyBackups) {
    clauses.push("(name contains 'greedy-games-rpg-backup' or name contains 'greedy-games-rpg-sync')");
  }
  const safeQuery = options?.query?.trim();
  if (safeQuery) {
    clauses.push(`name contains '${escapeDriveQueryValue(safeQuery)}'`);
  }

  const params = new URLSearchParams({
    q: clauses.join(' and '),
    fields: 'files(id,name,mimeType,modifiedTime,size)',
    orderBy: 'modifiedTime desc',
    pageSize: String(options?.pageSize ?? 25),
  });

  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  await ensureOkResponse(res);
  const data = (await res.json()) as { files?: DriveFileItem[] };
  return Array.isArray(data.files) ? data.files : [];
}

export async function findLatestSyncBackupInFolder(
  accessToken: string,
  folderId: string
): Promise<DriveFileItem | null> {
  const files = await listDriveFiles(accessToken, {
    folderId,
    pageSize: 20,
  });
  const jsonFiles = files.filter(
    (f) => f.mimeType === 'application/json' || f.name.toLowerCase().endsWith('.json')
  );
  if (jsonFiles.length === 0) return null;

  // Prefer the canonical sync file if it is among the files, otherwise return the most recently modified JSON backup.
  const canonical = jsonFiles.find((f) => f.name === DRIVE_SYNC_FILENAME);
  const chosen = canonical ?? jsonFiles[0];
  if (chosen) {
    updateDriveSyncMeta({
      folderId,
      fileId: chosen.id,
      lastFileName: chosen.name,
    });
  }
  return chosen;
}

export async function uploadJsonBackupToDrive(
  accessToken: string,
  filename: string,
  jsonContent: string,
  folderId?: string
): Promise<DriveFileItem> {
  const metadata: {
    name: string;
    mimeType: string;
    description: string;
    parents?: string[];
  } = {
    name: filename,
    mimeType: 'application/json',
    description: 'Резервная копия «Жадные Игры — RPG OS»',
  };
  if (folderId) {
    metadata.parents = [folderId];
  }

  const boundary = `rpg_os_drive_boundary_${Date.now()}`;
  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    jsonContent,
    `--${boundary}--`,
  ].join('\r\n');

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,size',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );
  await ensureOkResponse(res);
  return (await res.json()) as DriveFileItem;
}

export async function updateDriveFileContent(
  accessToken: string,
  fileId: string,
  jsonContent: string
): Promise<DriveFileItem> {
  const res = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id,name,mimeType,modifiedTime,size`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: jsonContent,
    }
  );
  await ensureOkResponse(res);
  return (await res.json()) as DriveFileItem;
}

export interface DayProgressSnapshot {
  foodToday: number;
  foodTotal: number;
  pillarsToday: number;
  habitsToday: number;
  habitsTotalCheckins: number;
  goalArtifactsCount: number;
  sleepLogsCount: number;
  chronicleToday: number;
  chronicleTotal: number;
  totalXp: number;
}

export interface CloudRegressionRisk {
  hasRisk: boolean;
  reasons: string[];
  localSummary: DayProgressSnapshot;
  cloudSummary: DayProgressSnapshot;
}

function summarizeStateForDate(
  state: Partial<PlayerState>,
  dateKey: string
): DayProgressSnapshot {
  const foodLog = Array.isArray(state.foodLog) ? state.foodLog : [];
  const foodToday = foodLog.filter((f) => resolveFoodEntryDateKey(f) === dateKey).length;

  const eventLog = Array.isArray(state.eventLog) ? state.eventLog : [];
  const chronicleToday = eventLog.filter((ev) => extractEventDateKey(ev) === dateKey).length;

  const pillarsMap: Record<string, boolean> = {
    ...(state.dailyPillarsByDate?.[dateKey] ?? {}),
  };
  const chronological = [...eventLog].reverse();
  for (const ev of chronological) {
    if (ev.type !== 'pillar_completion' && !(ev.title ?? '').includes('Столп')) continue;
    const dk = extractEventDateKey(ev);
    if (dk !== dateKey) continue;
    const pid = inferPillarIdFromEvent(ev);
    if (!pid) continue;
    if ((ev.title ?? '').toLowerCase().includes('снята отметка')) {
      pillarsMap[pid] = false;
    } else {
      pillarsMap[pid] = true;
    }
  }
  const pillarsToday = DAILY_PILLARS.filter((p) => Boolean(pillarsMap[p.id])).length;

  const habits = Array.isArray(state.habits) ? state.habits : [];
  const habitsToday = habits.filter((h) =>
    Array.isArray(h.completedDates) ? h.completedDates.includes(dateKey) : false
  ).length;
  const habitsTotalCheckins = habits.reduce(
    (sum, h) =>
      sum + Math.max(h.totalCompletedAllTime ?? 0, Array.isArray(h.completedDates) ? h.completedDates.length : 0),
    0
  );
  const goalArtifactsCount = Array.isArray(state.goalArtifacts) ? state.goalArtifacts.length : 0;
  const sleepLogsCount =
    Object.keys(state.sleepLogByDate ?? {}).length + Object.keys(state.sleepByDate ?? {}).length;

  return {
    foodToday,
    foodTotal: foodLog.length,
    pillarsToday,
    habitsToday,
    habitsTotalCheckins,
    goalArtifactsCount,
    sleepLogsCount,
    chronicleToday,
    chronicleTotal: eventLog.length,
    totalXp: typeof state.totalXp === 'number' ? state.totalXp : 0,
  };
}

/**
 * Checks whether overwriting the cloud sync file with localState would lose today's food logs,
 * completed 4 Pillars, habits/streaks, artifacts, sleep logs, chronicle events, or accumulated XP.
 */
export function detectCloudDataLossRisk(
  localState: Partial<PlayerState>,
  cloudState: Partial<PlayerState>,
  todayDateKey: string = getLocalDateKey()
): CloudRegressionRisk {
  const localSummary = summarizeStateForDate(localState, todayDateKey);
  const cloudSummary = summarizeStateForDate(cloudState, todayDateKey);
  const reasons: string[] = [];

  if (localSummary.foodToday < cloudSummary.foodToday) {
    reasons.push(
      `Записей питания за сегодня в облаке больше (${cloudSummary.foodToday} против ${localSummary.foodToday} локально)`
    );
  } else if (localSummary.foodTotal === 0 && cloudSummary.foodTotal > 0) {
    reasons.push(
      `Дневник питания локально пуст (0), а в облаке есть записи (${cloudSummary.foodTotal})`
    );
  }

  if (localSummary.pillarsToday < cloudSummary.pillarsToday) {
    reasons.push(
      `Выполненных 4 Столпов за сегодня в облаке больше (${cloudSummary.pillarsToday}/4 против ${localSummary.pillarsToday}/4 локально)`
    );
  }

  if (localSummary.habitsToday < cloudSummary.habitsToday) {
    reasons.push(
      `Отметок привычек за сегодня в облаке больше (${cloudSummary.habitsToday} против ${localSummary.habitsToday} локально)`
    );
  } else if (localSummary.habitsTotalCheckins < cloudSummary.habitsTotalCheckins) {
    reasons.push(
      `В облаке больше накопленных отметок привычек (${cloudSummary.habitsTotalCheckins} против ${localSummary.habitsTotalCheckins} локально)`
    );
  }

  if (localSummary.goalArtifactsCount < cloudSummary.goalArtifactsCount) {
    reasons.push(
      `В облаке больше ссылок-артефактов по целям (${cloudSummary.goalArtifactsCount} против ${localSummary.goalArtifactsCount} локально)`
    );
  }

  if (localSummary.sleepLogsCount < cloudSummary.sleepLogsCount) {
    reasons.push(
      `В облаке больше сохранённых записей сна (${cloudSummary.sleepLogsCount} против ${localSummary.sleepLogsCount} локально)`
    );
  }

  if (localSummary.chronicleToday < cloudSummary.chronicleToday) {
    reasons.push(
      `Записей Хроники за сегодня в облаке больше (${cloudSummary.chronicleToday} против ${localSummary.chronicleToday} локально)`
    );
  } else if (localSummary.chronicleTotal < cloudSummary.chronicleTotal) {
    reasons.push(
      `В облаке больше записей Хроники (${cloudSummary.chronicleTotal} против ${localSummary.chronicleTotal} локально)`
    );
  }

  if (localSummary.totalXp < cloudSummary.totalXp) {
    reasons.push(
      `Накопленный XP в облаке выше (${cloudSummary.totalXp} XP против ${localSummary.totalXp} XP локально)`
    );
  }

  return {
    hasRisk: reasons.length > 0,
    reasons,
    localSummary,
    cloudSummary,
  };
}

function mergeById<T extends { id: string }>(primary: T[], secondary: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of primary) {
    if (item && typeof item.id === 'string') {
      map.set(item.id, item);
    }
  }
  for (const item of secondary) {
    if (item && typeof item.id === 'string' && !map.has(item.id)) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

function sanitizeFoodEntryTextOnly(item: FoodEntry): FoodEntry {
  const { photoDataUrl: _droppedPhoto, ...textOnly } = item;
  const resolvedDate = resolveFoodEntryDateKey(textOnly);
  return resolvedDate ? { ...textOnly, isoDate: resolvedDate } : textOnly;
}

function mergeFoodLogs(localList: FoodEntry[], cloudList: FoodEntry[]): FoodEntry[] {
  const byId = new Map<string, number>();
  const seenNoIdSignatures = new Set<string>();
  const result: FoodEntry[] = [];

  for (const raw of [...localList, ...cloudList]) {
    if (!raw || typeof raw !== 'object') continue;
    const item = sanitizeFoodEntryTextOnly(raw);
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (id) {
      const existingIdx = byId.get(id);
      if (existingIdx !== undefined) {
        const existing = result[existingIdx];
        result[existingIdx] = {
          ...existing,
          isoDate: existing.isoDate || item.isoDate,
          recordedAt: existing.recordedAt || item.recordedAt,
          timestamp: existing.timestamp?.trim() ? existing.timestamp : item.timestamp,
          name: existing.name?.trim() ? existing.name : item.name,
          coachNote: existing.coachNote?.trim() ? existing.coachNote : item.coachNote,
        };
        continue;
      }
      byId.set(id, result.length);
      result.push(item);
      continue;
    }
    const fallbackSig = `${item.isoDate ?? ''}|${item.timestamp}|${item.name}|${item.grams}|${item.calories}`;
    if (seenNoIdSignatures.has(fallbackSig)) continue;
    seenNoIdSignatures.add(fallbackSig);
    result.push(item);
  }
  return result;
}

function mergeEventLogs(localList: EventLogEntry[], cloudList: EventLogEntry[]): EventLogEntry[] {
  const byId = new Map<string, number>();
  const seenDayAdvanceKeys = new Set<string>();
  const seenNoIdSignatures = new Set<string>();
  const result: EventLogEntry[] = [];

  for (const raw of [...localList, ...cloudList]) {
    if (!raw || typeof raw !== 'object') continue;
    const extractedDate = extractEventDateKey(raw);
    const ev: EventLogEntry =
      extractedDate && !raw.isoDate ? { ...raw, isoDate: extractedDate } : raw;
    const idKey = typeof ev.id === 'string' ? ev.id.trim() : '';
    const dayAdvanceKey =
      typeof ev.actionKey === 'string' &&
      ev.actionKey.startsWith('day_advance:') &&
      !ev.isReversal
        ? ev.actionKey
        : null;
    if (idKey) {
      const existingIdx = byId.get(idKey);
      if (existingIdx !== undefined) {
        const existing = result[existingIdx];
        result[existingIdx] = {
          ...existing,
          isoDate: existing.isoDate || ev.isoDate,
          recordedAt: existing.recordedAt || ev.recordedAt,
          actionKey: existing.actionKey || ev.actionKey,
          semanticActionTag: existing.semanticActionTag || ev.semanticActionTag,
          proofTier: existing.proofTier || ev.proofTier,
          proofTierMultiplier: existing.proofTierMultiplier ?? ev.proofTierMultiplier,
          reversesEventId: existing.reversesEventId || ev.reversesEventId,
          isReversal: Boolean(existing.isReversal || ev.isReversal),
          detail: existing.detail?.trim() ? existing.detail : ev.detail,
          proofText: existing.proofText?.trim() ? existing.proofText : ev.proofText,
          artifactUrl: existing.artifactUrl?.trim() ? existing.artifactUrl : ev.artifactUrl,
          artifactLabel: existing.artifactLabel?.trim() ? existing.artifactLabel : ev.artifactLabel,
        };
        continue;
      }
      if (dayAdvanceKey) {
        if (seenDayAdvanceKeys.has(dayAdvanceKey)) continue;
        seenDayAdvanceKeys.add(dayAdvanceKey);
      }
      byId.set(idKey, result.length);
      result.push(ev);
      continue;
    }
    if (dayAdvanceKey) {
      if (seenDayAdvanceKeys.has(dayAdvanceKey)) continue;
      seenDayAdvanceKeys.add(dayAdvanceKey);
    }
    const sigKey = `${ev.isoDate ?? ''}|${ev.timestamp}|${ev.title}|${ev.detail ?? ''}`;
    if (seenNoIdSignatures.has(sigKey)) continue;
    seenNoIdSignatures.add(sigKey);
    result.push(ev);
  }
  return result;
}

function mergeBooks(localBooks: BookItem[], cloudBooks: BookItem[], localIsNewer: boolean): BookItem[] {
  const map = new Map<string, BookItem>();
  const order: string[] = [];

  for (const b of [...localBooks, ...cloudBooks]) {
    if (!b?.id) continue;
    if (!map.has(b.id)) {
      order.push(b.id);
      map.set(b.id, b);
      continue;
    }
    const existing = map.get(b.id)!;
    const existingHasProgress =
      existing.status !== 'not_started' || existing.progress > 0 || Boolean(existing.takeaway?.trim());
    const incomingHasProgress =
      b.status !== 'not_started' || b.progress > 0 || Boolean(b.takeaway?.trim());

    if (incomingHasProgress && !existingHasProgress) {
      map.set(b.id, b);
    } else if (existingHasProgress && incomingHasProgress) {
      // Preserve real user progress & takeaway; prefer completed/higher progress or newer timestamp
      const pickIncoming =
        (!localIsNewer && b.progress >= existing.progress) ||
        (b.status === 'completed' && existing.status !== 'completed');
      const chosen = pickIncoming ? b : existing;
      const fallback = pickIncoming ? existing : b;
      map.set(b.id, {
        ...chosen,
        takeaway: chosen.takeaway?.trim() ? chosen.takeaway : fallback.takeaway,
      });
    }
  }

  return order.map((id) => map.get(id)!);
}

function mergeHabits(primaryHabits: HabitItem[], secondaryHabits: HabitItem[]): HabitItem[] {
  const map = new Map<string, HabitItem>();
  const order: string[] = [];

  for (const h of [...primaryHabits, ...secondaryHabits]) {
    if (!h?.id) continue;
    if (!map.has(h.id)) {
      order.push(h.id);
      map.set(h.id, {
        ...h,
        completedDates: normalizeUniqueSortedDates(h.completedDates),
        streakBonusWeeksAwarded: Array.from(new Set(h.streakBonusWeeksAwarded ?? [])).sort(),
      });
      continue;
    }
    const existing = map.get(h.id)!;
    const sameCycle = (existing.cycleNumber || 1) === (h.cycleNumber || 1);
    const higherCycleItem = (h.cycleNumber || 1) > (existing.cycleNumber || 1) ? h : existing;

    const mergedDates = sameCycle
      ? normalizeUniqueSortedDates([...(existing.completedDates ?? []), ...(h.completedDates ?? [])])
      : normalizeUniqueSortedDates(higherCycleItem.completedDates);

    const mergedAwarded = sameCycle
      ? Array.from(
          new Set([...(existing.streakBonusWeeksAwarded ?? []), ...(h.streakBonusWeeksAwarded ?? [])])
        ).sort()
      : Array.from(new Set(higherCycleItem.streakBonusWeeksAwarded ?? [])).sort();

    map.set(h.id, {
      ...higherCycleItem,
      status: existing.status, // primary status wins
      cycleNumber: Math.max(existing.cycleNumber || 1, h.cycleNumber || 1),
      completedDates: mergedDates,
      totalCompletedAllTime: Math.max(
        existing.totalCompletedAllTime ?? 0,
        h.totalCompletedAllTime ?? 0,
        mergedDates.length
      ),
      bestStreak: Math.max(existing.bestStreak ?? 0, h.bestStreak ?? 0),
      streakBonusWeeksAwarded: mergedAwarded,
    });
  }

  return order.map((id) => map.get(id)!);
}

function preferNonEmptyString(primaryVal?: string | null, secondaryVal?: string | null): string {
  if (typeof primaryVal === 'string' && primaryVal.trim().length > 0) {
    return primaryVal;
  }
  if (typeof secondaryVal === 'string' && secondaryVal.trim().length > 0) {
    return secondaryVal;
  }
  return '';
}

function preferNonEmptyArray<T>(primaryArr?: T[] | null, secondaryArr?: T[] | null): T[] {
  if (Array.isArray(primaryArr) && primaryArr.length > 0) {
    return primaryArr;
  }
  if (Array.isArray(secondaryArr) && secondaryArr.length > 0) {
    return secondaryArr;
  }
  return [];
}

function mergeRecordNonEmpty<T>(
  primaryRec?: Record<string, T>,
  secondaryRec?: Record<string, T>
): Record<string, T> {
  const result: Record<string, T> = {};
  const isNonEmpty = (v: unknown): boolean => {
    if (v === undefined || v === null) return false;
    if (typeof v === 'string') return v.trim().length > 0;
    if (Array.isArray(v)) return v.length > 0;
    return true;
  };
  if (secondaryRec && typeof secondaryRec === 'object') {
    for (const [k, v] of Object.entries(secondaryRec)) {
      if (isNonEmpty(v)) {
        result[k] = v;
      }
    }
  }
  if (primaryRec && typeof primaryRec === 'object') {
    for (const [k, v] of Object.entries(primaryRec)) {
      if (isNonEmpty(v)) {
        result[k] = v;
      }
    }
  }
  return result;
}

function isLikelyFreshStarterState(st: Partial<PlayerState>): boolean {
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
    ? st.habits.reduce((s, h) => s + (Array.isArray(h.completedDates) ? h.completedDates.length : 0), 0)
    : 0;
  const completedPillars = st.dailyPillarsByDate
    ? Object.values(st.dailyPillarsByDate).reduce(
        (acc, dayMap) => acc + Object.values(dayMap ?? {}).filter(Boolean).length,
        0
      )
    : 0;
  const completedMainSteps = st.mainStepByDate
    ? Object.values(st.mainStepByDate).filter((m) => Boolean(m && (m.completed || m.artifactUrl)))
        .length
    : 0;
  const completedQuests = Array.isArray(st.quests)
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
    completedPillars === 0 &&
    completedMainSteps === 0 &&
    completedQuests === 0 &&
    workoutsCount === 0 &&
    thoughtsCount === 0 &&
    streakDays === 0
  );
}

/**
 * Non-destructive deep field-level merge of local and cloud PlayerState objects.
 * Preserves food, sleep, 21-day habits & streaks, goals/steps/artifacts, relapses,
 * chronicle, importance/blind-spots, and settings/permissions.
 * Never lets an empty/fresh or shorter snapshot wipe a richer daily record set.
 */
export function deepMergePlayerStates(
  localState: PlayerState,
  cloudState: PlayerState
): PlayerState {
  const cmp = compareLocalVsDriveTimestamps(localState.lastSavedAt, undefined, cloudState.lastSavedAt);
  const localLooksFresh = isLikelyFreshStarterState(localState);
  const cloudLooksFresh = isLikelyFreshStarterState(cloudState);
  const localXp = typeof localState.totalXp === 'number' ? localState.totalXp : 0;
  const cloudXp = typeof cloudState.totalXp === 'number' ? cloudState.totalXp : 0;
  const countActivityRecords = (st: PlayerState): number => {
    const events = Array.isArray(st.eventLog) ? st.eventLog.length : 0;
    const foods = Array.isArray(st.foodLog) ? st.foodLog.length : 0;
    const quicks = Array.isArray(st.quickActionLog) ? st.quickActionLog.length : 0;
    const habitCheckins = Array.isArray(st.habits)
      ? st.habits.reduce((sum, h) => sum + (Array.isArray(h.completedDates) ? h.completedDates.length : 0), 0)
      : 0;
    return events + foods + quicks + habitCheckins;
  };
  const localActivityCount = countActivityRecords(localState);
  const cloudActivityCount = countActivityRecords(cloudState);
  const todayKeyForMerge = getLocalDateKey();
  const normalizeBoundedActiveDate = (raw?: string): string => {
    if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return '';
    return raw <= todayKeyForMerge ? raw : '';
  };
  const localActiveDate = normalizeBoundedActiveDate(localState.lastActiveDate);
  const cloudActiveDate = normalizeBoundedActiveDate(cloudState.lastActiveDate);
  const mergedLastActiveDate =
    localActiveDate && cloudActiveDate
      ? localActiveDate >= cloudActiveDate
        ? localActiveDate
        : cloudActiveDate
      : localActiveDate || cloudActiveDate || todayKeyForMerge;
  const localClearlyRicher =
    localXp > cloudXp + 50 ||
    (localActivityCount > cloudActivityCount + 2 && localXp >= cloudXp) ||
    (Boolean(localActiveDate) &&
      Boolean(cloudActiveDate) &&
      localActiveDate > cloudActiveDate &&
      localXp >= cloudXp &&
      localActivityCount >= cloudActivityCount);
  const cloudClearlyRicher =
    cloudXp > localXp + 50 ||
    (cloudActivityCount > localActivityCount + 2 && cloudXp >= localXp) ||
    (Boolean(localActiveDate) &&
      Boolean(cloudActiveDate) &&
      cloudActiveDate > localActiveDate &&
      cloudXp >= localXp &&
      cloudActivityCount >= localActivityCount);

  const localIsNewer =
    localLooksFresh && !cloudLooksFresh
      ? false
      : !localLooksFresh && cloudLooksFresh
        ? true
        : localClearlyRicher && !cloudClearlyRicher
          ? true
          : cloudClearlyRicher && !localClearlyRicher
            ? false
            : cmp.relation !== 'drive_newer';
  const primary = localIsNewer ? localState : cloudState;
  const secondary = localIsNewer ? cloudState : localState;

  const mergedBaseStats = { ...primary.baseStats };
  for (const k of Object.keys(mergedBaseStats) as StatKey[]) {
    mergedBaseStats[k] = Math.max(
      Number(localState.baseStats?.[k] ?? 0),
      Number(cloudState.baseStats?.[k] ?? 0)
    );
  }

  const mergedDailyPillars: Record<string, Record<string, boolean>> = {};
  const allPillarDates = new Set<string>([
    ...Object.keys(localState.dailyPillarsByDate ?? {}),
    ...Object.keys(cloudState.dailyPillarsByDate ?? {}),
  ]);
  for (const dk of allPillarDates) {
    const a = localState.dailyPillarsByDate?.[dk] ?? {};
    const b = cloudState.dailyPillarsByDate?.[dk] ?? {};
    const combined: Record<string, boolean> = {};
    for (const p of DAILY_PILLARS) {
      combined[p.id] = Boolean(a[p.id] || b[p.id]);
    }
    mergedDailyPillars[dk] = combined;
  }

  const mergedDailyRecordedAtByDate: Record<string, string> = {};
  const allRecordedDates = new Set<string>([
    ...Object.keys(localState.dailyRecordedAtByDate ?? {}),
    ...Object.keys(cloudState.dailyRecordedAtByDate ?? {}),
  ]);
  for (const dk of allRecordedDates) {
    const a = localState.dailyRecordedAtByDate?.[dk];
    const b = cloudState.dailyRecordedAtByDate?.[dk];
    if (a && b) {
      mergedDailyRecordedAtByDate[dk] = a >= b ? a : b;
    } else if (a || b) {
      mergedDailyRecordedAtByDate[dk] = (a ?? b)!;
    }
  }

  const mergedMainStep: Record<
    string,
    { text: string; completed: boolean; artifactUrl?: string; recordedAt?: string }
  > = {};
  const allMainStepDates = new Set<string>([
    ...Object.keys(localState.mainStepByDate ?? {}),
    ...Object.keys(cloudState.mainStepByDate ?? {}),
  ]);
  for (const dk of allMainStepDates) {
    const a = localState.mainStepByDate?.[dk];
    const b = cloudState.mainStepByDate?.[dk];
    if (a && b) {
      const customText =
        a.text && a.text !== DEFAULT_MAIN_STEP_TEXT
          ? a.text
          : b.text || DEFAULT_MAIN_STEP_TEXT;
      const resolvedArtifact = localIsNewer
        ? (a.artifactUrl ?? b.artifactUrl)
        : (b.artifactUrl ?? a.artifactUrl);
      const resolvedRecordedAt =
        a.recordedAt && b.recordedAt
          ? a.recordedAt >= b.recordedAt
            ? a.recordedAt
            : b.recordedAt
          : (a.recordedAt ?? b.recordedAt);
      mergedMainStep[dk] = {
        text: customText,
        completed: Boolean(a.completed || b.completed),
        ...(resolvedArtifact ? { artifactUrl: resolvedArtifact } : {}),
        ...(resolvedRecordedAt ? { recordedAt: resolvedRecordedAt } : {}),
      };
    } else if (a || b) {
      mergedMainStep[dk] = (a ?? b)!;
    }
  }

  const mergedWeightHistory: WeightMeasurement[] = (() => {
    const byKey = new Map<string, WeightMeasurement>();
    for (const item of [...(secondary.weightHistory ?? []), ...(primary.weightHistory ?? [])]) {
      const k = item.date || item.id;
      const prev = byKey.get(k);
      byKey.set(k, {
        ...(prev ?? item),
        ...item,
        photoDataUrl: item.photoDataUrl ?? prev?.photoDataUrl,
      });
    }
    return Array.from(byKey.values()).slice(-30);
  })();

  const mergedInventory: InventoryItem[] = (() => {
    const map = new Map<string, InventoryItem>();
    for (const it of [...(secondary.inventory ?? []), ...(primary.inventory ?? [])]) {
      const prev = map.get(it.id);
      map.set(it.id, {
        ...(prev ?? it),
        ...it,
        owned: Boolean(prev?.owned || it.owned),
        photoDataUrl: it.photoDataUrl ?? prev?.photoDataUrl,
      });
    }
    return Array.from(map.values());
  })();

  const mergedQuests: Quest[] = (() => {
    const map = new Map<string, Quest>();
    for (const q of [...(secondary.quests ?? []), ...(primary.quests ?? [])]) {
      const prev = map.get(q.id);
      map.set(q.id, {
        ...(prev ?? q),
        ...q,
        completedCount: Math.max(prev?.completedCount ?? 0, q.completedCount ?? 0),
        completedToday: Boolean(prev?.completedToday || q.completedToday),
      });
    }
    return Array.from(map.values());
  })();

  const mergedEventLog = mergeEventLogs(primary.eventLog ?? [], secondary.eventLog ?? []);
  const mergedFoodLog = mergeFoodLogs(primary.foodLog ?? [], secondary.foodLog ?? []);

  const parseIsoMs = (iso?: string): number | null => {
    if (!iso) return null;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : null;
  };
  const localSleepSetMs = parseIsoMs(localState.sleepManuallySetAt);
  const cloudSleepSetMs = parseIsoMs(cloudState.sleepManuallySetAt);
  const sleepWinner =
    localSleepSetMs !== null && cloudSleepSetMs !== null
      ? localSleepSetMs >= cloudSleepSetMs
        ? localState
        : cloudState
      : localSleepSetMs !== null
        ? localState
        : cloudSleepSetMs !== null
          ? cloudState
          : primary;
  const sleepFallback = sleepWinner === localState ? cloudState : localState;

  const mergedSleepByDate: Record<string, number> = {};
  const applyValidSleepHours = (src?: Record<string, number>) => {
    if (!src || typeof src !== 'object') return;
    for (const [dk, hrs] of Object.entries(src)) {
      if (typeof hrs === 'number' && Number.isFinite(hrs) && hrs > 0) {
        mergedSleepByDate[dk] = Number(hrs.toFixed(1));
      }
    }
  };
  applyValidSleepHours(sleepFallback.sleepByDate);
  applyValidSleepHours(sleepWinner.sleepByDate);

  const mergedSleepLogByDate: Record<string, SleepLogEntry> = {};
  const applyValidSleepLogs = (src?: Record<string, SleepLogEntry>) => {
    if (!src || typeof src !== 'object') return;
    for (const [dk, entry] of Object.entries(src)) {
      if (
        entry &&
        typeof entry === 'object' &&
        typeof entry.bedtime === 'string' &&
        entry.bedtime.trim().length > 0 &&
        typeof entry.wakeTime === 'string' &&
        entry.wakeTime.trim().length > 0 &&
        typeof entry.hours === 'number' &&
        Number.isFinite(entry.hours) &&
        entry.hours > 0
      ) {
        mergedSleepLogByDate[dk] = {
          bedtime: entry.bedtime,
          wakeTime: entry.wakeTime,
          hours: Number(entry.hours.toFixed(1)),
          ...(typeof entry.recordedAt === 'string' && entry.recordedAt
            ? { recordedAt: entry.recordedAt }
            : mergedSleepLogByDate[dk]?.recordedAt
              ? { recordedAt: mergedSleepLogByDate[dk].recordedAt }
              : {}),
        };
        if (mergedSleepByDate[dk] === undefined) {
          mergedSleepByDate[dk] = Number(entry.hours.toFixed(1));
        }
      }
    }
  };
  applyValidSleepLogs(sleepFallback.sleepLogByDate);
  applyValidSleepLogs(sleepWinner.sleepLogByDate);
  const todayKey = getLocalDateKey();
  const winnerTodaySleepLog = sleepWinner.sleepLogByDate?.[todayKey];
  const fallbackTodaySleepLog = sleepFallback.sleepLogByDate?.[todayKey];
  const winnerTodaySleep = sleepWinner.sleepByDate?.[todayKey] ?? winnerTodaySleepLog?.hours;
  const fallbackTodaySleep = sleepFallback.sleepByDate?.[todayKey] ?? fallbackTodaySleepLog?.hours;
  const resolvedSleepHours =
    typeof winnerTodaySleep === 'number' && Number.isFinite(winnerTodaySleep) && winnerTodaySleep > 0
      ? Number(winnerTodaySleep.toFixed(1))
      : sleepWinner.sleepManuallySetAt
        ? Number((sleepWinner.owner.sleepHours ?? primary.owner.sleepHours).toFixed(1))
        : typeof fallbackTodaySleep === 'number' &&
            Number.isFinite(fallbackTodaySleep) &&
            fallbackTodaySleep > 0
          ? Number(fallbackTodaySleep.toFixed(1))
          : Number((sleepWinner.owner.sleepHours ?? primary.owner.sleepHours).toFixed(1));
  const resolvedTodaySleepEntry = winnerTodaySleepLog ?? fallbackTodaySleepLog;
  const resolvedSleepWindow = resolvedTodaySleepEntry
    ? `${resolvedTodaySleepEntry.bedtime} → ${resolvedTodaySleepEntry.wakeTime}`
    : sleepWinner.sleepManuallySetAt
      ? sleepWinner.owner.sleepWindow
      : primary.owner.sleepWindow;
  const resolvedSleepManuallySetAt =
    sleepWinner.sleepManuallySetAt ?? sleepFallback.sleepManuallySetAt;

  const mergedPillarVariantsByDate: Record<string, Record<string, number>> = {
    ...(secondary.pillarVariantsByDate ?? {}),
    ...(primary.pillarVariantsByDate ?? {}),
  };
  const mergedPillarMicroModeByDate: Record<string, Record<string, boolean>> = {
    ...(secondary.pillarMicroModeByDate ?? {}),
    ...(primary.pillarMicroModeByDate ?? {}),
  };
  const mergedPillarArtifactsByDate: Record<string, Record<string, string>> = {};
  const allArtDates = new Set<string>([
    ...Object.keys(secondary.pillarArtifactsByDate ?? {}),
    ...Object.keys(primary.pillarArtifactsByDate ?? {}),
  ]);
  for (const dk of allArtDates) {
    mergedPillarArtifactsByDate[dk] = {
      ...(secondary.pillarArtifactsByDate?.[dk] ?? {}),
      ...(primary.pillarArtifactsByDate?.[dk] ?? {}),
    };
  }
  const mergedGoalArtifacts: GoalArtifact[] = mergeById(
    primary.goalArtifacts ?? [],
    secondary.goalArtifacts ?? []
  ).slice(0, 100);

  const mergedHabits = mergeHabits(primary.habits ?? [], secondary.habits ?? []);
  const mergedHabitComboClaims: Record<string, string> = mergeRecordNonEmpty(
    primary.habitComboClaims,
    secondary.habitComboClaims
  );
  const mergedDeferredItems: DeferredTaskItem[] = mergeById(
    primary.deferredItems ?? [],
    secondary.deferredItems ?? []
  ).slice(0, 50);

  const mergedMediaPermissions: MediaPermissionsState = {
    cameraConfirmed: Boolean(
      localState.mediaPermissions?.cameraConfirmed || cloudState.mediaPermissions?.cameraConfirmed
    ),
    micConfirmed: Boolean(
      localState.mediaPermissions?.micConfirmed || cloudState.mediaPermissions?.micConfirmed
    ),
    cameraConfirmedAt:
      primary.mediaPermissions?.cameraConfirmedAt ?? secondary.mediaPermissions?.cameraConfirmedAt,
    micConfirmedAt:
      primary.mediaPermissions?.micConfirmedAt ?? secondary.mediaPermissions?.micConfirmedAt,
  };

  const mergedLastCleanDayDate =
    [localState.relapseControl?.lastCleanDayDate, cloudState.relapseControl?.lastCleanDayDate]
      .filter((d): d is string => typeof d === 'string' && d.length > 0)
      .sort()
      .pop() ?? null;

  const mergedQuickActionStreaks: Record<string, { count: number; lastDate: string }> = {};
  const allStreakKeys = new Set<string>([
    ...Object.keys(localState.quickActionStreaks ?? {}),
    ...Object.keys(cloudState.quickActionStreaks ?? {}),
  ]);
  for (const key of allStreakKeys) {
    const a = localState.quickActionStreaks?.[key];
    const b = cloudState.quickActionStreaks?.[key];
    if (a && b) {
      mergedQuickActionStreaks[key] =
        a.lastDate > b.lastDate
          ? a
          : b.lastDate > a.lastDate
            ? b
            : { count: Math.max(a.count, b.count), lastDate: a.lastDate };
    } else if (a || b) {
      mergedQuickActionStreaks[key] = (a ?? b)!;
    }
  }

  const mergedQuickActionTodayCounts: Record<string, { date: string; count: number }> = {};
  const allTodayCountKeys = new Set<string>([
    ...Object.keys(localState.quickActionTodayCounts ?? {}),
    ...Object.keys(cloudState.quickActionTodayCounts ?? {}),
  ]);
  for (const key of allTodayCountKeys) {
    const a = localState.quickActionTodayCounts?.[key];
    const b = cloudState.quickActionTodayCounts?.[key];
    if (a && b) {
      mergedQuickActionTodayCounts[key] =
        a.date > b.date
          ? a
          : b.date > a.date
            ? b
            : { date: a.date, count: Math.max(a.count, b.count) };
    } else if (a || b) {
      mergedQuickActionTodayCounts[key] = (a ?? b)!;
    }
  }

  const mergedFinanceWeeklyFunnel = (() => {
    const a = localState.financeWeeklyFunnel;
    const b = cloudState.financeWeeklyFunnel;
    if (a && b) {
      if (a.weekStart > b.weekStart) return a;
      if (b.weekStart > a.weekStart) return b;
      const primaryFunnel = localIsNewer ? a : b;
      const secondaryFunnel = localIsNewer ? b : a;
      return {
        weekStart: a.weekStart,
        touches: Math.max(a.touches, b.touches),
        demos: Math.max(a.demos, b.demos),
        entries: mergeById(primaryFunnel.entries ?? [], secondaryFunnel.entries ?? []).slice(0, 12),
      };
    }
    return a ?? b;
  })();

  const mergedPersonalProfile = {
    pointASummary: preferNonEmptyString(
      primary.personalProfile?.pointASummary,
      secondary.personalProfile?.pointASummary
    ),
    focusMission: preferNonEmptyString(
      primary.personalProfile?.focusMission,
      secondary.personalProfile?.focusMission
    ),
    constraints: preferNonEmptyArray(
      primary.personalProfile?.constraints,
      secondary.personalProfile?.constraints
    ),
    priorities: preferNonEmptyArray(
      primary.personalProfile?.priorities,
      secondary.personalProfile?.priorities
    ),
    interests: preferNonEmptyArray(
      primary.personalProfile?.interests,
      secondary.personalProfile?.interests
    ),
    beacons: mergeById(
      primary.personalProfile?.beacons ?? [],
      secondary.personalProfile?.beacons ?? []
    ),
  };

  const mergedCustomPillarTasks = mergeRecordNonEmpty(
    primary.customPillarTasks,
    secondary.customPillarTasks
  );

  const mergedEveningReviewByDate = mergeRecordNonEmpty(
    primary.eveningReviewByDate,
    secondary.eveningReviewByDate
  );

  const mergedTaskImportanceById: Record<string, TaskImportance> = mergeRecordNonEmpty(
    primary.taskImportanceById,
    secondary.taskImportanceById
  );

  const mergedAiHqFavorites: AiHqFavoriteItem[] = mergeById(
    primary.aiHqFavorites ?? [],
    secondary.aiHqFavorites ?? []
  ).slice(0, 50);

  return {
    ...primary,
    owner: {
      ...secondary.owner,
      ...primary.owner,
      name: preferNonEmptyString(primary.owner?.name, secondary.owner?.name) || 'Владимир',
      startDate: preferNonEmptyString(primary.owner?.startDate, secondary.owner?.startDate),
      bodyFatPct: primary.owner?.bodyFatPct ?? secondary.owner?.bodyFatPct,
      chestCm: primary.owner?.chestCm ?? secondary.owner?.chestCm,
      waistCm: primary.owner?.waistCm ?? secondary.owner?.waistCm,
      armCm: primary.owner?.armCm ?? secondary.owner?.armCm,
      sleepHours: resolvedSleepHours,
      sleepWindow:
        preferNonEmptyString(resolvedSleepWindow, secondary.owner?.sleepWindow) ||
        '23:30 → 07:30',
    },
    personalProfile: mergedPersonalProfile,
    finance: {
      ...secondary.finance,
      ...primary.finance,
      debts: preferNonEmptyArray(primary.finance?.debts, secondary.finance?.debts),
      funds: preferNonEmptyArray(primary.finance?.funds, secondary.finance?.funds),
      quests: preferNonEmptyArray(primary.finance?.quests, secondary.finance?.quests),
    },
    profession: {
      ...secondary.profession,
      ...primary.profession,
      title: preferNonEmptyString(primary.profession?.title, secondary.profession?.title),
      rank: preferNonEmptyString(primary.profession?.rank, secondary.profession?.rank),
      skills: preferNonEmptyArray(primary.profession?.skills, secondary.profession?.skills),
    },
    youtube: {
      ...secondary.youtube,
      ...primary.youtube,
      channelName: preferNonEmptyString(primary.youtube?.channelName, secondary.youtube?.channelName),
      deadline: preferNonEmptyString(primary.youtube?.deadline, secondary.youtube?.deadline),
      subscribers: Math.max(localState.youtube?.subscribers ?? 0, cloudState.youtube?.subscribers ?? 0),
      watchHours: Math.max(localState.youtube?.watchHours ?? 0, cloudState.youtube?.watchHours ?? 0),
    },
    workoutProgram: preferNonEmptyArray(primary.workoutProgram, secondary.workoutProgram),
    version: Math.max(localState.version ?? 1, cloudState.version ?? 1),
    lastActiveDate: mergedLastActiveDate,
    totalXp: Math.max(localState.totalXp ?? 0, cloudState.totalXp ?? 0),
    streakDays: Math.max(localState.streakDays ?? 0, cloudState.streakDays ?? 0),
    todayWalkingMinutes: Math.max(
      localState.todayWalkingMinutes ?? 0,
      cloudState.todayWalkingMinutes ?? 0
    ),
    baseStats: mergedBaseStats,
    benchmarks: {
      pullups: Math.max(localState.benchmarks?.pullups ?? 0, cloudState.benchmarks?.pullups ?? 0),
      pullupsGoal: primary.benchmarks?.pullupsGoal ?? secondary.benchmarks?.pullupsGoal ?? 5,
      pushups: Math.max(localState.benchmarks?.pushups ?? 0, cloudState.benchmarks?.pushups ?? 0),
      squats60s: Math.max(
        localState.benchmarks?.squats60s ?? 0,
        cloudState.benchmarks?.squats60s ?? 0
      ),
    },
    foodLog: mergedFoodLog,
    eventLog: mergedEventLog,
    thoughts: mergeById(primary.thoughts ?? [], secondary.thoughts ?? []).slice(0, 30),
    workoutHistory: mergeById(primary.workoutHistory ?? [], secondary.workoutHistory ?? []),
    weightHistory: mergedWeightHistory,
    inventory: mergedInventory,
    quests: mergedQuests,
    books: mergeBooks(localState.books ?? [], cloudState.books ?? [], localIsNewer),
    booksHonestResetDone: true,
    dailyPillarsByDate: mergedDailyPillars,
    dailyRecordedAtByDate:
      Object.keys(mergedDailyRecordedAtByDate).length > 0 ? mergedDailyRecordedAtByDate : undefined,
    mainStepByDate: mergedMainStep,
    pillarVariantsByDate:
      Object.keys(mergedPillarVariantsByDate).length > 0 ? mergedPillarVariantsByDate : undefined,
    pillarMicroModeByDate:
      Object.keys(mergedPillarMicroModeByDate).length > 0 ? mergedPillarMicroModeByDate : undefined,
    pillarArtifactsByDate:
      Object.keys(mergedPillarArtifactsByDate).length > 0 ? mergedPillarArtifactsByDate : undefined,
    goalArtifacts: mergedGoalArtifacts.length > 0 ? mergedGoalArtifacts : undefined,
    sleepByDate: mergedSleepByDate,
    sleepLogByDate:
      Object.keys(mergedSleepLogByDate).length > 0 ? mergedSleepLogByDate : undefined,
    sleepManuallySetAt: resolvedSleepManuallySetAt,
    dec1SleepAndFoodApplied: true,
    quickActionLog: mergeById(
      primary.quickActionLog ?? [],
      secondary.quickActionLog ?? []
    ).slice(0, 100),
    quickActionStreaks: mergedQuickActionStreaks,
    quickActionTodayCounts: mergedQuickActionTodayCounts,
    eveningReviewByDate:
      Object.keys(mergedEveningReviewByDate).length > 0 ? mergedEveningReviewByDate : undefined,
    financeWeeklyFunnel: mergedFinanceWeeklyFunnel,
    habits: mergedHabits.length > 0 ? mergedHabits : undefined,
    habitComboClaims:
      Object.keys(mergedHabitComboClaims).length > 0 ? mergedHabitComboClaims : undefined,
    habitComboPriorityOrder: preferNonEmptyArray(
      primary.habitComboPriorityOrder,
      secondary.habitComboPriorityOrder
    ),
    taskImportanceById:
      Object.keys(mergedTaskImportanceById).length > 0 ? mergedTaskImportanceById : undefined,
    deferredItems: mergedDeferredItems.length > 0 ? mergedDeferredItems : undefined,
    mediaPermissions: mergedMediaPermissions,
    aiHqFavorites: mergedAiHqFavorites.length > 0 ? mergedAiHqFavorites : undefined,
    avatar3d: (() => {
      const a = localState.avatar3d;
      const b = cloudState.avatar3d;
      if (a && b) {
        const aMs = a.updatedAt ? Date.parse(a.updatedAt) : NaN;
        const bMs = b.updatedAt ? Date.parse(b.updatedAt) : NaN;
        if (Number.isFinite(aMs) && Number.isFinite(bMs)) {
          return aMs >= bMs ? a : b;
        }
        return primary.avatar3d ?? secondary.avatar3d;
      }
      return a ?? b;
    })(),
    customPillarTasks: mergedCustomPillarTasks,
    relapseControl: {
      ...primary.relapseControl,
      cleanDaysStreak: Math.max(
        localState.relapseControl?.cleanDaysStreak ?? 0,
        cloudState.relapseControl?.cleanDaysStreak ?? 0
      ),
      lastCleanDayDate: mergedLastCleanDayDate,
      totalRelapsesCount: Math.max(
        localState.relapseControl?.totalRelapsesCount ?? 0,
        cloudState.relapseControl?.totalRelapsesCount ?? 0
      ),
      history: (() => {
        const merged = mergeById(
          primary.relapseControl?.history ?? [],
          secondary.relapseControl?.history ?? []
        );
        const secById = new Map(
          (secondary.relapseControl?.history ?? []).map((r) => [r.id, r])
        );
        return merged
          .map((item) => {
            const other = secById.get(item.id);
            if (!other) return item;
            const aDates = item.recoveryProgress?.step3AnchorStreak?.completedDates ?? [];
            const bDates = other.recoveryProgress?.step3AnchorStreak?.completedDates ?? [];
            const unionDates = Array.from(new Set([...aDates, ...bDates])).sort();
            const mergedProgress =
              item.recoveryProgress || other.recoveryProgress
                ? {
                    step1DigitalSilenceSleep: item.recoveryProgress?.step1DigitalSilenceSleep?.completed
                      ? item.recoveryProgress.step1DigitalSilenceSleep
                      : (other.recoveryProgress?.step1DigitalSilenceSleep ?? { completed: false }),
                    step2RootCausePhysical: item.recoveryProgress?.step2RootCausePhysical?.completed
                      ? item.recoveryProgress.step2RootCausePhysical
                      : (other.recoveryProgress?.step2RootCausePhysical ?? { completed: false }),
                    step3AnchorStreak: {
                      targetDays: Math.max(
                        item.recoveryProgress?.step3AnchorStreak?.targetDays ?? 2,
                        other.recoveryProgress?.step3AnchorStreak?.targetDays ?? 2
                      ),
                      completedDates: unionDates,
                      proofsByDate: {
                        ...(other.recoveryProgress?.step3AnchorStreak?.proofsByDate ?? {}),
                        ...(item.recoveryProgress?.step3AnchorStreak?.proofsByDate ?? {}),
                      },
                      completed: Boolean(
                        item.recoveryProgress?.step3AnchorStreak?.completed ||
                          other.recoveryProgress?.step3AnchorStreak?.completed
                      ),
                      completedAt:
                        item.recoveryProgress?.step3AnchorStreak?.completedAt ??
                        other.recoveryProgress?.step3AnchorStreak?.completedAt,
                    },
                  }
                : undefined;
            return {
              ...item,
              resolved: Boolean(item.resolved || other.resolved),
              resolvedAt: item.resolvedAt ?? other.resolvedAt,
              recoveryProof: item.recoveryProof ?? other.recoveryProof,
              ...(mergedProgress ? { recoveryProgress: mergedProgress } : {}),
            };
          })
          .slice(0, 50);
      })(),
    },
    lastSavedAt: (() => {
      const localMs = parseIsoMs(localState.lastSavedAt);
      const cloudMs = parseIsoMs(cloudState.lastSavedAt);
      if (localMs !== null && cloudMs !== null) {
        return localMs >= cloudMs ? localState.lastSavedAt! : cloudState.lastSavedAt!;
      }
      if (localMs !== null) return localState.lastSavedAt!;
      if (cloudMs !== null) return cloudState.lastSavedAt!;
      return new Date().toISOString();
    })(),
  };
}

export type CanonicalDriveSyncResult =
  | {
      blocked: false;
      file: DriveFileItem;
      meta: DriveSyncMeta;
    }
  | {
      blocked: true;
      file: DriveFileItem;
      cloudJson: string;
      cloudState: Partial<PlayerState>;
      risk: CloudRegressionRisk;
    };

/**
 * Updates (or creates if missing) the canonical greedy-games-rpg-sync.json inside
 * Greedy Games RPG OS Backups and updates non-sensitive metadata in localStorage.
 * When guardAgainstRegression is enabled, inspects the existing cloud file first and
 * blocks overwrite if cloud holds more today meals, completed pillars, chronicle events, or XP.
 */
export async function syncStateToDriveCanonicalFile(
  accessToken: string,
  jsonContent: string,
  cachedMeta?: DriveSyncMeta | null,
  options?: {
    guardAgainstRegression?: boolean;
    localState?: PlayerState;
    todayDateKey?: string;
  }
): Promise<CanonicalDriveSyncResult> {
  const metaSnapshot = cachedMeta ?? loadDriveSyncMeta();

  let targetFile: DriveFileItem | null = null;
  let resolvedFolder: DriveFileItem | null = null;

  if (options?.guardAgainstRegression && options.localState) {
    // Locate existing canonical file before any overwrite
    if (metaSnapshot?.fileId && metaSnapshot.lastFileName === DRIVE_SYNC_FILENAME) {
      targetFile = {
        id: metaSnapshot.fileId,
        name: DRIVE_SYNC_FILENAME,
        mimeType: 'application/json',
        modifiedTime: metaSnapshot.lastSyncedAt,
      };
    } else {
      resolvedFolder = await findBackupFolder(accessToken);
      if (resolvedFolder) {
        const folderFiles = await listDriveFiles(accessToken, {
          folderId: resolvedFolder.id,
          pageSize: 25,
        });
        targetFile = folderFiles.find((f) => f.name === DRIVE_SYNC_FILENAME) ?? null;
      }
    }

    if (targetFile) {
      try {
        const cloudJson = await downloadDriveFileText(accessToken, targetFile.id);
        const cloudParsed = JSON.parse(cloudJson) as Partial<PlayerState>;
        if (cloudParsed && typeof cloudParsed === 'object' && cloudParsed.owner) {
          const risk = detectCloudDataLossRisk(
            options.localState,
            cloudParsed,
            options.todayDateKey ?? getLocalDateKey()
          );
          if (risk.hasRisk) {
            return {
              blocked: true,
              file: targetFile,
              cloudJson,
              cloudState: cloudParsed,
              risk,
            };
          }
        }
      } catch (err) {
        if (err instanceof DriveAuthExpiredError) {
          throw err;
        }
        // If cached fileId no longer exists (404), fall through to folder lookup
        targetFile = null;
      }
    }
  }

  // Fast path: update cached or verified canonical file ID directly
  const fastFileId = targetFile?.id ?? (metaSnapshot?.lastFileName === DRIVE_SYNC_FILENAME ? metaSnapshot.fileId : undefined);
  if (fastFileId) {
    const res = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fastFileId)}?uploadType=media&fields=id,name,mimeType,modifiedTime,size`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: jsonContent,
      }
    );
    if (res.status === 401) {
      cachedAccessToken = null;
      autoSyncConfirmedInSession = false;
      broadcastDriveAuthChange();
      throw new DriveAuthExpiredError();
    }
    if (res.ok) {
      const updated = (await res.json()) as DriveFileItem;
      const nextMeta = updateDriveSyncMeta({
        lastSyncedAt: updated.modifiedTime ?? new Date().toISOString(),
        lastFileName: updated.name,
        fileId: updated.id,
        folderName: resolvedFolder?.name ?? metaSnapshot?.folderName ?? DRIVE_BACKUP_FOLDER_NAME,
        folderId: resolvedFolder?.id ?? metaSnapshot?.folderId,
      });
      return { blocked: false, file: updated, meta: nextMeta };
    }
    // If file was deleted/moved (404/403), fall through to folder lookup & recreate
  }

  const folder = resolvedFolder ?? (await findOrCreateBackupFolder(accessToken));
  const folderFiles = await listDriveFiles(accessToken, {
    folderId: folder.id,
    pageSize: 25,
  });
  const existingCanonical = folderFiles.find((f) => f.name === DRIVE_SYNC_FILENAME);

  if (existingCanonical && options?.guardAgainstRegression && options.localState && !targetFile) {
    try {
      const cloudJson = await downloadDriveFileText(accessToken, existingCanonical.id);
      const cloudParsed = JSON.parse(cloudJson) as Partial<PlayerState>;
      if (cloudParsed && typeof cloudParsed === 'object' && cloudParsed.owner) {
        const risk = detectCloudDataLossRisk(
          options.localState,
          cloudParsed,
          options.todayDateKey ?? getLocalDateKey()
        );
        if (risk.hasRisk) {
          return {
            blocked: true,
            file: existingCanonical,
            cloudJson,
            cloudState: cloudParsed,
            risk,
          };
        }
      }
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        throw err;
      }
    }
  }

  const savedFile = existingCanonical
    ? await updateDriveFileContent(accessToken, existingCanonical.id, jsonContent)
    : await uploadJsonBackupToDrive(accessToken, DRIVE_SYNC_FILENAME, jsonContent, folder.id);

  const nextMeta = updateDriveSyncMeta({
    lastSyncedAt: savedFile.modifiedTime ?? new Date().toISOString(),
    lastFileName: savedFile.name,
    folderName: folder.name,
    folderId: folder.id,
    fileId: savedFile.id,
    accountEmail: auth.currentUser?.email ?? metaSnapshot?.accountEmail,
    accountName: auth.currentUser?.displayName ?? metaSnapshot?.accountName,
  });

  return { blocked: false, file: savedFile, meta: nextMeta };
}

export async function downloadDriveFileText(
  accessToken: string,
  fileId: string
): Promise<string> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );
  await ensureOkResponse(res);
  return res.text();
}

export async function listDriveGlbFiles(
  accessToken: string,
  options?: { query?: string; pageSize?: number }
): Promise<DriveFileItem[]> {
  const clauses: string[] = [
    'trashed = false',
    "mimeType != 'application/vnd.google-apps.folder'",
    "(name contains '.glb' or name contains '.GLB' or mimeType = 'model/gltf-binary')",
  ];
  const safeQuery = options?.query?.trim();
  if (safeQuery) {
    clauses.push(`name contains '${escapeDriveQueryValue(safeQuery)}'`);
  }
  const params = new URLSearchParams({
    q: clauses.join(' and '),
    fields: 'files(id,name,mimeType,modifiedTime,size)',
    orderBy: 'modifiedTime desc',
    pageSize: String(options?.pageSize ?? 25),
  });
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  await ensureOkResponse(res);
  const data = (await res.json()) as { files?: DriveFileItem[] };
  return Array.isArray(data.files) ? data.files : [];
}

export async function downloadDriveFileArrayBuffer(
  accessToken: string,
  fileId: string
): Promise<ArrayBuffer> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );
  await ensureOkResponse(res);
  return res.arrayBuffer();
}

export async function deleteDriveFile(accessToken: string, fileId: string): Promise<void> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );
  await ensureOkResponse(res);
}
