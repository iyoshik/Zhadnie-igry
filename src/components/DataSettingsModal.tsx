import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  HardDrive,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import type { PlayerState } from '../types/rpg';
import { computeEventLedgerSummary } from '../utils/eventLedger';
import {
  getPersistentStorageCachedStatus,
  requestPersistentStorage,
} from '../utils/stateStorage';
import { soundEngine } from '../utils/sound';
import { GoogleDrivePanel } from './GoogleDrivePanel';
import type { DriveAutoSyncInfo } from './StartupDriveSyncBanner';

interface DataSettingsModalProps {
  open: boolean;
  onClose: () => void;
  state: PlayerState;
  driveAutoSyncInfo: DriveAutoSyncInfo;
  isRestoringData: boolean;
  restoreNotice: { kind: 'ok' | 'info' | 'err'; text: string } | null;
  onConfirmSessionAutoSync: (enabled: boolean, options?: { syncNow?: boolean }) => void;
  onRestoreLatestData: () => Promise<{ ok: boolean; message: string }>;
  onExportBackup: () => void;
  onImportBackup: (
    jsonText: string,
    options?: { fromDrive?: boolean; fallbackTimestamp?: string; mergeWithLocal?: boolean }
  ) => { ok: boolean; error?: string };
  onResetToPointA: () => void;
}

export const DataSettingsModal: React.FC<DataSettingsModalProps> = ({
  open,
  onClose,
  state,
  driveAutoSyncInfo,
  isRestoringData,
  restoreNotice,
  onConfirmSessionAutoSync,
  onRestoreLatestData,
  onExportBackup,
  onImportBackup,
  onResetToPointA,
}) => {
  const importInputRef = useRef<HTMLInputElement>(null);
  const [backupMessage, setBackupMessage] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [persistStatus, setPersistStatus] = useState<'granted' | 'denied' | 'unknown'>(() =>
    getPersistentStorageCachedStatus()
  );

  const ledgerSummary = useMemo(() => computeEventLedgerSummary(state), [state]);

  useEffect(() => {
    if (!open) return;
    setPersistStatus(getPersistentStorageCachedStatus());
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleRequestPersist = async () => {
    soundEngine.playClick();
    const res = await requestPersistentStorage();
    setPersistStatus(res === 'granted' ? 'granted' : 'denied');
  };

  const handleFileImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const res = onImportBackup(text);
      if (res.ok) {
        setBackupMessage({ kind: 'ok', text: 'JSON-бэкап успешно загружен и сохранён в IndexedDB.' });
      } else {
        setBackupMessage({ kind: 'err', text: res.error ?? 'Ошибка импорта файла.' });
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const savedAtLabel = (() => {
    if (!state.lastSavedAt) return '—';
    const d = new Date(state.lastSavedAt);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  })();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="data-settings-modal-title"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-start justify-center p-3 sm:p-5 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="deco-panel w-full max-w-3xl rounded-xl p-4 sm:p-5 space-y-5 my-4 border-[#d4af37]/50">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <h3
              id="data-settings-modal-title"
              className="font-display text-xl font-bold text-[#f5d77f] flex items-center gap-2"
            >
              <Database className="w-5 h-5 text-[#d4af37] shrink-0" />
              <span>Данные, синхронизация и бэкапы</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Единый центр управления: IndexedDB + дневные снапшоты + Google Drive + экспорт/импорт JSON
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center shrink-0"
            aria-label="Закрыть окно данных и настроек"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Storage & Unified EventLog Health Summary */}
        <div className="rounded-xl bg-[#060a14]/85 border border-slate-800 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
              <HardDrive className="w-4 h-4 shrink-0" />
              <span>Хранилище и единый журнал событий</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-mono border ${
                  persistStatus === 'granted'
                    ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                    : 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                }`}
              >
                Persistent: {persistStatus === 'granted' ? 'активно' : 'не выдано'}
              </span>
              {persistStatus !== 'granted' && (
                <button
                  type="button"
                  onClick={() => void handleRequestPersist()}
                  className="text-[11px] text-[#f5d77f] hover:underline"
                >
                  Запросить
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
            <div className="rounded-lg bg-[#0b1326]/90 border border-slate-800 p-2.5">
              <div className="text-[10px] text-slate-400 font-sans">Сохранено</div>
              <div className="text-slate-100 font-semibold mt-0.5 text-[11px]">{savedAtLabel}</div>
            </div>
            <div className="rounded-lg bg-[#0b1326]/90 border border-slate-800 p-2.5">
              <div className="text-[10px] text-slate-400 font-sans">Записей Хроники</div>
              <div className="text-[#f5d77f] font-bold mt-0.5">
                {ledgerSummary.totalEvents} <span className="text-[10px] text-slate-400 font-normal">(без лимита)</span>
              </div>
            </div>
            <div className="rounded-lg bg-[#0b1326]/90 border border-slate-800 p-2.5">
              <div className="text-[10px] text-slate-400 font-sans">Факты / Корректировки</div>
              <div className="text-emerald-300 font-bold mt-0.5">
                {ledgerSummary.rewardEventsCount} /{' '}
                <span className="text-amber-300">{ledgerSummary.reversalEventsCount}</span>
              </div>
            </div>
            <div className="rounded-lg bg-[#0b1326]/90 border border-slate-800 p-2.5">
              <div className="text-[10px] text-slate-400 font-sans">Активных дней</div>
              <div className="text-sky-300 font-bold mt-0.5">
                {ledgerSummary.activeDaysCount} · XP {state.totalXp}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-slate-400">
              Объединяет IndexedDB, резервные и дневные снапшоты, зеркало и Google Drive без потерь:
            </span>
            <button
              type="button"
              disabled={isRestoringData}
              onClick={() => void onRestoreLatestData()}
              className="btn-3d-emerald min-h-[38px] px-3.5 rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRestoringData ? 'animate-spin' : ''}`} />
              <span>{isRestoringData ? 'Восстанавливаем...' : 'Восстановить и объединить данные'}</span>
            </button>
          </div>

          {restoreNotice && (
            <div
              className={`rounded-lg px-3 py-2 text-xs border flex items-start gap-2 ${
                restoreNotice.kind === 'err'
                  ? 'bg-rose-950/50 border-rose-500/40 text-rose-200'
                  : restoreNotice.kind === 'ok'
                    ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                    : 'bg-sky-950/50 border-sky-500/40 text-sky-200'
              }`}
            >
              {restoreNotice.kind === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span className="leading-snug">{restoreNotice.text}</span>
            </div>
          )}
        </div>

        {/* Google Drive Sync Panel */}
        <GoogleDrivePanel
          state={state}
          autoSyncInfo={driveAutoSyncInfo}
          onConfirmSessionAutoSync={onConfirmSessionAutoSync}
          onImportBackup={onImportBackup}
        />

        {/* Local JSON Backup & Safe Reset */}
        <div className="rounded-xl bg-[#060a14]/85 border border-slate-800 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-display text-base font-bold text-[#f5d77f]">
                Локальный JSON-бэкап и сброс
              </h4>
              <p className="text-xs text-slate-400">
                Полный снимок состояния для переноса между устройствами или перед крупным обновлением кода
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onExportBackup();
                  setBackupMessage({ kind: 'ok', text: 'Файл JSON-бэкапа сохранён на устройство.' });
                }}
                className="btn-3d-gold min-h-[38px] rounded-lg px-3 text-xs flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Экспорт JSON</span>
              </button>

              <input
                ref={importInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleFileImport}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="btn-3d-navy min-h-[38px] rounded-lg px-3 text-xs text-[#f5d77f] flex items-center gap-1.5 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Импорт JSON</span>
              </button>
            </div>
          </div>

          {backupMessage && (
            <div
              className={`rounded-lg px-3 py-2 text-xs border ${
                backupMessage.kind === 'ok'
                  ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                  : 'bg-rose-950/50 border-rose-500/40 text-rose-200'
              }`}
            >
              {backupMessage.text}
            </div>
          )}

          <div className="pt-2 border-t border-slate-800/80">
            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="text-xs text-slate-400 hover:text-rose-300 flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Сбросить прогресс к Точке А ({state.owner.startDate})</span>
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-rose-300">Точно сбросить все локальные данные?</span>
                <button
                  type="button"
                  onClick={() => {
                    onResetToPointA();
                    setConfirmReset(false);
                    setBackupMessage({ kind: 'ok', text: 'Прогресс сброшен к стартовой Точке А.' });
                  }}
                  className="min-h-[34px] px-3 rounded bg-rose-700 text-white text-xs font-semibold"
                >
                  Да, сбросить
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="min-h-[34px] px-3 rounded bg-slate-800 text-slate-200 text-xs"
                >
                  Отмена
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
