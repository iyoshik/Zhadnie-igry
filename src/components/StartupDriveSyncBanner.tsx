import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  FolderSync,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  compareLocalVsDriveTimestamps,
  downloadDriveFileText,
  DRIVE_AUTH_EVENT,
  DRIVE_BACKUP_FOLDER_NAME,
  DRIVE_SYNC_FILENAME,
  DriveAuthExpiredError,
  findBackupFolder,
  findLatestSyncBackupInFolder,
  getAccessToken,
  getCurrentAuthUser,
  googleSignIn,
  isDriveAutoSyncConfirmed,
  loadDriveStartupSyncEnabled,
  loadDriveSyncMeta,
  setInitialDriveSyncCompleted,
  updateDriveSyncMeta,
  type DriveFileItem,
  type DriveSyncMeta,
  type TimestampComparisonResult,
} from '../utils/googleDrive';
import { soundEngine } from '../utils/sound';

export interface DriveAutoSyncInfo {
  confirmedInSession: boolean;
  initialSyncComplete?: boolean;
  status: 'idle' | 'checking' | 'syncing' | 'synced' | 'error' | 'needs_reauth';
  lastSyncedAt?: string;
  errorMessage?: string;
}

interface StartupDriveSyncBannerProps {
  localLastSavedAt: string;
  autoSyncInfo: DriveAutoSyncInfo;
  onImportBackup: (
    jsonText: string,
    options?: { fromDrive?: boolean; fallbackTimestamp?: string; mergeWithLocal?: boolean }
  ) => { ok: boolean; error?: string };
  onPushLocalToDrive: (options?: { bypassGuard?: boolean }) => Promise<{ ok: boolean; error?: string }>;
  onConfirmSessionAutoSync: (enabled: boolean, options?: { syncNow?: boolean }) => void;
  onOpenDriveSettings: () => void;
}

interface CheckedDriveBackup {
  file: DriveFileItem;
  content: string;
  comparison: TimestampComparisonResult;
}

function formatReadableDate(iso?: string): string {
  if (!iso) return 'неизвестно';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'неизвестно';
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function extractBackupLastSavedAt(jsonText: string): string | undefined {
  try {
    const parsed = JSON.parse(jsonText) as { lastSavedAt?: unknown };
    return typeof parsed?.lastSavedAt === 'string' ? parsed.lastSavedAt : undefined;
  } catch {
    return undefined;
  }
}

export const StartupDriveSyncBanner: React.FC<StartupDriveSyncBannerProps> = ({
  localLastSavedAt,
  autoSyncInfo,
  onImportBackup,
  onPushLocalToDrive,
  onConfirmSessionAutoSync,
  onOpenDriveSettings,
}) => {
  const [startupEnabled, setStartupEnabled] = useState<boolean>(() => loadDriveStartupSyncEnabled());
  const [dismissed, setDismissed] = useState(false);
  const [meta, setMeta] = useState<DriveSyncMeta | null>(() => loadDriveSyncMeta());
  const [hasToken, setHasToken] = useState<boolean>(false);
  const [isChecking, setIsChecking] = useState(false);
  const [checkedBackup, setCheckedBackup] = useState<CheckedDriveBackup | null>(null);
  const [enableAutoSyncAfterAction, setEnableAutoSyncAfterAction] = useState(true);
  const [statusNotice, setStatusNotice] = useState<{
    kind: 'ok' | 'err' | 'info';
    text: string;
  } | null>(null);

  const silentCheckRanRef = useRef(false);

  const refreshLocalDriveMeta = useCallback(async () => {
    setStartupEnabled(loadDriveStartupSyncEnabled());
    setMeta(loadDriveSyncMeta());
    const activeToken = await getAccessToken();
    setHasToken(Boolean(activeToken));
  }, []);

  useEffect(() => {
    void refreshLocalDriveMeta();
    const handleAuthSync = () => {
      void refreshLocalDriveMeta();
    };
    window.addEventListener(DRIVE_AUTH_EVENT, handleAuthSync);
    return () => window.removeEventListener(DRIVE_AUTH_EVENT, handleAuthSync);
  }, [refreshLocalDriveMeta]);

  const inspectDriveBackupWithToken = useCallback(
    async (token: string) => {
      const folder = await findBackupFolder(token);
      if (!folder) {
        setInitialDriveSyncCompleted(true);
        setStatusNotice({
          kind: 'info',
          text: `Папка «${DRIVE_BACKUP_FOLDER_NAME}» ещё не создана в Drive. Локальные данные сохранены — можно создать первый бэкап.`,
        });
        return;
      }

      const latest = await findLatestSyncBackupInFolder(token, folder.id);
      if (!latest) {
        setInitialDriveSyncCompleted(true);
        setStatusNotice({
          kind: 'info',
          text: `В папке «${DRIVE_BACKUP_FOLDER_NAME}» пока нет JSON-бэкапа. Локальный прогресс на месте.`,
        });
        return;
      }

      const content = await downloadDriveFileText(token, latest.id);
      const payloadLastSavedAt = extractBackupLastSavedAt(content);
      const comparison = compareLocalVsDriveTimestamps(
        localLastSavedAt,
        latest.modifiedTime,
        payloadLastSavedAt
      );

      if (comparison.relation === 'equal') {
        setInitialDriveSyncCompleted(true);
        updateDriveSyncMeta({
          folderId: folder.id,
          folderName: folder.name,
          fileId: latest.id,
          lastFileName: latest.name,
          lastSyncedAt: comparison.effectiveDriveIso ?? latest.modifiedTime ?? new Date().toISOString(),
        });
        setStatusNotice({
          kind: 'ok',
          text: `Локальная и облачная версии («${latest.name}») уже синхронизированы.`,
        });
        return;
      }

      setCheckedBackup({ file: latest, content, comparison });
    },
    [localLastSavedAt]
  );

  // If an in-memory token already exists on mount (no popup needed), check silently
  useEffect(() => {
    if (!startupEnabled || dismissed || silentCheckRanRef.current) return;
    silentCheckRanRef.current = true;
    void (async () => {
      const token = await getAccessToken();
      if (!token) return;
      setIsChecking(true);
      try {
        await inspectDriveBackupWithToken(token);
      } catch {
        // Silent check failure never interrupts or overwrites local data
      } finally {
        setIsChecking(false);
      }
    })();
  }, [dismissed, inspectDriveBackupWithToken, startupEnabled]);

  const shouldRender =
    !dismissed && (startupEnabled || autoSyncInfo.status === 'needs_reauth');
  if (!shouldRender) return null;

  const rememberedEmail = meta?.accountEmail ?? getCurrentAuthUser()?.email ?? undefined;
  const lastSyncDisplay = formatReadableDate(autoSyncInfo.lastSyncedAt ?? meta?.lastSyncedAt);
  const autoSyncActive = autoSyncInfo.confirmedInSession || isDriveAutoSyncConfirmed();

  const handleOneClickReconnectAndCheck = async () => {
    soundEngine.playClick();
    setIsChecking(true);
    setStatusNotice(null);
    try {
      let token = await getAccessToken();
      if (!token) {
        const authResult = await googleSignIn();
        token = authResult.accessToken;
        setHasToken(true);
      }
      await inspectDriveBackupWithToken(token);
    } catch (err) {
      soundEngine.playError();
      setStatusNotice({
        kind: 'err',
        text:
          err instanceof DriveAuthExpiredError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Не удалось обновить доступ к Google Drive (локальные данные не изменены).',
      });
    } finally {
      setIsChecking(false);
    }
  };

  const handleConfirmRestoreFromDrive = (mergeWithLocal = false) => {
    if (!checkedBackup) return;
    const { file, content, comparison } = checkedBackup;
    setCheckedBackup(null);

    const res = onImportBackup(content, {
      fromDrive: true,
      fallbackTimestamp: comparison.effectiveDriveIso ?? file.modifiedTime,
      mergeWithLocal,
    });
    if (res.ok) {
      setInitialDriveSyncCompleted(true);
      updateDriveSyncMeta({
        lastSyncedAt: comparison.effectiveDriveIso ?? file.modifiedTime ?? new Date().toISOString(),
        lastFileName: file.name,
        fileId: file.id,
        folderName: DRIVE_BACKUP_FOLDER_NAME,
      });
      if (enableAutoSyncAfterAction) {
        onConfirmSessionAutoSync(true, { syncNow: mergeWithLocal });
      }
      setStatusNotice({
        kind: 'ok',
        text: mergeWithLocal
          ? `Локальные данные объединены с Google Drive («${file.name}») без потерь${
              enableAutoSyncAfterAction ? ' · Автосинхронизация включена.' : '.'
            }`
          : `Прогресс обновлён из Google Drive («${file.name}»)${
              enableAutoSyncAfterAction ? ' · Автосинхронизация в сессии включена.' : '.'
            }`,
      });
    } else {
      setStatusNotice({
        kind: 'err',
        text: res.error ?? 'Файл бэкапа в Google Drive повреждён или имеет неверный формат.',
      });
    }
  };

  const handlePushLocalOverwriteCloud = async () => {
    setCheckedBackup(null);
    setIsChecking(true);
    setStatusNotice(null);
    try {
      const res = await onPushLocalToDrive();
      if (res.ok) {
        setInitialDriveSyncCompleted(true);
        if (enableAutoSyncAfterAction) {
          onConfirmSessionAutoSync(true, { syncNow: false });
        }
        soundEngine.playXpGain();
        setStatusNotice({
          kind: 'ok',
          text: `Облачный файл «${DRIVE_SYNC_FILENAME}» обновлён более новой локальной версией${
            enableAutoSyncAfterAction ? ' · Автосинхронизация включена.' : '.'
          }`,
        });
      } else {
        soundEngine.playError();
        setStatusNotice({
          kind: 'err',
          text: res.error ?? 'Не удалось отправить локальную версию в Google Drive.',
        });
      }
    } finally {
      setIsChecking(false);
    }
  };

  return (
    <>
      <div className="relative z-20 border-b border-[#d4af37]/40 bg-[#0b1326]/95 text-slate-100">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <FolderSync className="w-4 h-4 text-[#f5d77f] shrink-0" />
            <div className="min-w-0 leading-snug">
              <span className="font-semibold text-[#f5d77f]">
                Google Drive{rememberedEmail ? ` (${rememberedEmail})` : ''}:
              </span>{' '}
              <span className="text-slate-300">
                {statusNotice ? (
                  statusNotice.text
                ) : autoSyncInfo.status === 'syncing' ? (
                  `Сохраняем изменения в «${DRIVE_SYNC_FILENAME}»...`
                ) : autoSyncActive ? (
                  `Автосинхронизация активна · Посл. синхр.: ${lastSyncDisplay}`
                ) : rememberedEmail && !hasToken ? (
                  `После перезагрузки обновите доступ в 1 клик (локальные данные сохранены · посл. синхр.: ${lastSyncDisplay}).`
                ) : (
                  `Проверка при старте ВКЛ — сверить локальный прогресс с «${DRIVE_SYNC_FILENAME}» без потери данных.`
                )}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {autoSyncInfo.status === 'syncing' ? (
              <span className="inline-flex items-center gap-1 text-[#f5d77f] font-mono px-2">
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Синхр...</span>
              </span>
            ) : hasToken && autoSyncActive ? (
              <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold px-2">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Автосинхр. ВКЛ</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void handleOneClickReconnectAndCheck()}
                disabled={isChecking}
                className="btn-3d-gold min-h-[34px] px-3 rounded-md text-xs flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              >
                {rememberedEmail && !hasToken ? (
                  <RefreshCw className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin' : ''}`} />
                ) : (
                  <CloudDownload className="w-3.5 h-3.5" />
                )}
                <span>
                  {isChecking
                    ? 'Проверка...'
                    : rememberedEmail && !hasToken
                      ? 'Обновить доступ Drive'
                      : 'Сверить с Drive'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                soundEngine.playClick();
                onOpenDriveSettings();
              }}
              className="btn-3d-navy min-h-[34px] px-2.5 rounded-md text-xs text-slate-200 hidden sm:flex items-center gap-1 whitespace-nowrap"
            >
              <Cloud className="w-3.5 h-3.5 text-[#d4af37]" />
              <span>Панель Drive</span>
            </button>

            <button
              type="button"
              onClick={() => {
                soundEngine.playClick();
                setDismissed(true);
              }}
              className="min-w-[34px] min-h-[34px] rounded-md bg-slate-800/80 hover:bg-slate-700 text-slate-300 flex items-center justify-center"
              aria-label="Скрыть панель синхронизации при старте"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Timestamp-Safe Sync Decision Modal */}
      {checkedBackup && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="startup-drive-restore-title"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="deco-panel w-full max-w-md rounded-xl p-4 sm:p-5 space-y-4 border-[#f5d77f]/60">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-[#f5d77f]">
                {checkedBackup.comparison.relation === 'local_newer' ? (
                  <ShieldCheck className="w-5 h-5 text-emerald-300 shrink-0" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-amber-300 shrink-0" />
                )}
                <h4 id="startup-drive-restore-title" className="font-display text-lg font-bold">
                  {checkedBackup.comparison.relation === 'local_newer'
                    ? 'Локальные данные новее Google Drive'
                    : 'Найдена более новая версия в Google Drive'}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setCheckedBackup(null)}
                className="w-8 h-8 rounded-md bg-slate-800/80 text-slate-300 hover:text-white flex items-center justify-center"
                aria-label="Закрыть окно синхронизации"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs sm:text-sm text-slate-200 leading-relaxed">
              <div className="rounded-lg bg-[#060a14]/85 border border-slate-800 p-3 text-xs font-mono space-y-1.5 text-slate-300">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Локально (localStorage):</span>
                  <span
                    className={
                      checkedBackup.comparison.relation === 'local_newer'
                        ? 'text-emerald-300 font-bold'
                        : 'text-slate-200'
                    }
                  >
                    {formatReadableDate(localLastSavedAt)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Google Drive ({checkedBackup.file.name}):</span>
                  <span
                    className={
                      checkedBackup.comparison.relation === 'drive_newer'
                        ? 'text-[#f5d77f] font-bold'
                        : 'text-slate-300'
                    }
                  >
                    {formatReadableDate(
                      checkedBackup.comparison.effectiveDriveIso ?? checkedBackup.file.modifiedTime
                    )}
                  </span>
                </div>
              </div>

              {checkedBackup.comparison.relation === 'local_newer' ? (
                <p className="text-xs text-emerald-200/95 bg-emerald-950/35 border border-emerald-500/35 rounded-lg p-2.5">
                  Защита от потери данных: локальная версия новее облачной, поэтому автоматическая перезапись из Drive заблокирована. Вы можете обновить файл «{DRIVE_SYNC_FILENAME}» в Drive текущим локальным состоянием.
                </p>
              ) : (
                <p className="text-xs text-slate-300">
                  В папке <strong className="text-[#f5d77f]">«{DRIVE_BACKUP_FOLDER_NAME}»</strong>{' '}
                  хранится более свежий бэкап{' '}
                  <strong className="text-emerald-300">«{checkedBackup.file.name}»</strong>.
                  Загрузить его и заменить локальное состояние?
                </p>
              )}

              <label className="flex items-start gap-2 rounded-lg bg-[#060a14]/70 border border-slate-800 px-3 py-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enableAutoSyncAfterAction}
                  onChange={(e) => setEnableAutoSyncAfterAction(e.target.checked)}
                  className="mt-0.5 accent-[#d4af37]"
                />
                <span>
                  Подтвердить автосинхронизацию в этой сессии (автообновление{' '}
                  <span className="font-mono text-[#f5d77f]">{DRIVE_SYNC_FILENAME}</span> после
                  изменений)
                </span>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCheckedBackup(null)}
                className="btn-3d-navy min-h-[38px] px-3 rounded-lg text-xs text-slate-200"
              >
                Оставить как есть
              </button>

              <button
                type="button"
                onClick={() => handleConfirmRestoreFromDrive(true)}
                className="btn-3d-emerald min-h-[38px] px-3.5 rounded-lg text-xs font-bold flex items-center gap-1.5"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Объединить (без потерь)</span>
              </button>

              {checkedBackup.comparison.relation === 'local_newer' ? (
                <button
                  type="button"
                  onClick={() => void handlePushLocalOverwriteCloud()}
                  className="btn-3d-gold min-h-[38px] px-3.5 rounded-lg text-xs font-bold flex items-center gap-1.5"
                >
                  <CloudUpload className="w-3.5 h-3.5" />
                  <span>Обновить облако</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleConfirmRestoreFromDrive(false)}
                  className="btn-3d-navy min-h-[38px] px-3.5 rounded-lg text-xs text-[#f5d77f] flex items-center gap-1.5"
                >
                  <CloudDownload className="w-3.5 h-3.5" />
                  <span>Заменить из Drive</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
