import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  HardDrive,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import type { DriveAutoSyncInfo, PlayerState, QuarantineRecord } from '../types/rpg';
import { computeEventLedgerSummary } from '../utils/eventLedger';
import {
  FIELD_BRIDGE_SCHEMA_VERSION,
  FIELD_SQLITE_EXPORT_SNIPPET,
  type FieldImportReport,
} from '../utils/fieldBridge';
import { PROOF_TIER_META } from '../utils/proofTiers';
import {
  clearQuarantineRecordsFromIdb,
  getPersistentStorageCachedStatus,
  readQuarantineRecordsFromIdb,
  requestPersistentStorage,
} from '../utils/stateStorage';
import type { SupabaseProfileId, SupabaseSyncInfo } from '../utils/supabaseSync';
import { PLAYER_STATE_SCHEMA_VERSION } from '../utils/storageGuard';
import { soundEngine } from '../utils/sound';
import { GoogleDrivePanel } from './GoogleDrivePanel';

interface DataSettingsModalProps {
  open: boolean;
  onClose: () => void;
  state: PlayerState;
  driveAutoSyncInfo: DriveAutoSyncInfo;
  supabaseSyncInfo?: SupabaseSyncInfo;
  onSwitchSupabaseProfile?: (mode: SupabaseProfileId | 'auto') => Promise<void> | void;
  onSyncSupabaseNow?: () => void;
  isRestoringData: boolean;
  restoreNotice: { kind: 'ok' | 'info' | 'err'; text: string } | null;
  onConfirmSessionAutoSync: (enabled: boolean, options?: { syncNow?: boolean }) => void;
  onRestoreLatestData: () => Promise<{ ok: boolean; message: string }>;
  onExportBackup: () => void;
  onImportBackup: (
    jsonText: string,
    options?: { fromDrive?: boolean; fallbackTimestamp?: string; mergeWithLocal?: boolean }
  ) => { ok: boolean; error?: string };
  onExportFieldSnapshot: () => void;
  onImportFieldRecords: (
    rawText: string
  ) => { ok: boolean; report?: FieldImportReport; parseErrors: string[]; error?: string };
  onResetToPointA: () => void;
}

export const DataSettingsModal: React.FC<DataSettingsModalProps> = ({
  open,
  onClose,
  state,
  driveAutoSyncInfo,
  supabaseSyncInfo,
  onSwitchSupabaseProfile,
  onSyncSupabaseNow,
  isRestoringData,
  restoreNotice,
  onConfirmSessionAutoSync,
  onRestoreLatestData,
  onExportBackup,
  onImportBackup,
  onExportFieldSnapshot,
  onImportFieldRecords,
  onResetToPointA,
}) => {
  const importInputRef = useRef<HTMLInputElement>(null);
  const fieldFileInputRef = useRef<HTMLInputElement>(null);
  const [backupMessage, setBackupMessage] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [fieldPasteText, setFieldPasteText] = useState('');
  const [fieldBusy, setFieldBusy] = useState(false);
  const [fieldNotice, setFieldNotice] = useState<{
    kind: 'ok' | 'info' | 'err';
    text: string;
    report?: FieldImportReport;
    parseErrors?: string[];
  } | null>(null);
  const [showFieldSchema, setShowFieldSchema] = useState(false);
  const [snippetCopied, setSnippetCopied] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [storedQuarantine, setStoredQuarantine] = useState<QuarantineRecord[]>([]);
  const [showQuarantine, setShowQuarantine] = useState(false);
  const [persistStatus, setPersistStatus] = useState<'granted' | 'denied' | 'unknown'>(() =>
    getPersistentStorageCachedStatus()
  );

  const ledgerSummary = useMemo(() => computeEventLedgerSummary(state), [state]);

  const combinedQuarantine = useMemo(() => {
    const map = new Map<string, QuarantineRecord>();
    for (const q of [...(state.quarantine ?? []), ...storedQuarantine]) {
      if (q?.id && !map.has(q.id)) map.set(q.id, q);
    }
    return Array.from(map.values());
  }, [state.quarantine, storedQuarantine]);

  useEffect(() => {
    if (!open) return;
    setPersistStatus(getPersistentStorageCachedStatus());
    void readQuarantineRecordsFromIdb().then(setStoredQuarantine);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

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

  const runFieldImport = (rawText: string, sourceLabel: string) => {
    const res = onImportFieldRecords(rawText);
    if (!res.ok || !res.report) {
      setFieldNotice({
        kind: 'err',
        text: res.error ?? 'Не удалось разобрать полевые записи.',
        parseErrors: res.parseErrors,
      });
      return null;
    }
    const r = res.report;
    setFieldNotice({
      kind: r.importedCount > 0 ? 'ok' : 'info',
      text: `${sourceLabel}: принято ${r.importedCount} из ${r.totalReceived} (дублей пропущено: ${r.skippedDuplicates}, отклонено: ${r.rejectedCount}${r.totalXpDelta > 0 ? `, +${r.totalXpDelta} XP` : ''}).`,
      report: r,
      parseErrors: res.parseErrors,
    });
    return r;
  };

  const handleFieldFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      runFieldImport(text, `Файл ${file.name}`);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handlePullServerFieldInbox = async () => {
    setFieldBusy(true);
    setFieldNotice(null);
    try {
      const res = await fetch('/api/field/inbox');
      if (!res.ok) {
        const errPayload = (await res.json().catch(() => null)) as { error?: string } | null;
        setFieldNotice({
          kind: 'err',
          text: errPayload?.error ?? `Локальный буфер недоступен (HTTP ${res.status}). Используйте импорт файла или вставку JSON/JSONL.`,
        });
        return;
      }
      const data = (await res.json()) as { count?: number; records?: unknown[] };
      const records = Array.isArray(data.records) ? data.records : [];
      if (records.length === 0) {
        setFieldNotice({
          kind: 'info',
          text: 'Локальный буфер (/api/field/inbox) пуст — новых полевых записей с tgcloud пока нет.',
        });
        return;
      }
      const report = runFieldImport(JSON.stringify({ records }), 'Буфер /api/field/inbox');
      if (report) {
        const idsToAck = [
          ...report.importedExternalIds,
          ...report.items.filter((i) => i.status === 'duplicate').map((i) => i.externalId),
        ];
        if (idsToAck.length > 0) {
          await fetch('/api/field/inbox/ack', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ externalIds: idsToAck }),
          }).catch(() => undefined);
        }
      }
    } catch {
      setFieldNotice({
        kind: 'err',
        text: 'Сервер /api/field/inbox не отвечает (автономный режим). Загрузите .json/.jsonl файл или вставьте текст вручную.',
      });
    } finally {
      setFieldBusy(false);
    }
  };

  const handleCopySqliteSnippet = async () => {
    try {
      await navigator.clipboard.writeText(FIELD_SQLITE_EXPORT_SNIPPET);
      setSnippetCopied(true);
      window.setTimeout(() => setSnippetCopied(false), 2000);
    } catch {
      // ignore clipboard restriction
    }
  };

  const tgSyncedCount = useMemo(
    () =>
      state.eventLog.filter(
        (ev) => typeof ev.actionKey === 'string' && ev.actionKey.startsWith('tg_field:') && !ev.isReversal
      ).length,
    [state.eventLog]
  );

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
    <AnimatePresence>
      {open && (
        <motion.div
          key="data-settings-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="data-settings-modal-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }}
          className="fixed inset-0 z-50 bg-[#081711]/88 backdrop-blur-sm flex items-start justify-center p-3 sm:p-5 overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            key="data-settings-sheet"
            initial={{ opacity: 0, y: 18, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.97 }}
            transition={{ duration: 0.22, ease: [0.2, 0, 0, 1] }}
            className="deco-panel w-full max-w-3xl rounded-xl p-4 sm:p-5 space-y-5 my-4 border-[#C88A3B]"
          >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#5C4018] pb-3">
          <div>
            <h3
              id="data-settings-modal-title"
              className="font-display text-xl font-bold text-[#E6B566] flex items-center gap-2"
            >
              <Database className="w-5 h-5 text-[#C88A3B] shrink-0" />
              <span>Данные, синхронизация и бэкапы</span>
            </h3>
            <p className="text-xs text-[#CFE2D7]/75 mt-0.5">
              Единый центр управления: Supabase (облако prod/dev) + IndexedDB + Google Drive + экспорт/импорт JSON
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-lg bg-[#143528] hover:bg-[#1B3F30] text-[#CFE2D7] hover:text-white flex items-center justify-center shrink-0"
            aria-label="Закрыть окно данных и настроек"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Supabase Cloud Autosave & Environment Switcher (prod vs dev) */}
        {supabaseSyncInfo && (
          <div
            className={`rounded-xl border p-3.5 space-y-2.5 ${
              supabaseSyncInfo.profileId === 'dev'
                ? 'bg-amber-950/25 border-amber-500/50'
                : 'bg-[#0B2017]/90 border-emerald-500/40'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Database
                  className={`w-4 h-4 shrink-0 ${
                    supabaseSyncInfo.profileId === 'dev' ? 'text-amber-300' : 'text-emerald-300'
                  }`}
                />
                <span
                  className={
                    supabaseSyncInfo.profileId === 'dev' ? 'text-amber-200' : 'text-emerald-200'
                  }
                >
                  Облачное автосохранение · Supabase
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                    supabaseSyncInfo.profileId === 'dev'
                      ? 'bg-amber-500/20 border-amber-400/70 text-amber-200'
                      : 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200'
                  }`}
                >
                  id = {supabaseSyncInfo.profileId}
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] font-mono">
                <span
                  className={
                    supabaseSyncInfo.status === 'synced'
                      ? 'text-emerald-300'
                      : supabaseSyncInfo.status === 'error'
                        ? 'text-rose-300'
                        : 'text-amber-300'
                  }
                >
                  {supabaseSyncInfo.status === 'synced'
                    ? 'Синхронизировано'
                    : supabaseSyncInfo.status === 'loading'
                      ? 'Загрузка...'
                      : supabaseSyncInfo.status === 'syncing'
                        ? 'Сохранение...'
                        : supabaseSyncInfo.status === 'offline'
                          ? 'Офлайн (локальный буфер)'
                          : supabaseSyncInfo.status === 'error'
                            ? 'Ошибка сети'
                            : 'Ожидание'}
                </span>
                {onSyncSupabaseNow && (
                  <button
                    type="button"
                    onClick={() => onSyncSupabaseNow()}
                    className="btn-3d-navy min-h-[28px] px-2 rounded text-[10px] text-[#E6B566] flex items-center gap-1"
                    title="Принудительно сверить локальный кэш с Supabase"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Сверить</span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#CFE2D7]/80">
              <span>
                Режим: <strong className="text-[#F4EFE6]">{supabaseSyncInfo.envReason}</strong>
                {supabaseSyncInfo.lastSyncedAt
                  ? ` · Синхр: ${new Date(supabaseSyncInfo.lastSyncedAt).toLocaleString('ru-RU', {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}`
                  : ''}
              </span>
              {onSwitchSupabaseProfile && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void onSwitchSupabaseProfile('prod')}
                    className={`min-h-[28px] px-2.5 rounded text-[10px] font-bold border transition-colors ${
                      supabaseSyncInfo.profileId === 'prod' &&
                      supabaseSyncInfo.envSource === 'override'
                        ? 'bg-emerald-500/25 border-emerald-400 text-emerald-100'
                        : 'bg-[#143528] border-[#5C4018] text-[#CFE2D7] hover:border-emerald-400/70'
                    }`}
                  >
                    PROD
                  </button>
                  <button
                    type="button"
                    onClick={() => void onSwitchSupabaseProfile('dev')}
                    className={`min-h-[28px] px-2.5 rounded text-[10px] font-bold border transition-colors ${
                      supabaseSyncInfo.profileId === 'dev' &&
                      supabaseSyncInfo.envSource === 'override'
                        ? 'bg-amber-500/25 border-amber-400 text-amber-100'
                        : 'bg-[#143528] border-[#5C4018] text-[#CFE2D7] hover:border-amber-400/70'
                    }`}
                  >
                    DEV
                  </button>
                  {supabaseSyncInfo.envSource === 'override' && (
                    <button
                      type="button"
                      onClick={() => void onSwitchSupabaseProfile('auto')}
                      className="min-h-[28px] px-2 rounded text-[10px] bg-[#143528] border border-[#5C4018] text-[#CFE2D7]/80 hover:text-white"
                      title="Вернуться к автоопределению prod/dev"
                    >
                      Авто
                    </button>
                  )}
                </div>
              )}
            </div>

            {supabaseSyncInfo.errorMessage && (
              <div className="text-[11px] text-amber-200 bg-amber-950/45 border border-amber-500/35 rounded-md px-2.5 py-1.5">
                {supabaseSyncInfo.errorMessage}
              </div>
            )}

            <p className="text-[10.5px] text-[#CFE2D7]/65 leading-snug">
              Локальные кэши и облачные строки <code className="text-[#E6B566]">prod</code> и{' '}
              <code className="text-amber-300">dev</code> полностью изолированы. Переключение подтягивает выбранный профиль из Supabase без перезаписи соседнего. Также работают флаги{' '}
              <code className="text-[#CFE2D7]">?env=dev</code> / <code className="text-[#CFE2D7]">#dev</code> и{' '}
              <code className="text-[#CFE2D7]">?env=prod</code>.
            </p>
          </div>
        )}

        {/* Storage & Unified EventLog Health Summary */}
        <div className="rounded-xl bg-[#0B2017]/85 border border-[#5C4018] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
              <HardDrive className="w-4 h-4 shrink-0" />
              <span>Хранилище и единый журнал событий</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#143528] border border-[#C88A3B]/45 text-[#E6B566]">
                Schema v{state.schemaVersion ?? PLAYER_STATE_SCHEMA_VERSION}
              </span>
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
                  className="text-[11px] text-[#E6B566] hover:underline"
                >
                  Запросить
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
            <div className="rounded-lg bg-[#0E291E]/90 border border-[#5C4018] p-2.5">
              <div className="text-[10px] text-[#CFE2D7]/75 font-sans">Сохранено</div>
              <div className="text-[#F4EFE6] font-semibold mt-0.5 text-[11px]">{savedAtLabel}</div>
            </div>
            <div className="rounded-lg bg-[#0E291E]/90 border border-[#5C4018] p-2.5">
              <div className="text-[10px] text-[#CFE2D7]/75 font-sans">Записей Хроники</div>
              <div className="text-[#E6B566] font-bold mt-0.5">
                {ledgerSummary.totalEvents} <span className="text-[10px] text-[#CFE2D7]/75 font-normal">(без лимита)</span>
              </div>
            </div>
            <div className="rounded-lg bg-[#0E291E]/90 border border-[#5C4018] p-2.5">
              <div className="text-[10px] text-[#CFE2D7]/75 font-sans">Факты / Корректировки</div>
              <div className="text-emerald-300 font-bold mt-0.5">
                {ledgerSummary.rewardEventsCount} /{' '}
                <span className="text-amber-300">{ledgerSummary.reversalEventsCount}</span>
              </div>
            </div>
            <div className="rounded-lg bg-[#0E291E]/90 border border-[#5C4018] p-2.5">
              <div className="text-[10px] text-[#CFE2D7]/75 font-sans">Активных дней · Карантин</div>
              <div className="text-[#E6B566] font-bold mt-0.5">
                {ledgerSummary.activeDaysCount} ·{' '}
                <span className={combinedQuarantine.length > 0 ? 'text-amber-300' : 'text-emerald-300'}>
                  Кар: {combinedQuarantine.length}
                </span>
              </div>
            </div>
          </div>

          {combinedQuarantine.length > 0 && (
            <div className="rounded-lg bg-amber-950/35 border border-amber-500/45 p-2.5 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-amber-200">
                  Карантин данных ({combinedQuarantine.length}) — сырые payload сохранены без затирания
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowQuarantine((v) => !v)}
                    className="text-[11px] text-[#E6B566] hover:underline"
                  >
                    {showQuarantine ? 'Скрыть' : 'Посмотреть'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void clearQuarantineRecordsFromIdb().then(() => setStoredQuarantine([]));
                    }}
                    className="text-[11px] text-rose-300 hover:underline"
                  >
                    Очистить хранилище карантина
                  </button>
                </div>
              </div>
              {showQuarantine && (
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1 text-[11px]">
                  {combinedQuarantine.slice(0, 15).map((item) => (
                    <div key={item.id} className="rounded bg-[#081711]/90 border border-amber-500/30 p-2 space-y-0.5">
                      <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-amber-300">
                        <span>{item.category} · {item.source}{item.externalId ? ` · ${item.externalId}` : ''}</span>
                        <span>{item.recordedAt.slice(0, 19).replace('T', ' ')}</span>
                      </div>
                      <div className="text-[#F4EFE6]/90">{item.reason}</div>
                      <div className="font-mono text-[10px] text-[#CFE2D7]/75 truncate">{item.rawPayload}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-[#CFE2D7]/75">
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
                    : 'bg-[#143528] border-[#C88A3B]/55 text-[#E6B566]'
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

        {/* Field Bridge Contour: iPhone SE 2020 -> tgcloud (SQLite) -> Zhadnie-igry */}
        <div className="rounded-xl bg-[#0B2017]/85 border border-[#C88A3B]/50 p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h4 className="font-display text-base font-bold text-[#E6B566] flex items-center gap-2">
                <Radio className="w-4 h-4 text-[#E6B566] shrink-0" />
                <span>Полевой контур · Telegram-пульт / tgcloud</span>
              </h4>
              <p className="text-xs text-[#CFE2D7]/75 mt-0.5">
                Приём полевых улик (JSON / JSONL из SQLite на tgcloud) в единый EventLog с проверкой T1–T5, анти-фарма и дедупликацией по ID
              </p>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#143528] border border-[#C88A3B]/55 text-[#E6B566] tabular-nums shrink-0">
              В Хронике из TG: {tgSyncedCount}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fieldFileInputRef}
              type="file"
              accept=".json,.jsonl,application/json,text/plain"
              onChange={handleFieldFileSelected}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fieldFileInputRef.current?.click()}
              className="btn-3d-gold min-h-[36px] px-3 rounded-lg text-xs flex items-center gap-1.5 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Импорт .json / .jsonl</span>
            </button>

            <button
              type="button"
              disabled={fieldBusy}
              onClick={() => void handlePullServerFieldInbox()}
              className="btn-3d-emerald min-h-[36px] px-3 rounded-lg text-xs flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${fieldBusy ? 'animate-spin' : ''}`} />
              <span>{fieldBusy ? 'Проверка буфера...' : 'Забрать из /api/field/inbox'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onExportFieldSnapshot();
                setFieldNotice({
                  kind: 'ok',
                  text: 'Экспортирован контекст для Telegram-бота (уровень, ворота, контур, квоты 7д, активные привычки и synced IDs).',
                });
              }}
              className="btn-3d-navy min-h-[36px] px-3 rounded-lg text-xs text-[#E6B566] flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-[#E6B566]" />
              <span>Экспорт контекста боту</span>
            </button>

            <button
              type="button"
              onClick={() => setShowFieldSchema((v) => !v)}
              className="min-h-[36px] px-2.5 rounded-lg bg-[#0E291E] border border-[#5C4018] text-[11px] text-[#CFE2D7] hover:text-[#E6B566] whitespace-nowrap"
            >
              {showFieldSchema ? 'Скрыть схему SQLite' : 'Схема SQLite → JSON'}
            </button>
          </div>

          {/* Quick paste box for JSON / JSONL from Telegram / tgcloud */}
          <div className="space-y-1.5">
            <textarea
              rows={3}
              value={fieldPasteText}
              onChange={(e) => setFieldPasteText(e.target.value)}
              placeholder='Вставьте JSON-массив, JSON-конверт или JSONL из tgcloud (например: {"externalId":"tg_1042","kind":"action","title":"Турник 4х6","proofText":"4 подхода по 6 повт, фото","hasPhoto":true,"reps":6,"exercise":"pullups"})'
              className="w-full rounded-lg bg-[#0E291E] border border-[#5C4018] p-2.5 text-[11px] font-mono text-[#F4EFE6] placeholder:text-[#CFE2D7]/55 focus:outline-none focus:border-[#E6B566]"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-mono text-[#CFE2D7]/60">
                Схема: {FIELD_BRIDGE_SCHEMA_VERSION} · Без фонового поллинга
              </span>
              <button
                type="button"
                disabled={!fieldPasteText.trim()}
                onClick={() => {
                  const rep = runFieldImport(fieldPasteText, 'Вставка JSON/JSONL');
                  if (rep && rep.importedCount > 0) {
                    setFieldPasteText('');
                  }
                }}
                className="btn-3d-navy min-h-[34px] px-3 rounded-md text-xs text-[#E6B566] disabled:opacity-45 disabled:cursor-not-allowed"
              >
                Принять в Хронику
              </button>
            </div>
          </div>

          {showFieldSchema && (
            <div className="rounded-lg bg-[#081711] border border-[#5C4018] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#E6B566]">
                  Выгрузка из SQLite на tgcloud (формат v1)
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopySqliteSnippet()}
                  className="px-2 py-1 rounded bg-[#0B2017] border border-[#5C4018] text-[10px] text-[#F4EFE6]/90 hover:text-[#E6B566] flex items-center gap-1"
                >
                  {snippetCopied ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3" />}
                  <span>{snippetCopied ? 'Скопировано' : 'Копировать'}</span>
                </button>
              </div>
              <pre className="text-[10px] font-mono text-[#CFE2D7] whitespace-pre-wrap break-words overflow-x-auto leading-relaxed">
                {FIELD_SQLITE_EXPORT_SNIPPET}
              </pre>
            </div>
          )}

          {fieldNotice && (
            <div
              className={`rounded-lg px-3 py-2 text-xs border space-y-1.5 ${
                fieldNotice.kind === 'err'
                  ? 'bg-rose-950/50 border-rose-500/40 text-rose-200'
                  : fieldNotice.kind === 'ok'
                    ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                    : 'bg-[#143528] border-[#C88A3B]/55 text-[#E6B566]'
              }`}
            >
              <div>{fieldNotice.text}</div>
              {fieldNotice.report && fieldNotice.report.items.length > 0 && (
                <div className="space-y-1 pt-1 border-t border-white/10 max-h-36 overflow-y-auto text-[11px]">
                  {fieldNotice.report.items.slice(0, 12).map((item) => (
                    <div key={`${item.externalId}_${item.status}`} className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        {item.status === 'imported' ? '✓' : item.status === 'duplicate' ? '↺' : '✕'}{' '}
                        <span className="font-mono text-[10px] opacity-75">[{item.externalId}]</span>{' '}
                        {item.title}
                        {item.reason ? ` — ${item.reason}` : ''}
                      </span>
                      <span className="font-mono text-[10px] shrink-0">
                        {item.proofTier ? `${PROOF_TIER_META[item.proofTier].shortCode} · ` : ''}
                        {item.xpDelta > 0 ? `+${item.xpDelta} XP` : item.status === 'duplicate' ? 'дубль' : '0 XP'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {fieldNotice.parseErrors && fieldNotice.parseErrors.length > 0 && (
                <div className="text-[10.5px] text-amber-200/90">
                  Ошибки разбора: {fieldNotice.parseErrors.slice(0, 3).join(' · ')}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Local JSON Backup & Safe Reset */}
        <div className="rounded-xl bg-[#0B2017]/85 border border-[#5C4018] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-display text-base font-bold text-[#E6B566]">
                Локальный JSON-бэкап и сброс
              </h4>
              <p className="text-xs text-[#CFE2D7]/75">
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
                className="btn-3d-navy min-h-[38px] rounded-lg px-3 text-xs text-[#E6B566] flex items-center gap-1.5 whitespace-nowrap"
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

          <div className="pt-2 border-t border-[#5C4018]">
            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="text-xs text-[#CFE2D7]/75 hover:text-rose-300 flex items-center gap-1.5"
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
                  className="min-h-[34px] px-3 rounded bg-[#143528] text-[#F4EFE6]/90 text-xs"
                >
                  Отмена
                </button>
              </div>
            )}
          </div>
        </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
