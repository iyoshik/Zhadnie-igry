import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Box,
  Check,
  Cloud,
  CloudDownload,
  Dumbbell,
  FolderOpen,
  HardDrive,
  Link2,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Sliders,
  Sparkles,
  Upload,
} from 'lucide-react';
import type {
  Avatar3DMorphKey,
  Avatar3DSettings,
  PlayerState,
} from '../../types/rpg';
import {
  AVATAR_MORPH_KEYS,
  AVATAR_MORPH_META,
  bodyFatPctToMorphValue,
  DEFAULT_AVATAR_GLB_PATH,
  normalizeAvatar3DSettings,
  resolveEffectiveAvatarMorphs,
  weightKgToMorphValue,
} from '../../utils/avatarMorphs';
import {
  downloadDriveFileArrayBuffer,
  getAccessToken,
  googleSignIn,
  listDriveGlbFiles,
  type DriveFileItem,
} from '../../utils/googleDrive';
import {
  clearAvatarGlbFromIdb,
  readAvatarGlbFromIdb,
  saveAvatarGlbToIdb,
} from '../../utils/stateStorage';
import { Avatar3DCanvas, type Avatar3DLoadStatus } from '../Avatar3DCanvas';

interface Avatar3DTabProps {
  state: PlayerState;
  onUpdateAvatar3DSettings: (patch: Partial<Avatar3DSettings>) => void;
  onUpdateBodyMetrics: (metrics: { weightKg?: number; bodyFatPct?: number }) => void;
  onToggleGoalPreview: () => void;
}

const MUSCLE_KEYS: readonly Avatar3DMorphKey[] = [
  'muscle_chest',
  'muscle_back',
  'muscle_shoulders',
  'muscle_arms',
  'muscle_core',
  'muscle_legs',
] as const;

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}

export const Avatar3DTab: React.FC<Avatar3DTabProps> = ({
  state,
  onUpdateAvatar3DSettings,
  onUpdateBodyMetrics,
  onToggleGoalPreview,
}) => {
  const settings = useMemo(() => normalizeAvatar3DSettings(state.avatar3d), [state.avatar3d]);

  const { tracker, activeMorphs, displayWeightKg, displayBodyFatPct } = useMemo(
    () => resolveEffectiveAvatarMorphs(state, settings),
    [state, settings]
  );

  const [assetPathInput, setAssetPathInput] = useState<string>(settings.assetPath);
  const [modelBuffer, setModelBuffer] = useState<ArrayBuffer | null>(null);
  const [cachedBufferName, setCachedBufferName] = useState<string | null>(null);
  const [resetCameraSignal, setResetCameraSignal] = useState<number>(0);

  const [loadStatus, setLoadStatus] = useState<Avatar3DLoadStatus>({
    phase: 'idle',
    message: 'Инициализация 3D-сцены...',
    detectedMorphKeys: [],
    missingMorphKeys: [...AVATAR_MORPH_KEYS],
    extraMorphKeys: [],
    meshCount: 0,
    hasAnimations: false,
  });

  // Google Drive .glb picker states
  const [driveFiles, setDriveFiles] = useState<DriveFileItem[]>([]);
  const [drivePickerOpen, setDrivePickerOpen] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const driveAutoFetchTriedRef = useRef<string | null>(null);

  // Sync text input when settings hydrate from IndexedDB / Drive
  useEffect(() => {
    setAssetPathInput(settings.assetPath);
  }, [settings.assetPath]);

  // Hydrate cached .glb binary from IndexedDB when source is local_file or drive
  useEffect(() => {
    let cancelled = false;
    if (settings.sourceType === 'asset') {
      setModelBuffer(null);
      setCachedBufferName(null);
      return;
    }

    void (async () => {
      const cached = await readAvatarGlbFromIdb();
      if (cancelled) return;
      if (cached && cached.buffer.byteLength > 0) {
        setModelBuffer(cached.buffer);
        setCachedBufferName(cached.name);
        return;
      }

      // If source is Google Drive and we have a saved driveFileId + active token, fetch it automatically
      if (
        settings.sourceType === 'drive' &&
        settings.driveFileId &&
        driveAutoFetchTriedRef.current !== settings.driveFileId
      ) {
        driveAutoFetchTriedRef.current = settings.driveFileId;
        const token = await getAccessToken();
        if (!token || cancelled) return;
        setDriveBusy(true);
        setDriveError(null);
        try {
          const buf = await downloadDriveFileArrayBuffer(token, settings.driveFileId);
          if (cancelled) return;
          const fileName = settings.driveFileName || 'yoshik_avatar.glb';
          await saveAvatarGlbToIdb(buf, fileName);
          setModelBuffer(buf);
          setCachedBufferName(fileName);
        } catch (err) {
          if (!cancelled) {
            setDriveError(
              err instanceof Error
                ? err.message
                : 'Не удалось загрузить .glb с Google Диска.'
            );
          }
        } finally {
          if (!cancelled) setDriveBusy(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [settings.sourceType, settings.driveFileId, settings.driveFileName]);

  const activeModelUrl = settings.sourceType === 'asset' ? settings.assetPath : null;
  const activeModelLabel = useMemo(() => {
    if (settings.sourceType === 'local_file') {
      return settings.localFileName || cachedBufferName || 'Локальный .glb';
    }
    if (settings.sourceType === 'drive') {
      return settings.driveFileName || cachedBufferName || 'Google Диск .glb';
    }
    return settings.assetPath || DEFAULT_AVATAR_GLB_PATH;
  }, [settings, cachedBufferName]);

  const handleLocalGlbSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLocalError(null);

    if (!file.name.toLowerCase().endsWith('.glb') && file.type !== 'model/gltf-binary') {
      setLocalError('Выберите файл в формате .glb (например, yoshik_avatar.glb).');
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      if (buffer.byteLength < 12) {
        setLocalError('Файл повреждён или пуст.');
        return;
      }
      await saveAvatarGlbToIdb(buffer, file.name);
      setModelBuffer(buffer);
      setCachedBufferName(file.name);
      onUpdateAvatar3DSettings({
        sourceType: 'local_file',
        localFileName: file.name,
        localFileSize: buffer.byteLength,
      });
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Не удалось прочитать .glb файл с устройства.'
      );
    }
  };

  const handleLoadAssetPath = (targetPath?: string) => {
    const cleaned = (targetPath ?? assetPathInput).trim() || DEFAULT_AVATAR_GLB_PATH;
    setLocalError(null);
    setDriveError(null);
    setAssetPathInput(cleaned);
    setModelBuffer(null);
    setCachedBufferName(null);
    void clearAvatarGlbFromIdb();
    onUpdateAvatar3DSettings({
      sourceType: 'asset',
      assetPath: cleaned,
    });
  };

  const ensureDriveToken = async (): Promise<string | null> => {
    const existing = await getAccessToken();
    if (existing) return existing;
    const { accessToken } = await googleSignIn();
    return accessToken;
  };

  const handleOpenDriveGlbPicker = async () => {
    setDriveBusy(true);
    setDriveError(null);
    try {
      const token = await ensureDriveToken();
      if (!token) {
        setDriveError('Нужен вход в Google Диск для выбора .glb модели.');
        return;
      }
      const files = await listDriveGlbFiles(token, { pageSize: 25 });
      setDriveFiles(files);
      setDrivePickerOpen(true);
      if (files.length === 0) {
        setDriveError('На Google Диске не найдено файлов .glb.');
      }
    } catch (err) {
      setDriveError(
        err instanceof Error ? err.message : 'Ошибка доступа к Google Диску.'
      );
    } finally {
      setDriveBusy(false);
    }
  };

  const handleSelectDriveGlb = async (file: DriveFileItem) => {
    setDriveBusy(true);
    setDriveError(null);
    setLocalError(null);
    try {
      const token = await ensureDriveToken();
      if (!token) {
        setDriveError('Сессия Google Диска истекла — авторизуйтесь повторно.');
        return;
      }
      const buffer = await downloadDriveFileArrayBuffer(token, file.id);
      await saveAvatarGlbToIdb(buffer, file.name);
      driveAutoFetchTriedRef.current = file.id;
      setModelBuffer(buffer);
      setCachedBufferName(file.name);
      setDrivePickerOpen(false);
      onUpdateAvatar3DSettings({
        sourceType: 'drive',
        driveFileId: file.id,
        driveFileName: file.name,
        localFileSize: buffer.byteLength,
      });
    } catch (err) {
      setDriveError(
        err instanceof Error ? err.message : `Не удалось скачать «${file.name}» с Google Диска.`
      );
    } finally {
      setDriveBusy(false);
    }
  };

  // Manual preview slider handlers (immediately update real-time morphTargetInfluences)
  const handlePreviewWeightChange = (weightKg: number) => {
    const clampedWeight = Number(Math.max(50, Math.min(125, weightKg)).toFixed(1));
    const heightCm = state.owner.heightCm || 183;
    onUpdateAvatar3DSettings({
      controlMode: 'manual',
      previewWeightKg: clampedWeight,
      previewBodyFatPct: settings.previewBodyFatPct ?? tracker.effectiveBodyFatPct,
      manualMorphs: {
        ...(settings.manualMorphs ?? {}),
        weight_mass: weightKgToMorphValue(clampedWeight, heightCm),
      },
    });
  };

  const handlePreviewBodyFatChange = (bodyFatPct: number) => {
    const clampedFat = Number(Math.max(6, Math.min(38, bodyFatPct)).toFixed(1));
    onUpdateAvatar3DSettings({
      controlMode: 'manual',
      previewWeightKg: settings.previewWeightKg ?? tracker.effectiveWeightKg,
      previewBodyFatPct: clampedFat,
      manualMorphs: {
        ...(settings.manualMorphs ?? {}),
        body_fat: bodyFatPctToMorphValue(clampedFat),
      },
    });
  };

  const handleManualMorphSlider = (key: Avatar3DMorphKey, value01: number) => {
    const clamped = Number(Math.max(0, Math.min(1, value01)).toFixed(3));
    onUpdateAvatar3DSettings({
      controlMode: 'manual',
      previewWeightKg: settings.previewWeightKg ?? tracker.effectiveWeightKg,
      previewBodyFatPct: settings.previewBodyFatPct ?? tracker.effectiveBodyFatPct,
      manualMorphs: {
        ...(settings.manualMorphs ?? {}),
        [key]: clamped,
      },
    });
  };

  const handleResetToTracker = () => {
    onUpdateAvatar3DSettings({
      controlMode: 'tracker',
      previewWeightKg: undefined,
      previewBodyFatPct: undefined,
      manualMorphs: {},
    });
  };

  const handleCommitBodyMetrics = () => {
    onUpdateBodyMetrics({
      weightKg: displayWeightKg,
      bodyFatPct: displayBodyFatPct,
    });
    setSavedNotice(
      `Сохранено в профиль: ${displayWeightKg.toFixed(1)} кг · жир ${displayBodyFatPct.toFixed(1)}%`
    );
    window.setTimeout(() => setSavedNotice(null), 3000);
  };

  const handleStatusChange = useCallback((status: Avatar3DLoadStatus) => {
    setLoadStatus(status);
  }, []);

  const detectedSet = useMemo(
    () => new Set(loadStatus.detectedMorphKeys),
    [loadStatus.detectedMorphKeys]
  );

  return (
    <section className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
      {/* Hidden native file input for .glb */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".glb,model/gltf-binary"
        onChange={(e) => void handleLocalGlbSelected(e)}
        className="hidden"
      />

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800/80 pb-3">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <Box className="w-5 h-5 text-[#f5d77f] shrink-0" />
            <h2 className="font-display text-lg sm:text-xl font-bold text-[#f5d77f] tracking-wide">
              3D-Аватар · Живая морфология
            </h2>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Загрузка <span className="font-mono text-slate-200">.glb</span> модели (например,{' '}
            <span className="font-mono text-[#f5d77f]">yoshik_avatar.glb</span>) с вращением и
            реальным изменением <span className="font-mono text-slate-300">morphTargetInfluences</span>{' '}
            от веса, % жира и тренировок.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onToggleGoalPreview}
            className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${
              state.goalPreviewStr75
                ? 'bg-emerald-500/20 border border-emerald-400 text-emerald-200'
                : 'btn-3d-navy text-slate-200 hover:text-[#f5d77f]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{state.goalPreviewStr75 ? 'Цель: Сила 75 (вкл)' : 'Превью Сила 75'}</span>
          </button>
          <button
            type="button"
            onClick={() =>
              onUpdateAvatar3DSettings({
                controlMode: settings.controlMode === 'manual' ? 'tracker' : 'manual',
              })
            }
            className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${
              settings.controlMode === 'manual'
                ? 'btn-3d-gold'
                : 'btn-3d-navy text-[#f5d77f]'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>{settings.controlMode === 'manual' ? 'Ручной режим' : 'Авто из трекера'}</span>
          </button>
        </div>
      </div>

      {/* Model Source Controls: Device / Google Drive / Asset Path */}
      <div className="rounded-lg bg-[#060a14]/90 border border-[#d4af37]/30 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#f5d77f]">
            <FolderOpen className="w-3.5 h-3.5 shrink-0" />
            <span>Источник 3D-модели (.glb)</span>
          </div>
          <span className="text-[11px] font-mono text-slate-400 truncate max-w-[260px]">
            {settings.sourceType === 'local_file' && 'Устройство: '}
            {settings.sourceType === 'drive' && 'Google Диск: '}
            {settings.sourceType === 'asset' && 'Путь: '}
            <span className="text-slate-200">{activeModelLabel}</span>
            {settings.localFileSize ? ` (${formatBytes(settings.localFileSize)})` : ''}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn-3d-gold min-h-[36px] px-3 rounded-lg text-xs font-bold flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5 shrink-0" />
            <span>Выбрать .glb с устройства</span>
          </button>

          <button
            type="button"
            disabled={driveBusy}
            onClick={() => void handleOpenDriveGlbPicker()}
            className="btn-3d-navy min-h-[36px] px-3 rounded-lg text-xs font-semibold text-[#f5d77f] flex items-center gap-1.5"
          >
            {driveBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <Cloud className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>Выбрать .glb с Google Диска</span>
          </button>

          <button
            type="button"
            onClick={() => handleLoadAssetPath(DEFAULT_AVATAR_GLB_PATH)}
            className="min-h-[36px] px-2.5 rounded-lg bg-[#080f20] border border-slate-700/90 hover:border-[#d4af37]/60 text-[11px] text-slate-200 font-mono flex items-center gap-1"
            title="Загрузить стандартный путь /models/yoshik_avatar.glb"
          >
            <HardDrive className="w-3 h-3 text-[#d4af37]" />
            <span>yoshik_avatar.glb</span>
          </button>
        </div>

        {/* Custom asset path input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleLoadAssetPath();
          }}
          className="flex items-center gap-2"
        >
          <div className="relative flex-1 min-w-0">
            <Link2 className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={assetPathInput}
              onChange={(e) => setAssetPathInput(e.target.value)}
              placeholder="/models/yoshik_avatar.glb"
              className="w-full min-h-[34px] rounded-md bg-[#04070f] border border-slate-700/90 focus:border-[#d4af37] focus:outline-none pl-8 pr-2.5 text-xs font-mono text-slate-100"
            />
          </div>
          <button
            type="submit"
            className="btn-3d-navy min-h-[34px] px-3 rounded-md text-xs text-slate-200 hover:text-[#f5d77f] whitespace-nowrap"
          >
            Загрузить путь
          </button>
        </form>

        {/* Drive .glb file list */}
        {drivePickerOpen && driveFiles.length > 0 && (
          <div className="rounded-lg bg-[#04070f] border border-[#d4af37]/35 p-2 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-300 px-1">
              <span>Найденные .glb файлы на Google Диске ({driveFiles.length})</span>
              <button
                type="button"
                onClick={() => setDrivePickerOpen(false)}
                className="text-slate-400 hover:text-white"
              >
                Скрыть
              </button>
            </div>
            <div className="max-h-40 overflow-y-auto space-y-1">
              {driveFiles.map((file) => {
                const isSelected =
                  settings.sourceType === 'drive' && settings.driveFileId === file.id;
                return (
                  <button
                    key={file.id}
                    type="button"
                    disabled={driveBusy}
                    onClick={() => void handleSelectDriveGlb(file)}
                    className={`w-full text-left rounded-md px-2.5 py-1.5 text-xs flex items-center justify-between gap-2 border transition-colors ${
                      isSelected
                        ? 'bg-[#d4af37]/20 border-[#f5d77f]/70 text-[#fff1b8]'
                        : 'bg-[#080f20] border-slate-800 hover:border-[#d4af37]/50 text-slate-200'
                    }`}
                  >
                    <span className="truncate font-mono">{file.name}</span>
                    <span className="flex items-center gap-1.5 text-[10px] text-slate-400 shrink-0">
                      {file.size ? formatBytes(Number(file.size)) : ''}
                      <CloudDownload className="w-3.5 h-3.5 text-[#d4af37]" />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {(localError || driveError) && (
          <div className="rounded-md bg-rose-950/50 border border-rose-500/40 px-2.5 py-1.5 text-xs text-rose-200">
            {localError || driveError}
          </div>
        )}
      </div>

      {/* Main 2-Column Interactive Area: 3D Stage + Live Morph Controls */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left: 3D Canvas + Playback Controls + Shape Key Diagnostics */}
        <div className="xl:col-span-6 space-y-2.5">
          <div className="relative">
            <Avatar3DCanvas
              modelUrl={activeModelUrl}
              modelBuffer={modelBuffer}
              modelLabel={activeModelLabel}
              morphValues={activeMorphs}
              autoRotate={settings.autoRotate}
              rotationSpeed={settings.rotationSpeed}
              resetCameraSignal={resetCameraSignal}
              onStatusChange={handleStatusChange}
            />

            {/* Top-left lightweight overlay badge */}
            <div className="pointer-events-none absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-mono border backdrop-blur-sm ${
                  loadStatus.phase === 'loaded'
                    ? 'bg-emerald-950/80 border-emerald-400/50 text-emerald-200'
                    : loadStatus.phase === 'loading'
                      ? 'bg-amber-950/80 border-amber-400/50 text-amber-200'
                      : 'bg-[#060a14]/85 border-[#d4af37]/40 text-[#f5d77f]'
                }`}
              >
                {loadStatus.phase === 'loaded'
                  ? `GLB · ${loadStatus.detectedMorphKeys.length}/9 морфов`
                  : loadStatus.phase === 'loading'
                    ? 'Загрузка GLB...'
                    : '3D-фолбэк манекен'}
              </span>

              <span className="rounded-md bg-[#060a14]/85 border border-slate-700/80 px-2 py-0.5 text-[10px] font-mono text-slate-200 tabular-nums">
                {displayWeightKg.toFixed(1)} кг · жир {displayBodyFatPct.toFixed(1)}%
              </span>
            </div>
          </div>

          {/* Viewport rotation & camera toolbar */}
          <div className="rounded-lg bg-[#060a14]/90 border border-slate-800 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onUpdateAvatar3DSettings({ autoRotate: !settings.autoRotate })
                }
                className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-semibold flex items-center gap-1 border transition-colors ${
                  settings.autoRotate
                    ? 'bg-[#d4af37]/20 border-[#f5d77f]/65 text-[#f5d77f]'
                    : 'bg-[#080f20] border-slate-700 text-slate-300'
                }`}
              >
                {settings.autoRotate ? (
                  <Pause className="w-3 h-3" />
                ) : (
                  <Play className="w-3 h-3" />
                )}
                <span>{settings.autoRotate ? 'Вращение вкл' : 'Пауза'}</span>
              </button>

              <button
                type="button"
                onClick={() => setResetCameraSignal((n) => n + 1)}
                className="min-h-[30px] px-2 rounded-md bg-[#080f20] border border-slate-700 text-[11px] text-slate-300 hover:text-[#f5d77f] flex items-center gap-1"
                title="Сбросить ракурс камеры"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Ракурс</span>
              </button>
            </div>

            <label className="flex items-center gap-2 text-[11px] text-slate-400">
              <span>Скорость</span>
              <input
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={settings.rotationSpeed}
                onChange={(e) =>
                  onUpdateAvatar3DSettings({ rotationSpeed: Number(e.target.value) })
                }
                className="w-20 accent-[#d4af37]"
              />
              <span className="font-mono text-slate-200 w-7 text-right tabular-nums">
                {settings.rotationSpeed.toFixed(1)}×
              </span>
            </label>
          </div>

          {/* Model status & Shape Keys map */}
          <div className="rounded-lg bg-[#060a14]/85 border border-slate-800/90 p-3 space-y-2">
            <p className="text-[11px] text-slate-300 leading-relaxed">{loadStatus.message}</p>
            <div className="flex flex-wrap gap-1">
              {AVATAR_MORPH_KEYS.map((key) => {
                const isDetected = detectedSet.has(key);
                return (
                  <span
                    key={key}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono border ${
                      isDetected
                        ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-200'
                        : 'bg-[#080f20] border-slate-800 text-slate-400'
                    }`}
                    title={
                      isDetected
                        ? `Shape Key "${key}" найден в .glb и активен`
                        : `Shape Key "${key}" не найден в .glb (безопасный фолбэк)`
                    }
                  >
                    {isDetected ? '✓ ' : ''}
                    {key}
                  </span>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right: Real-Time Tracker Linkage + Manual Preview Sliders */}
        <div className="xl:col-span-6 space-y-3">
          {/* Mode Banner + Quick Actions */}
          <div className="rounded-lg bg-[#060a14]/90 border border-[#d4af37]/30 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#f5d77f]">
                <Activity className="w-3.5 h-3.5" />
                <span>
                  {settings.controlMode === 'manual'
                    ? 'Ручной предпросмотр (реальное время)'
                    : 'Связано с показателями трекера'}
                </span>
              </div>
              {settings.controlMode === 'manual' && (
                <button
                  type="button"
                  onClick={handleResetToTracker}
                  className="px-2 py-1 rounded bg-[#080f20] border border-slate-700 hover:border-[#d4af37]/60 text-[11px] text-slate-200 flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3 text-[#d4af37]" />
                  <span>Вернуть данные трекера</span>
                </button>
              )}
            </div>

            <p className="text-[11px] text-slate-400 leading-relaxed">
              Покрутите любой ползунок ниже — модель мгновенно отреагирует. В авто-режиме каналы
              считаются из веса ({state.owner.weightKg.toFixed(1)} кг), % жира (
              {tracker.effectiveBodyFatPct.toFixed(1)}%), тренировок ({tracker.workoutSessionsCount}
              ) и базы (турник {state.benchmarks.pullups}/{state.benchmarks.pullupsGoal}, отжимания{' '}
              {state.benchmarks.pushups}, присед {state.benchmarks.squats60s}).
            </p>

            {/* Body Mass & Body Fat Sliders */}
            <div className="space-y-2.5 pt-1">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-200 font-medium">
                    Вес тела → <span className="font-mono text-[11px] text-[#f5d77f]">weight_mass</span>
                  </span>
                  <span className="font-mono text-[#f5d77f] tabular-nums">
                    {displayWeightKg.toFixed(1)} кг ({Math.round(activeMorphs.weight_mass * 100)}%)
                  </span>
                </div>
                <input
                  type="range"
                  min={55}
                  max={120}
                  step={0.5}
                  value={displayWeightKg}
                  onChange={(e) => handlePreviewWeightChange(Number(e.target.value))}
                  className="w-full accent-[#d4af37]"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-200 font-medium">
                    Процент жира → <span className="font-mono text-[11px] text-[#f5d77f]">body_fat</span>
                  </span>
                  <span className="font-mono text-[#f5d77f] tabular-nums">
                    {displayBodyFatPct.toFixed(1)}% ({Math.round(activeMorphs.body_fat * 100)}%)
                  </span>
                </div>
                <input
                  type="range"
                  min={6}
                  max={36}
                  step={0.5}
                  value={displayBodyFatPct}
                  onChange={(e) => handlePreviewBodyFatChange(Number(e.target.value))}
                  className="w-full accent-amber-400"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-200 font-medium">
                    Прогресс тренировок →{' '}
                    <span className="font-mono text-[11px] text-emerald-300">training_progress</span>
                  </span>
                  <span className="font-mono text-emerald-300 tabular-nums">
                    {Math.round(activeMorphs.training_progress * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={activeMorphs.training_progress}
                  onChange={(e) =>
                    handleManualMorphSlider('training_progress', Number(e.target.value))
                  }
                  className="w-full accent-emerald-400"
                />
              </div>
            </div>

            {/* Commit weight & body fat % to PlayerState.owner */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-800/80">
              <button
                type="button"
                onClick={handleCommitBodyMetrics}
                className="btn-3d-navy min-h-[32px] px-3 rounded-md text-[11px] font-semibold text-[#f5d77f] flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Зафиксировать вес и % жира в профиль</span>
              </button>
              {savedNotice && (
                <span className="text-[11px] text-emerald-300 flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" />
                  {savedNotice}
                </span>
              )}
            </div>
          </div>

          {/* 6 Muscle Group Morph Sliders */}
          <div className="rounded-lg bg-[#060a14]/90 border border-slate-800/90 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#f5d77f]">
                <Dumbbell className="w-3.5 h-3.5" />
                <span>Мышечные группы (Shape Keys)</span>
              </div>
              <span className="text-[10px] font-mono text-slate-400">
                трекер ↔ ручная настройка
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5">
              {MUSCLE_KEYS.map((key) => {
                const meta = AVATAR_MORPH_META[key];
                const val = activeMorphs[key];
                const trackerVal = tracker.morphs[key];
                const hits =
                  tracker.muscleSessionHits[
                    key as keyof typeof tracker.muscleSessionHits
                  ] ?? 0;

                return (
                  <div key={key} className="space-y-1">
                    <div className="flex items-center justify-between gap-1 text-xs">
                      <span className="text-slate-200 font-medium truncate" title={meta.hint}>
                        {meta.label}{' '}
                        <span className="text-[10px] font-mono text-slate-500">
                          {hits > 0 ? `(${hits})` : ''}
                        </span>
                      </span>
                      <span className="font-mono text-[11px] text-[#f5d77f] tabular-nums shrink-0">
                        {Math.round(val * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={val}
                      onChange={(e) => handleManualMorphSlider(key, Number(e.target.value))}
                      className="w-full accent-[#d4af37]"
                      aria-label={`${meta.label} (${key})`}
                    />
                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
                      <span>{key}</span>
                      <span>трекер: {Math.round(trackerVal * 100)}%</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
