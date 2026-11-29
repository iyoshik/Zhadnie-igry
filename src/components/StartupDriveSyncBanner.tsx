import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudDownload,
  FolderSync,
  X,
} from 'lucide-react';
import {
  downloadDriveFileText,
  DRIVE_BACKUP_FOLDER_NAME,
  findBackupFolder,
  findLatestSyncBackupInFolder,
  getAccessToken,
  googleSignIn,
  loadDriveStartupSyncEnabled,
  saveDriveSyncMeta,
  type DriveFileItem,
} from '../utils/googleDrive';
import { soundEngine } from '../utils/sound';

interface StartupDriveSyncBannerProps {
  localLastSavedAt: string;
  onImportBackup: (jsonText: string) => { ok: boolean; error?: string };
  onOpenDriveSettings: () => void;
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
  });
}

export const StartupDriveSyncBanner: React.FC<StartupDriveSyncBannerProps> = ({
  localLastSavedAt,
  onImportBackup,
  onOpenDriveSettings,
}) => {
  const [visible, setVisible] = useState<boolean>(() => loadDriveStartupSyncEnabled());
  const [isChecking, setIsChecking] = useState(false);
  const [foundBackup, setFoundBackup] = useState<DriveFileItem | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null
  );

  if (!visible) return null;

  const handleCheckStartupBackup = async () => {
    soundEngine.playClick();
    setIsChecking(true);
    setStatusNotice(null);
    try {
      let token = await getAccessToken();
      if (!token) {
        const authResult = await googleSignIn();
        token = authResult.accessToken;
      }

      const folder = await findBackupFolder(token);
      if (!folder) {
        setStatusNotice({
          kind: 'err',
          text: `Папка «${DRIVE_BACKUP_FOLDER_NAME}» ещё не создана в Google Drive. Сохраните первый бэкап во вкладке «Цели и Лор».`,
        });
        return;
      }

      const latest = await findLatestSyncBackupInFolder(token, folder.id);
      if (!latest) {
        setStatusNotice({
          kind: 'err',
          text: `В папке «${DRIVE_BACKUP_FOLDER_NAME}» пока нет JSON-бэкапов.`,
        });
        return;
      }

      setFoundBackup(latest);
    } catch (err) {
      soundEngine.playError();
      setStatusNotice({
        kind: 'err',
        text:
          err instanceof Error
            ? err.message
            : 'Не удалось подключиться к Google Drive для проверки бэкапа.',
      });
    } finally {
      setIsChecking(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!foundBackup) return;
    const targetFile = foundBackup;
    setFoundBackup(null);
    setIsChecking(true);
    setStatusNotice(null);
    try {
      const token = await getAccessToken();
      if (!token) {
        setStatusNotice({
          kind: 'err',
          text: 'Токен доступа недоступен. Повторите проверку Google Drive.',
        });
        return;
      }

      const content = await downloadDriveFileText(token, targetFile.id);
      const res = onImportBackup(content);
      if (res.ok) {
        saveDriveSyncMeta({
          lastSyncedAt: new Date().toISOString(),
          lastFileName: targetFile.name,
          folderName: DRIVE_BACKUP_FOLDER_NAME,
        });
        setStatusNotice({
          kind: 'ok',
          text: `Прогресс успешно загружен из Google Drive («${targetFile.name}»).`,
        });
      } else {
        setStatusNotice({
          kind: 'err',
          text: res.error ?? 'Файл бэкапа в Google Drive повреждён или имеет неверный формат.',
        });
      }
    } catch (err) {
      soundEngine.playError();
      setStatusNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Ошибка загрузки бэкапа из Google Drive.',
      });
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
            <div className="min-w-0">
              <span className="font-semibold text-[#f5d77f]">Google Drive · Старт:</span>{' '}
              <span className="text-slate-300">
                {statusNotice
                  ? statusNotice.text
                  : `Подтянуть последний JSON-бэкап из папки «${DRIVE_BACKUP_FOLDER_NAME}»?`}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {statusNotice?.kind === 'ok' ? (
              <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold px-2">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Загружено</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void handleCheckStartupBackup()}
                disabled={isChecking}
                className="btn-3d-gold min-h-[34px] px-3 rounded-md text-xs flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              >
                <CloudDownload className="w-3.5 h-3.5" />
                <span>{isChecking ? 'Проверка...' : 'Загрузить из Drive'}</span>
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
                setVisible(false);
              }}
              className="min-w-[34px] min-h-[34px] rounded-md bg-slate-800/80 hover:bg-slate-700 text-slate-300 flex items-center justify-center"
              aria-label="Скрыть панель синхронизации при старте"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Explicit Confirmation Modal before overwriting local progress with Drive backup */}
      {foundBackup && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="startup-drive-restore-title"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="deco-panel w-full max-w-md rounded-xl p-4 sm:p-5 space-y-4 border-[#f5d77f]/60">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-[#f5d77f]">
                <AlertTriangle className="w-5 h-5 text-amber-300 shrink-0" />
                <h4 id="startup-drive-restore-title" className="font-display text-lg font-bold">
                  Загрузить бэкап из Google Drive?
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setFoundBackup(null)}
                className="w-8 h-8 rounded-md bg-slate-800/80 text-slate-300 hover:text-white flex items-center justify-center"
                aria-label="Закрыть окно подтверждения"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 text-xs sm:text-sm text-slate-200 leading-relaxed">
              <p>
                В папке <strong className="text-[#f5d77f]">«{DRIVE_BACKUP_FOLDER_NAME}»</strong>{' '}
                найден бэкап{' '}
                <strong className="text-emerald-300">«{foundBackup.name}»</strong>.
              </p>
              <div className="rounded-lg bg-[#060a14]/85 border border-slate-800 p-2.5 text-xs font-mono space-y-1 text-slate-300">
                <div>Обновлён в Drive: {formatReadableDate(foundBackup.modifiedTime)}</div>
                <div>Локальное сохранение: {formatReadableDate(localLastSavedAt)}</div>
              </div>
              <p className="text-xs text-slate-400">
                Восстановление заменит текущее локальное состояние «Жадные Игры — RPG OS» данными из
                выбранного файла.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setFoundBackup(null)}
                className="btn-3d-navy min-h-[38px] px-3.5 rounded-lg text-xs text-slate-200"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmRestore()}
                className="btn-3d-emerald min-h-[38px] px-4 rounded-lg text-xs font-bold"
              >
                Да, загрузить бэкап
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
