import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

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

export interface DriveSyncMeta {
  lastSyncedAt: string;
  lastFileName: string;
  folderName: string;
}

export function loadDriveStartupSyncEnabled(): boolean {
  try {
    return localStorage.getItem(DRIVE_STARTUP_SYNC_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveDriveStartupSyncEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(DRIVE_STARTUP_SYNC_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota/privacy failures
  }
}

export function loadDriveSyncMeta(): DriveSyncMeta | null {
  try {
    const raw = localStorage.getItem(DRIVE_SYNC_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DriveSyncMeta>;
    if (
      parsed &&
      typeof parsed.lastSyncedAt === 'string' &&
      typeof parsed.lastFileName === 'string'
    ) {
      return {
        lastSyncedAt: parsed.lastSyncedAt,
        lastFileName: parsed.lastFileName,
        folderName:
          typeof parsed.folderName === 'string' && parsed.folderName.trim()
            ? parsed.folderName
            : DRIVE_BACKUP_FOLDER_NAME,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveDriveSyncMeta(meta: DriveSyncMeta): void {
  try {
    localStorage.setItem(DRIVE_SYNC_META_KEY, JSON.stringify(meta));
  } catch {
    // Ignore storage quota/privacy failures
  }
}

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}

// Flag to indicate if we are in the middle of a sign-in flow.
let isSigningIn = false;
// Cache the OAuth access token strictly in memory (never in localStorage/sessionStorage).
let cachedAccessToken: string | null = null;

function broadcastDriveAuthChange(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(DRIVE_AUTH_EVENT));
  }
}

export const getCurrentAuthUser = (): User | null => auth.currentUser;

export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  const syncCurrentState = (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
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
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Не удалось получить токен доступа Google Drive.');
    }

    cachedAccessToken = credential.accessToken;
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
    super('Сессия Google Drive истекла. Войдите через Google повторно.');
    this.name = 'DriveAuthExpiredError';
  }
}

async function ensureOkResponse(res: Response): Promise<Response> {
  if (res.status === 401) {
    cachedAccessToken = null;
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
  return Array.isArray(data.files) && data.files.length > 0 ? data.files[0] : null;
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
  return (await res.json()) as DriveFileItem;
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
  return canonical ?? jsonFiles[0];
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
