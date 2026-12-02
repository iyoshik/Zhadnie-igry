import React, { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
  FolderSync,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { PlayerState } from '../types/rpg';
import {
  compareLocalVsDriveTimestamps,
  deepMergePlayerStates,
  deleteDriveFile,
  downloadDriveFileText,
  DRIVE_AUTH_EVENT,
  DRIVE_BACKUP_FOLDER_NAME,
  DRIVE_SYNC_FILENAME,
  DriveAuthExpiredError,
  findBackupFolder,
  findLatestSyncBackupInFolder,
  findOrCreateBackupFolder,
  getAccessToken,
  googleSignIn,
  initAuth,
  listDriveFiles,
  loadDriveStartupSyncEnabled,
  loadDriveSyncMeta,
  logoutGoogle,
  saveDriveStartupSyncEnabled,
  updateDriveFileContent,
  updateDriveSyncMeta,
  uploadJsonBackupToDrive,
  type DriveFileItem,
  type DriveSyncMeta,
} from '../utils/googleDrive';
import type { DriveAutoSyncInfo } from './StartupDriveSyncBanner';
import { soundEngine } from '../utils/sound';

interface GoogleDrivePanelProps {
  state: PlayerState;
  autoSyncInfo: DriveAutoSyncInfo;
  onConfirmSessionAutoSync: (enabled: boolean) => void;
  onImportBackup: (
    jsonText: string,
    options?: { fromDrive?: boolean; fallbackTimestamp?: string; mergeWithLocal?: boolean }
  ) => { ok: boolean; mergedState?: PlayerState; error?: string };
}

type FilterMode = 'folder' | 'backups' | 'all';

type PendingConfirmation =
  | {
      kind: 'sync_overwrite';
      file: DriveFileItem;
      folderId: string;
    }
  | {
      kind: 'overwrite';
      file: DriveFileItem;
    }
  | {
      kind: 'delete';
      file: DriveFileItem;
    }
  | {
      kind: 'restore';
      file: DriveFileItem;
    }
  | {
      kind: 'confirm_autosync';
    };

function formatFileSize(bytesStr?: string): string {
  if (!bytesStr) return '';
  const bytes = Number(bytesStr);
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

function formatDriveDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isJsonDriveFile(file: DriveFileItem): boolean {
  return (
    file.mimeType === 'application/json' ||
    file.name.toLowerCase().endsWith('.json')
  );
}

function buildTimestampedBackupName(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}`;
  return `greedy-games-rpg-backup-${stamp}.json`;
}

export const GoogleDrivePanel: React.FC<GoogleDrivePanelProps> = ({
  state,
  autoSyncInfo,
  onConfirmSessionAutoSync,
  onImportBackup,
}) => {
  const [needsAuth, setNeedsAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [persistedUser, setPersistedUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const [backupFolder, setBackupFolder] = useState<DriveFileItem | null>(null);
  const [files, setFiles] = useState<DriveFileItem[]>([]);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isBusy, setIsBusy] = useState(false);

  const [startupSyncEnabled, setStartupSyncEnabled] = useState<boolean>(() =>
    loadDriveStartupSyncEnabled()
  );
  const [syncMeta, setSyncMeta] = useState<DriveSyncMeta | null>(() => loadDriveSyncMeta());

  const [filterMode, setFilterMode] = useState<FilterMode>('folder');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);

  const persistSyncMeta = useCallback(
    (patch: Partial<DriveSyncMeta>) => {
      const nextMeta = updateDriveSyncMeta({
        lastSyncedAt: new Date().toISOString(),
        folderName: DRIVE_BACKUP_FOLDER_NAME,
        ...patch,
      });
      setSyncMeta(nextMeta);
    },
    []
  );

  const loadFiles = useCallback(
    async (
      overrideToken?: string,
      mode?: FilterMode,
      query?: string,
      overrideFolder?: DriveFileItem | null
    ) => {
      const activeToken = overrideToken ?? token ?? (await getAccessToken());
      if (!activeToken) {
        setNeedsAuth(true);
        return;
      }
      const targetMode = mode ?? filterMode;
      const targetQuery = query ?? searchQuery;
      setIsLoadingFiles(true);
      try {
        let resolvedFolder = overrideFolder !== undefined ? overrideFolder : backupFolder;
        if (!resolvedFolder) {
          resolvedFolder = await findBackupFolder(activeToken);
          setBackupFolder(resolvedFolder);
        }

        if (targetMode === 'folder') {
          if (!resolvedFolder) {
            setFiles([]);
            return;
          }
          const list = await listDriveFiles(activeToken, {
            folderId: resolvedFolder.id,
            query: targetQuery,
            pageSize: 25,
          });
          setFiles(list);
          return;
        }

        const list = await listDriveFiles(activeToken, {
          onlyBackups: targetMode === 'backups',
          query: targetQuery,
          pageSize: 25,
        });
        setFiles(list);
      } catch (err) {
        if (err instanceof DriveAuthExpiredError) {
          setToken(null);
          setNeedsAuth(true);
        }
        setStatusMessage({
          kind: 'err',
          text:
            err instanceof Error
              ? err.message
              : 'Не удалось загрузить список файлов Google Drive.',
        });
      } finally {
        setIsLoadingFiles(false);
      }
    },
    [backupFolder, filterMode, searchQuery, token]
  );

  useEffect(() => {
    const unsubscribe = initAuth(
      (authedUser, accessToken) => {
        setUser(authedUser);
        setPersistedUser(authedUser);
        setToken(accessToken);
        setNeedsAuth(false);
        setSyncMeta(loadDriveSyncMeta());
      },
      (remembered) => {
        setUser(null);
        setPersistedUser(remembered);
        setToken(null);
        setNeedsAuth(true);
        setBackupFolder(null);
        setFiles([]);
        setSyncMeta(loadDriveSyncMeta());
      }
    );

    const handleSyncEvent = () => {
      setSyncMeta(loadDriveSyncMeta());
      setStartupSyncEnabled(loadDriveStartupSyncEnabled());
    };
    window.addEventListener(DRIVE_AUTH_EVENT, handleSyncEvent);

    return () => {
      unsubscribe();
      window.removeEventListener(DRIVE_AUTH_EVENT, handleSyncEvent);
    };
  }, []);

  useEffect(() => {
    if (!needsAuth && token) {
      void loadFiles(token, filterMode, searchQuery);
    }
    // Intentionally triggered when auth or filter mode changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsAuth, token, filterMode]);

  const handleToggleStartupSync = () => {
    soundEngine.playClick();
    setStartupSyncEnabled((prev) => {
      const next = !prev;
      saveDriveStartupSyncEnabled(next);
      return next;
    });
  };

  const handleToggleAutoSync = () => {
    soundEngine.playClick();
    if (autoSyncInfo.confirmedInSession) {
      onConfirmSessionAutoSync(false);
      setStatusMessage({
        kind: 'ok',
        text: 'Автосинхронизация в этой сессии выключена. Локальные сохранения продолжают работать.',
      });
      return;
    }
    setPendingConfirm({ kind: 'confirm_autosync' });
  };

  const handleLogin = async () => {
    soundEngine.playClick();
    setIsLoggingIn(true);
    setStatusMessage(null);
    try {
      const result = await googleSignIn();
      setUser(result.user);
      setPersistedUser(result.user);
      setToken(result.accessToken);
      setNeedsAuth(false);
      const folder = await findBackupFolder(result.accessToken);
      setBackupFolder(folder);
      setSyncMeta(loadDriveSyncMeta());
      setStatusMessage({
        kind: 'ok',
        text: `Доступ к Google Drive активен (${result.user.email ?? result.user.displayName ?? 'аккаунт Google'}).`,
      });
      await loadFiles(result.accessToken, filterMode, searchQuery, folder);
    } catch (err) {
      setStatusMessage({
        kind: 'err',
        text:
          err instanceof Error
            ? `Вход через Google отменён или не удался: ${err.message}`
            : 'Не удалось выполнить вход через Google.',
      });
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    soundEngine.playClick();
    onConfirmSessionAutoSync(false);
    await logoutGoogle();
    setUser(null);
    setPersistedUser(null);
    setToken(null);
    setNeedsAuth(true);
    setBackupFolder(null);
    setFiles([]);
    setPendingConfirm(null);
    setSyncMeta(loadDriveSyncMeta());
    setStatusMessage({
      kind: 'ok',
      text: 'Сессия Google Drive завершена. Локальные данные в браузере сохранены.',
    });
  };

  // Primary "Sync with Google Drive": saves JSON backup into dedicated folder (prompts confirmation before overwriting existing sync file)
  const handleSyncToDedicatedFolder = async () => {
    const activeToken = token ?? (await getAccessToken());
    if (!activeToken) {
      setNeedsAuth(true);
      return;
    }
    soundEngine.playClick();
    setIsBusy(true);
    setStatusMessage(null);
    try {
      const folder = await findOrCreateBackupFolder(activeToken);
      setBackupFolder(folder);

      const folderFiles = await listDriveFiles(activeToken, {
        folderId: folder.id,
        pageSize: 25,
      });
      const existingSyncFile = folderFiles.find((f) => f.name === DRIVE_SYNC_FILENAME);

      if (existingSyncFile) {
        setPendingConfirm({
          kind: 'sync_overwrite',
          file: existingSyncFile,
          folderId: folder.id,
        });
        return;
      }

      const jsonContent = JSON.stringify(state, null, 2);
      const created = await uploadJsonBackupToDrive(
        activeToken,
        DRIVE_SYNC_FILENAME,
        jsonContent,
        folder.id
      );
      soundEngine.playXpGain();
      persistSyncMeta({
        lastFileName: created.name,
        fileId: created.id,
        folderId: folder.id,
        folderName: folder.name,
        lastSyncedAt: created.modifiedTime ?? new Date().toISOString(),
      });
      setStatusMessage({
        kind: 'ok',
        text: `Бэкап «${created.name}» сохранён в папку «${folder.name}» на Google Drive.`,
      });
      await loadFiles(activeToken, filterMode, searchQuery, folder);
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        setToken(null);
        setNeedsAuth(true);
      }
      soundEngine.playError();
      setStatusMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Ошибка синхронизации с Google Drive.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  // Save a brand new timestamped snapshot inside the dedicated folder (non-destructive create)
  const handleSaveSnapshotToFolder = async (overrideFolderId?: string) => {
    const activeToken = token ?? (await getAccessToken());
    if (!activeToken) {
      setNeedsAuth(true);
      return;
    }
    soundEngine.playClick();
    setPendingConfirm(null);
    setIsBusy(true);
    setStatusMessage(null);
    try {
      const folder = overrideFolderId
        ? backupFolder ?? (await findOrCreateBackupFolder(activeToken))
        : await findOrCreateBackupFolder(activeToken);
      setBackupFolder(folder);

      const filename = buildTimestampedBackupName();
      const jsonContent = JSON.stringify(state, null, 2);
      const created = await uploadJsonBackupToDrive(
        activeToken,
        filename,
        jsonContent,
        folder.id
      );
      soundEngine.playXpGain();
      persistSyncMeta({
        lastFileName: created.name,
        folderId: folder.id,
        folderName: folder.name,
        lastSyncedAt: created.modifiedTime ?? new Date().toISOString(),
      });
      setStatusMessage({
        kind: 'ok',
        text: `Снимок «${created.name}» добавлен в папку «${folder.name}».`,
      });
      await loadFiles(activeToken, filterMode, searchQuery, folder);
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        setToken(null);
        setNeedsAuth(true);
      }
      soundEngine.playError();
      setStatusMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Ошибка сохранения снимка в Google Drive.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  // Fetch latest backup from the dedicated folder and ask confirmation before restoring
  const handleFetchLatestFromFolder = async () => {
    const activeToken = token ?? (await getAccessToken());
    if (!activeToken) {
      setNeedsAuth(true);
      return;
    }
    soundEngine.playClick();
    setIsBusy(true);
    setStatusMessage(null);
    try {
      const folder = backupFolder ?? (await findBackupFolder(activeToken));
      setBackupFolder(folder);
      if (!folder) {
        setStatusMessage({
          kind: 'err',
          text: `Папка «${DRIVE_BACKUP_FOLDER_NAME}» ещё не создана в Google Drive. Сначала нажмите «Синхронизировать в папку».`,
        });
        return;
      }
      const latest = await findLatestSyncBackupInFolder(activeToken, folder.id);
      if (!latest) {
        setStatusMessage({
          kind: 'err',
          text: `В папке «${folder.name}» пока нет JSON-бэкапов.`,
        });
        return;
      }
      setPendingConfirm({ kind: 'restore', file: latest });
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        setToken(null);
        setNeedsAuth(true);
      }
      soundEngine.playError();
      setStatusMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Ошибка поиска бэкапа в Google Drive.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleExecuteConfirmedAction = async () => {
    if (!pendingConfirm) return;
    const action = pendingConfirm;
    setPendingConfirm(null);

    if (action.kind === 'confirm_autosync') {
      onConfirmSessionAutoSync(true);
      setStatusMessage({
        kind: 'ok',
        text: `Автосинхронизация с «${DRIVE_SYNC_FILENAME}» включена на эту сессию.`,
      });
      return;
    }

    const activeToken = token ?? (await getAccessToken());
    if (!activeToken) {
      setNeedsAuth(true);
      return;
    }

    setIsBusy(true);
    setStatusMessage(null);
    try {
      if (action.kind === 'sync_overwrite' || action.kind === 'overwrite') {
        const jsonContent = JSON.stringify(state, null, 2);
        const updated = await updateDriveFileContent(activeToken, action.file.id, jsonContent);
        soundEngine.playXpGain();
        persistSyncMeta({
          lastFileName: updated.name,
          fileId: updated.id,
          lastSyncedAt: updated.modifiedTime ?? new Date().toISOString(),
        });
        setStatusMessage({
          kind: 'ok',
          text: `Файл «${action.file.name}» в Google Drive обновлён текущим прогрессом.`,
        });
        await loadFiles(activeToken, filterMode, searchQuery);
      } else if (action.kind === 'delete') {
        await deleteDriveFile(activeToken, action.file.id);
        soundEngine.playClick();
        setStatusMessage({
          kind: 'ok',
          text: `Файл «${action.file.name}» удалён из Google Drive.`,
        });
        setFiles((prev) => prev.filter((f) => f.id !== action.file.id));
      } else if (action.kind === 'restore') {
        const content = await downloadDriveFileText(activeToken, action.file.id);
        const res = onImportBackup(content, {
          fromDrive: true,
          fallbackTimestamp: action.file.modifiedTime,
        });
        if (res.ok) {
          persistSyncMeta({
            lastFileName: action.file.name,
            fileId: action.file.id,
            lastSyncedAt: action.file.modifiedTime ?? new Date().toISOString(),
          });
          setStatusMessage({
            kind: 'ok',
            text: `Прогресс восстановлен из Google Drive («${action.file.name}»).`,
          });
        } else {
          setStatusMessage({
            kind: 'err',
            text: res.error ?? 'Выбранный файл не является корректным JSON-бэкапом RPG OS.',
          });
        }
      }
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        setToken(null);
        setNeedsAuth(true);
      }
      soundEngine.playError();
      setStatusMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Операция с Google Drive не удалась.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const rememberedEmail = syncMeta?.accountEmail ?? persistedUser?.email ?? undefined;
  const effectiveLastSyncedAt = autoSyncInfo.lastSyncedAt ?? syncMeta?.lastSyncedAt;

  const restoreTimestampWarning =
    pendingConfirm?.kind === 'restore'
      ? compareLocalVsDriveTimestamps(state.lastSavedAt, pendingConfirm.file.modifiedTime)
      : null;

  return (
    <div
      id="google-drive-panel"
      className="deco-panel rounded-xl p-4 sm:p-5 space-y-3.5 border-[#d4af37]/40"
    >
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="space-y-1">
          <h3 className="font-display text-xl font-bold text-[#f5d77f] flex items-center gap-2">
            <FolderSync className="w-5 h-5 text-[#d4af37] shrink-0" />
            <span>Синхронизация с Google Drive</span>
          </h3>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1 text-slate-300">
              <Folder className="w-3.5 h-3.5 text-[#d4af37]" />
              <span>
                Папка: {backupFolder?.name ?? syncMeta?.folderName ?? DRIVE_BACKUP_FOLDER_NAME}
              </span>
            </span>
            {effectiveLastSyncedAt && (
              <span className="font-mono text-[11px] text-emerald-300/90">
                · Последняя синхр.: {formatDriveDate(effectiveLastSyncedAt)} (
                {syncMeta?.lastFileName ?? DRIVE_SYNC_FILENAME})
              </span>
            )}
          </div>
        </div>

        {!needsAuth && user && (
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono text-emerald-300 bg-emerald-950/40 border border-emerald-500/35 rounded-md px-2 py-1 truncate max-w-[200px]">
              {user.email ?? user.displayName ?? 'Google подключён'}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              disabled={isBusy}
              className="btn-3d-navy min-h-[34px] px-2.5 rounded-lg text-[11px] text-slate-300 hover:text-rose-300 flex items-center gap-1 whitespace-nowrap"
              title="Выйти из Google Drive"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Выйти</span>
            </button>
          </div>
        )}
      </div>

      {/* Startup Fetch Preference Toggle (ON by default) */}
      <div className="rounded-lg bg-[#060a14]/75 border border-slate-800 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-slate-100">
            Загружать бэкап из Google Drive при старте
          </div>
          <p className="text-[11px] text-slate-400 leading-snug">
            Включено по умолчанию с Hydration Lock и слиянием без потерь: при старте сначала читается и объединяется состояние из Drive и IndexedDB, поэтому пустая или старая копия никогда не затрёт ваш прогресс.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={startupSyncEnabled}
          onClick={handleToggleStartupSync}
          className={`min-h-[32px] px-3 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
            startupSyncEnabled
              ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200'
              : 'bg-[#080f20] border-slate-700 text-slate-400 hover:text-slate-200'
          }`}
        >
          {startupSyncEnabled ? 'При старте: ВКЛ' : 'При старте: ВЫКЛ'}
        </button>
      </div>

      {/* Session Auto-Sync Control (One-time confirmation per session, then debounced auto-save) */}
      {!needsAuth && (
        <div className="rounded-lg bg-[#060a14]/75 border border-[#d4af37]/30 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#f5d77f] shrink-0" />
              <span>Автообновление «{DRIVE_SYNC_FILENAME}» после изменений</span>
            </div>
            <p className="text-[11px] text-slate-400 leading-snug">
              {autoSyncInfo.status === 'syncing'
                ? 'Сохраняем изменения в Google Drive...'
                : autoSyncInfo.confirmedInSession
                  ? `Активно в текущей сессии — изменения книг, хроники и настроек автоматически записываются в Drive.${
                      effectiveLastSyncedAt
                        ? ` Последняя запись: ${formatDriveDate(effectiveLastSyncedAt)}.`
                        : ''
                    }`
                  : 'Подтвердите один раз за сессию, чтобы изменения книг, хроники и настроек автоматически обновляли файл в Drive.'}
            </p>
            {autoSyncInfo.errorMessage && (
              <p className="text-[11px] text-rose-300">{autoSyncInfo.errorMessage}</p>
            )}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoSyncInfo.confirmedInSession}
            onClick={handleToggleAutoSync}
            disabled={isBusy}
            className={`min-h-[32px] px-3 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              autoSyncInfo.confirmedInSession
                ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200'
                : 'bg-[#d4af37]/15 border-[#d4af37]/60 text-[#f5d77f] hover:bg-[#d4af37]/25'
            }`}
          >
            {autoSyncInfo.status === 'syncing'
              ? 'Сохранение...'
              : autoSyncInfo.confirmedInSession
                ? 'Автосинхр.: ВКЛ'
                : 'Включить автосинхр.'}
          </button>
        </div>
      )}

      {needsAuth ? (
        <div className="rounded-lg bg-[#060a14]/85 border border-[#d4af37]/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-xs sm:text-sm font-semibold text-slate-100 flex items-center gap-1.5">
              <Cloud className="w-4 h-4 text-[#d4af37] shrink-0" />
              <span>
                {rememberedEmail
                  ? `Аккаунт Google Drive сохранён (${rememberedEmail})`
                  : 'Подключите Google Drive для облачной синхронизации'}
              </span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              {rememberedEmail
                ? `После перезагрузки вкладки OAuth-токен не хранится в браузере ради безопасности — нажмите кнопку справа, чтобы обновить доступ в 1 клик. Все локальные данные в IndexedDB полностью сохранены.`
                : `Токен OAuth хранится только в оперативной памяти вкладки. После входа приложение автоматически объединяет данные с папкой «${DRIVE_BACKUP_FOLDER_NAME}» и фоново обновляет «${DRIVE_SYNC_FILENAME}».`}
            </p>
          </div>

          {rememberedEmail ? (
            <button
              type="button"
              onClick={handleLogin}
              disabled={isLoggingIn}
              className="btn-3d-gold min-h-[42px] px-4 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${isLoggingIn ? 'animate-spin' : ''}`} />
              <span>
                {isLoggingIn ? 'Обновляем доступ...' : 'Обновить доступ Google Drive'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleLogin}
              disabled={isLoggingIn}
              className="gsi-material-button shrink-0"
            >
              <div className="gsi-material-button-state" />
              <div className="gsi-material-button-content-wrapper">
                <div className="gsi-material-button-icon">
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    style={{ display: 'block' }}
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                    <path fill="none" d="M0 0h48v48H0z" />
                  </svg>
                </div>
                <span className="gsi-material-button-contents">
                  {isLoggingIn ? 'Подключение...' : 'Sign in with Google'}
                </span>
                <span style={{ display: 'none' }}>Sign in with Google</span>
              </div>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {/* Primary Sync Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => void handleSyncToDedicatedFolder()}
              disabled={isBusy}
              className="btn-3d-gold min-h-[42px] px-3.5 rounded-lg text-xs flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <FolderSync className="w-4 h-4 shrink-0" />
              <span>{isBusy ? 'Синхронизация...' : 'Синхронизировать в папку'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleFetchLatestFromFolder()}
              disabled={isBusy}
              className="btn-3d-emerald min-h-[42px] px-3.5 rounded-lg text-xs flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <CloudDownload className="w-4 h-4 shrink-0" />
              <span>Загрузить последний бэкап</span>
            </button>

            <button
              type="button"
              onClick={() => void handleSaveSnapshotToFolder()}
              disabled={isBusy}
              className="btn-3d-navy min-h-[42px] px-3.5 rounded-lg text-xs text-[#f5d77f] flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <CloudUpload className="w-4 h-4 shrink-0" />
              <span>Новый снимок с датой</span>
            </button>
          </div>

          {/* Filter & Search Bar */}
          <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'folder', label: 'Папка RPG OS' },
                  { id: 'backups', label: 'Все бэкапы' },
                  { id: 'all', label: 'Все файлы Drive' },
                ] as { id: FilterMode; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    soundEngine.playClick();
                    setFilterMode(tab.id);
                  }}
                  className={`min-h-[36px] px-2.5 rounded-lg border text-xs font-medium transition-colors ${
                    filterMode === tab.id
                      ? 'bg-[#d4af37]/20 border-[#f5d77f]/70 text-[#f5d77f]'
                      : 'bg-[#060a14]/75 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadFiles(undefined, filterMode, searchQuery);
              }}
              className="flex items-center gap-1.5 flex-1 min-w-[180px]"
            >
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Поиск по имени файла..."
                  aria-label="Поиск файлов в Google Drive"
                  className="w-full min-h-[36px] rounded-lg bg-[#0f172a] border border-slate-700 pl-8 pr-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#d4af37]"
                />
              </div>
              <button
                type="submit"
                disabled={isLoadingFiles}
                className="btn-3d-navy min-h-[36px] px-2.5 rounded-lg text-xs text-[#f5d77f] flex items-center justify-center shrink-0"
                title="Обновить список файлов"
                aria-label="Обновить список файлов Google Drive"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingFiles ? 'animate-spin' : ''}`} />
              </button>
            </form>
          </div>

          {/* File List */}
          <div className="rounded-lg bg-[#060a14]/80 border border-slate-800 divide-y divide-slate-800/80 max-h-[280px] overflow-y-auto">
            {isLoadingFiles ? (
              <div className="p-4 text-center text-xs text-slate-400">
                Загружаем файлы из Google Drive...
              </div>
            ) : files.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400 flex flex-col items-center gap-1.5">
                <FolderOpen className="w-5 h-5 text-slate-500" />
                <span>
                  {filterMode === 'folder'
                    ? `В папке «${DRIVE_BACKUP_FOLDER_NAME}» пока нет бэкапов. Нажмите «Синхронизировать в папку».`
                    : filterMode === 'backups'
                      ? 'В Google Drive пока нет JSON-бэкапов RPG OS.'
                      : 'Файлы по запросу не найдены.'}
                </span>
              </div>
            ) : (
              files.map((file) => {
                const isJson = isJsonDriveFile(file);
                const isCanonicalSync = file.name === DRIVE_SYNC_FILENAME;
                const sizeText = formatFileSize(file.size);
                const dateText = formatDriveDate(file.modifiedTime);

                return (
                  <div
                    key={file.id}
                    className="p-2.5 sm:px-3 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-[#0f172a]/55 transition-colors"
                  >
                    <div className="flex items-start gap-2 min-w-0 flex-1">
                      {isJson ? (
                        <FileJson className="w-4 h-4 text-[#f5d77f] shrink-0 mt-0.5" />
                      ) : (
                        <FileText className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-medium text-slate-100 truncate" title={file.name}>
                            {file.name}
                          </span>
                          {isCanonicalSync && (
                            <span className="px-1.5 py-[1px] rounded border border-[#d4af37]/50 bg-[#d4af37]/15 text-[9px] font-mono text-[#f5d77f] uppercase">
                              Основной
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400 flex flex-wrap gap-x-2">
                          {dateText && <span>{dateText}</span>}
                          {sizeText && <span>{sizeText}</span>}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isJson && (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              soundEngine.playClick();
                              setPendingConfirm({ kind: 'restore', file });
                            }}
                            className="btn-3d-emerald min-h-[32px] px-2.5 rounded text-[11px] flex items-center gap-1 whitespace-nowrap disabled:opacity-45"
                            title="Восстановить состояние RPG OS из этого файла"
                          >
                            <CloudDownload className="w-3.5 h-3.5" />
                            <span>Загрузить</span>
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              soundEngine.playClick();
                              setPendingConfirm({ kind: 'overwrite', file });
                            }}
                            className="btn-3d-navy min-h-[32px] px-2.5 rounded text-[11px] text-[#f5d77f] flex items-center gap-1 whitespace-nowrap disabled:opacity-45"
                            title="Перезаписать этот файл в Drive текущим состоянием"
                          >
                            <CloudUpload className="w-3.5 h-3.5" />
                            <span>Обновить</span>
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          soundEngine.playClick();
                          setPendingConfirm({ kind: 'delete', file });
                        }}
                        className="min-w-[32px] min-h-[32px] rounded border border-rose-500/35 bg-rose-950/40 text-rose-300 hover:bg-rose-900/50 flex items-center justify-center disabled:opacity-45"
                        title="Удалить файл из Google Drive"
                        aria-label={`Удалить ${file.name} из Google Drive`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {statusMessage && (
        <div
          className={`rounded-lg px-3 py-2 text-xs border flex items-start gap-2 ${
            statusMessage.kind === 'ok'
              ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-950/50 border-rose-500/40 text-rose-200'
          }`}
        >
          {statusMessage.kind === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-300" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-300" />
          )}
          <span className="leading-snug">{statusMessage.text}</span>
        </div>
      )}

      {/* Explicit Confirmation Modal for All Destructive / Mutating Drive Operations */}
      {pendingConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="drive-confirm-title"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="deco-panel w-full max-w-md rounded-xl p-4 sm:p-5 space-y-4 border-[#f5d77f]/60">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-[#f5d77f]">
                <AlertTriangle className="w-5 h-5 text-amber-300 shrink-0" />
                <h4 id="drive-confirm-title" className="font-display text-lg font-bold">
                  {pendingConfirm.kind === 'delete'
                    ? 'Удалить файл из Google Drive?'
                    : pendingConfirm.kind === 'restore'
                      ? 'Восстановить бэкап из Google Drive?'
                      : pendingConfirm.kind === 'confirm_autosync'
                        ? 'Включить автосинхронизацию в этой сессии?'
                        : 'Обновить файл в Google Drive?'}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="w-8 h-8 rounded-md bg-slate-800/80 text-slate-300 hover:text-white flex items-center justify-center"
                aria-label="Закрыть окно подтверждения"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs sm:text-sm text-slate-200 leading-relaxed space-y-2.5">
              {pendingConfirm.kind === 'delete' && (
                <p>
                  Вы уверены, что хотите безвозвратно удалить файл{' '}
                  <strong className="text-rose-300">«{pendingConfirm.file.name}»</strong> из вашего
                  Google Drive? Это действие нельзя отменить.
                </p>
              )}
              {(pendingConfirm.kind === 'overwrite' || pendingConfirm.kind === 'sync_overwrite') && (
                <p>
                  В папке <strong className="text-[#f5d77f]">«{DRIVE_BACKUP_FOLDER_NAME}»</strong>{' '}
                  уже есть файл{' '}
                  <strong className="text-[#f5d77f]">«{pendingConfirm.file.name}»</strong>.
                  Перезаписать его текущим состоянием «Жадные Игры — RPG OS»?
                </p>
              )}
              {pendingConfirm.kind === 'confirm_autosync' && (
                <p>
                  После подтверждения приложение будет автоматически обновлять файл{' '}
                  <strong className="text-[#f5d77f]">«{DRIVE_SYNC_FILENAME}»</strong> в папке{' '}
                  <strong className="text-[#f5d77f]">«{DRIVE_BACKUP_FOLDER_NAME}»</strong> после
                  изменений в книгах, хронике и настройках (с задержкой ~2.5 сек) до закрытия или
                  перезагрузки вкладки.
                </p>
              )}
              {pendingConfirm.kind === 'restore' && (
                <>
                  <p>
                    Текущее локальное состояние «Жадные Игры — RPG OS» будет заменено данными из
                    файла{' '}
                    <strong className="text-emerald-300">«{pendingConfirm.file.name}»</strong>
                    {pendingConfirm.file.modifiedTime
                      ? ` (от ${formatDriveDate(pendingConfirm.file.modifiedTime)})`
                      : ''}
                    .
                  </p>
                  {restoreTimestampWarning?.relation === 'local_newer' && (
                    <div className="rounded-lg bg-amber-950/50 border border-amber-500/45 p-2.5 text-xs text-amber-200">
                      <strong>Внимание:</strong> локальное сохранение (
                      {formatDriveDate(state.lastSavedAt)}) <strong>новее</strong> этого файла в
                      Google Drive ({formatDriveDate(pendingConfirm.file.modifiedTime)}). Загрузка
                      откатит недавние локальные изменения!
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="btn-3d-navy min-h-[38px] px-3.5 rounded-lg text-xs text-slate-200"
              >
                Отмена
              </button>

              {pendingConfirm.kind === 'sync_overwrite' && (
                <>
                  <button
                    type="button"
                    onClick={async () => {
                      const targetFile = pendingConfirm.file;
                      const targetFolderId = pendingConfirm.folderId;
                      setPendingConfirm(null);
                      const activeToken = token ?? (await getAccessToken());
                      if (!activeToken) {
                        setNeedsAuth(true);
                        return;
                      }
                      setIsBusy(true);
                      setStatusMessage(null);
                      try {
                        const cloudContent = await downloadDriveFileText(activeToken, targetFile.id);
                        const importRes = onImportBackup(cloudContent, {
                          fromDrive: true,
                          fallbackTimestamp: targetFile.modifiedTime,
                          mergeWithLocal: true,
                        });
                        if (!importRes.ok) {
                          throw new Error(
                            importRes.error ?? 'Не удалось объединить файл бэкапа из Google Drive.'
                          );
                        }
                        const mergedStateToUpload =
                          importRes.mergedState ??
                          deepMergePlayerStates(state, JSON.parse(cloudContent) as PlayerState);
                        const mergedJson = JSON.stringify(mergedStateToUpload, null, 2);
                        const updated = await updateDriveFileContent(
                          activeToken,
                          targetFile.id,
                          mergedJson
                        );
                        soundEngine.playLevelUp();
                        persistSyncMeta({
                          lastFileName: updated.name,
                          fileId: updated.id,
                          folderId: targetFolderId,
                          lastSyncedAt: updated.modifiedTime ?? new Date().toISOString(),
                        });
                        setStatusMessage({
                          kind: 'ok',
                          text: `Локальные и облачные данные объединены без потерь и записаны в «${updated.name}».`,
                        });
                        await loadFiles(activeToken, filterMode, searchQuery);
                      } catch (err) {
                        if (err instanceof DriveAuthExpiredError) {
                          setToken(null);
                          setNeedsAuth(true);
                        }
                        soundEngine.playError();
                        setStatusMessage({
                          kind: 'err',
                          text:
                            err instanceof Error
                              ? err.message
                              : 'Не удалось выполнить объединение с файлом в Google Drive.',
                        });
                      } finally {
                        setIsBusy(false);
                      }
                    }}
                    className="btn-3d-emerald min-h-[38px] px-3.5 rounded-lg text-xs font-bold"
                  >
                    Объединить и сохранить (без потерь)
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveSnapshotToFolder(pendingConfirm.folderId)}
                    className="btn-3d-navy min-h-[38px] px-3.5 rounded-lg text-xs text-[#f5d77f]"
                  >
                    Сохранить как новый файл
                  </button>
                </>
              )}

              {pendingConfirm.kind === 'restore' && (
                <button
                  type="button"
                  onClick={async () => {
                    const targetFile = pendingConfirm.file;
                    setPendingConfirm(null);
                    const activeToken = token ?? (await getAccessToken());
                    if (!activeToken) {
                      setNeedsAuth(true);
                      return;
                    }
                    setIsBusy(true);
                    setStatusMessage(null);
                    try {
                      const content = await downloadDriveFileText(activeToken, targetFile.id);
                      const res = onImportBackup(content, {
                        fromDrive: true,
                        fallbackTimestamp: targetFile.modifiedTime,
                        mergeWithLocal: true,
                      });
                      if (res.ok) {
                        persistSyncMeta({
                          lastFileName: targetFile.name,
                          fileId: targetFile.id,
                          lastSyncedAt: targetFile.modifiedTime ?? new Date().toISOString(),
                        });
                        setStatusMessage({
                          kind: 'ok',
                          text: `Локальный прогресс объединён с «${targetFile.name}» без потери записей.`,
                        });
                      } else {
                        setStatusMessage({
                          kind: 'err',
                          text: res.error ?? 'Не удалось объединить данные из файла Drive.',
                        });
                      }
                    } catch (err) {
                      if (err instanceof DriveAuthExpiredError) {
                        setToken(null);
                        setNeedsAuth(true);
                      }
                      soundEngine.playError();
                      setStatusMessage({
                        kind: 'err',
                        text: err instanceof Error ? err.message : 'Ошибка загрузки файла Drive.',
                      });
                    } finally {
                      setIsBusy(false);
                    }
                  }}
                  className="btn-3d-emerald min-h-[38px] px-3.5 rounded-lg text-xs font-bold"
                >
                  Объединить (без потерь)
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleExecuteConfirmedAction()}
                className={`min-h-[38px] px-4 rounded-lg text-xs font-bold ${
                  pendingConfirm.kind === 'delete'
                    ? 'bg-rose-700 hover:bg-rose-600 text-white border border-rose-400/60'
                    : pendingConfirm.kind === 'restore'
                      ? 'btn-3d-navy text-[#f5d77f]'
                      : 'btn-3d-gold'
                }`}
              >
                {pendingConfirm.kind === 'delete'
                  ? 'Да, удалить'
                  : pendingConfirm.kind === 'restore'
                    ? 'Заменить полностью'
                    : pendingConfirm.kind === 'confirm_autosync'
                      ? 'Подтвердить автосинхронизацию'
                      : 'Подтвердить перезапись'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
