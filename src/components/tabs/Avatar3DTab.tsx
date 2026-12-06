import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Box,
  Check,
  Cloud,
  CloudDownload,
  Database,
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
  computeAvatarEngineTelemetry,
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
  readAvatarGlbFromIdb,
  saveAvatarGlbToIdb,
} from '../../utils/stateStorage';
import { Avatar3DCanvas, type Avatar3DLoadStatus } from '../Avatar3DCanvas';

interface Avatar3DTabProps {
  state: PlayerState;
  onUpdateAvatar3DSettings: (patch: Partial<Avatar3DSettings>) => void;
  onUpdateBodyMetrics: (metrics: { weightKg?: number; bodyFatPct?: number }) => void;
  onToggleGoalPreview: () => void;
  onOpenFlowStudio?: () => void;
}

const MUSCLE_KEYS: readonly Avatar3DMorphKey[] = [
  'muscle_chest',
  'muscle_back',
  'muscle_shoulders',
  'muscle_arms',
  'muscle_core',
  'muscle_legs',
] as const;

type ResolvedDeliverySource =
  | 'device_session'
  | 'idb_cache'
  | 'drive_live'
  | 'drive_cached'
  | 'asset_path'
  | 'fallback';

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}

function getDeliverySourceLabel(source: ResolvedDeliverySource): string {
  switch (source) {
    case 'device_session':
      return 'Устройство (локальный .glb + кэш IndexedDB)';
    case 'idb_cache':
      return 'Кэш IndexedDB (avatar_3d_glb_blob_v1)';
    case 'drive_live':
      return 'Google Диск (загружен + сохранён в IndexedDB)';
    case 'drive_cached':
      return 'Google Диск (из кэша IndexedDB)';
    case 'asset_path':
      return 'Путь к ассету приложения';
    default:
      return 'Ожидание .glb модели';
  }
}

const ANIMATION_LABELS: Record<string, string> = {
  idle: 'Idle · Стойка',
  walk: 'Walk · Шаг',
  run: 'Run · Бег',
};

function formatAnimationLabel(name: string): string {
  return ANIMATION_LABELS[name.trim().toLowerCase()] ?? name;
}

function sortAnimationClips(clips: string[]): string[] {
  const rank = (name: string) => {
    const low = name.trim().toLowerCase();
    if (low === 'idle') return 0;
    if (low === 'walk') return 1;
    if (low === 'run') return 2;
    return 10;
  };
  return [...clips].sort((a, b) => rank(a) - rank(b));
}

export const Avatar3DTab: React.FC<Avatar3DTabProps> = ({
  state,
  onUpdateAvatar3DSettings,
  onUpdateBodyMetrics,
  onToggleGoalPreview,
  onOpenFlowStudio,
}) => {
  const settings = useMemo(() => normalizeAvatar3DSettings(state.avatar3d), [state.avatar3d]);

  const { tracker, activeMorphs, displayWeightKg, displayBodyFatPct } = useMemo(
    () => resolveEffectiveAvatarMorphs(state, settings),
    [state, settings]
  );

  const engineTelemetry = useMemo(() => computeAvatarEngineTelemetry(state), [state]);

  const [assetPathInput, setAssetPathInput] = useState<string>(settings.assetPath);
  const [modelBuffer, setModelBuffer] = useState<ArrayBuffer | null>(null);
  const [cachedBufferInfo, setCachedBufferInfo] = useState<{
    name: string;
    size: number;
    buffer: ArrayBuffer;
  } | null>(null);
  const [isHydratingSource, setIsHydratingSource] = useState<boolean>(
    () => settings.sourceType !== 'asset'
  );
  const [deliverySource, setDeliverySource] = useState<ResolvedDeliverySource>(
    () => (settings.sourceType === 'asset' ? 'asset_path' : 'idb_cache')
  );
  const [resetCameraSignal, setResetCameraSignal] = useState<number>(0);
  const [selectedAnimation, setSelectedAnimation] = useState<string>('Idle');

  const [loadStatus, setLoadStatus] = useState<Avatar3DLoadStatus>({
    phase: 'idle',
    message: 'Инициализация 3D-сцены...',
    detectedMorphKeys: [],
    missingMorphKeys: [...AVATAR_MORPH_KEYS],
    extraMorphKeys: [],
    meshCount: 0,
    rigName: null,
    boneCount: 0,
    unweightedSkinnedConverted: 0,
    hasAnimations: false,
    availableAnimations: [],
    activeAnimation: null,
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
  const modelBufferRef = useRef<ArrayBuffer | null>(null);
  modelBufferRef.current = modelBuffer;

  // Sync text input when settings hydrate from IndexedDB / Drive
  useEffect(() => {
    setAssetPathInput(settings.assetPath);
  }, [settings.assetPath]);

  // Hydrate cached .glb binary from IndexedDB (avatar_3d_glb_blob_v1) without clearing existing cache
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      if (settings.sourceType !== 'asset' && !modelBufferRef.current) {
        setIsHydratingSource(true);
      }

      const cached = await readAvatarGlbFromIdb();
      if (cancelled) return;

      if (cached && cached.buffer.byteLength > 0) {
        setCachedBufferInfo({
          name: cached.name,
          size: cached.size,
          buffer: cached.buffer,
        });
      } else {
        setCachedBufferInfo(null);
      }

      if (settings.sourceType === 'asset') {
        setModelBuffer(null);
        setDeliverySource('asset_path');
        setIsHydratingSource(false);
        return;
      }

      if (cached && cached.buffer.byteLength > 0) {
        setModelBuffer(cached.buffer);
        setDeliverySource(settings.sourceType === 'drive' ? 'drive_cached' : 'idb_cache');
        setIsHydratingSource(false);
        return;
      }

      // If source is Google Drive and cache is empty on this device, auto-download when Drive token is ready
      if (
        settings.sourceType === 'drive' &&
        settings.driveFileId &&
        driveAutoFetchTriedRef.current !== settings.driveFileId
      ) {
        driveAutoFetchTriedRef.current = settings.driveFileId;
        const token = await getAccessToken();
        if (token && !cancelled) {
          setDriveBusy(true);
          setDriveError(null);
          try {
            const buf = await downloadDriveFileArrayBuffer(token, settings.driveFileId);
            if (cancelled) return;
            const fileName = settings.driveFileName || 'yoshik_avatar.glb';
            await saveAvatarGlbToIdb(buf, fileName);
            setCachedBufferInfo({ name: fileName, size: buf.byteLength, buffer: buf });
            setModelBuffer(buf);
            setDeliverySource('drive_live');
            setIsHydratingSource(false);
            return;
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
      }

      if (!cancelled) {
        setModelBuffer(null);
        setDeliverySource('fallback');
        setIsHydratingSource(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [settings.sourceType, settings.driveFileId, settings.driveFileName]);

  const activeModelUrl = settings.sourceType === 'asset' ? settings.assetPath : null;
  const activeModelLabel = useMemo(() => {
    if (settings.sourceType === 'local_file') {
      return settings.localFileName || cachedBufferInfo?.name || 'Локальный .glb';
    }
    if (settings.sourceType === 'drive') {
      return settings.driveFileName || cachedBufferInfo?.name || 'Google Диск .glb';
    }
    return settings.assetPath || DEFAULT_AVATAR_GLB_PATH;
  }, [settings, cachedBufferInfo]);

  const activeFileSize = useMemo(() => {
    if (modelBuffer && modelBuffer.byteLength > 0) return modelBuffer.byteLength;
    return settings.localFileSize || cachedBufferInfo?.size;
  }, [modelBuffer, settings.localFileSize, cachedBufferInfo]);

  const handleLocalGlbSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLocalError(null);
    setDriveError(null);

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
      setCachedBufferInfo({ name: file.name, size: buffer.byteLength, buffer });
      setModelBuffer(buffer);
      setDeliverySource('device_session');
      setIsHydratingSource(false);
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
    setDeliverySource('asset_path');
    setIsHydratingSource(false);
    // Keep existing IndexedDB blob intact so user can switch back without re-uploading
    onUpdateAvatar3DSettings({
      sourceType: 'asset',
      assetPath: cleaned,
    });
  };

  const handleRestoreFromIdbCache = () => {
    if (!cachedBufferInfo) return;
    setLocalError(null);
    setDriveError(null);
    setModelBuffer(cachedBufferInfo.buffer);
    setDeliverySource('idb_cache');
    setIsHydratingSource(false);
    onUpdateAvatar3DSettings({
      sourceType: 'local_file',
      localFileName: cachedBufferInfo.name,
      localFileSize: cachedBufferInfo.size,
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
      setCachedBufferInfo({ name: file.name, size: buffer.byteLength, buffer });
      setModelBuffer(buffer);
      setDeliverySource('drive_live');
      setIsHydratingSource(false);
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

  const handleDownloadSavedDriveModel = async () => {
    if (!settings.driveFileId) return;
    await handleSelectDriveGlb({
      id: settings.driveFileId,
      name: settings.driveFileName || 'yoshik_avatar.glb',
      mimeType: 'model/gltf-binary',
    });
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
    if (status.phase === 'loaded' && status.activeAnimation) {
      setSelectedAnimation((prev) =>
        status.availableAnimations.includes(prev) ? prev : status.activeAnimation!
      );
    }
  }, []);

  const orderedAnimations = useMemo(
    () => sortAnimationClips(loadStatus.availableAnimations),
    [loadStatus.availableAnimations]
  );

  const currentActiveAnimation = useMemo(() => {
    if (orderedAnimations.length === 0) return null;
    const found = orderedAnimations.find(
      (c) => c.toLowerCase() === selectedAnimation.toLowerCase()
    );
    return found ?? loadStatus.activeAnimation ?? orderedAnimations[0];
  }, [orderedAnimations, selectedAnimation, loadStatus.activeAnimation]);

  const detectedSet = useMemo(
    () => new Set(loadStatus.detectedMorphKeys),
    [loadStatus.detectedMorphKeys]
  );

  const effectiveSourceLabel =
    loadStatus.phase === 'loaded'
      ? getDeliverySourceLabel(deliverySource)
      : loadStatus.phase === 'loading' || isHydratingSource
        ? 'Загрузка...'
        : 'Ошибка загрузки .glb';

  const needsSavedDriveFetch =
    settings.sourceType === 'drive' &&
    Boolean(settings.driveFileId) &&
    !modelBuffer &&
    !isHydratingSource;

  const needsLocalReupload =
    settings.sourceType === 'local_file' && !modelBuffer && !isHydratingSource;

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
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#5C4018] pb-3">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <Box className="w-5 h-5 text-[#E6B566] shrink-0" />
            <h2 className="font-display text-lg sm:text-xl font-bold text-[#E6B566] tracking-wide">
              3D-Аватар · Живая морфология
            </h2>
          </div>
          <p className="text-xs text-[#CFE2D7]/75 leading-relaxed">
            Загрузка <span className="font-mono text-[#F4EFE6]/90">.glb</span> модели (включая{' '}
            <span className="font-mono text-[#E6B566]">yoshik_avatar.glb</span> со скелетом{' '}
            <span className="font-mono text-[#CFE2D7]">YoshikRig</span>) с вращением и плавным
            обновлением <span className="font-mono text-[#CFE2D7]">morphTargetInfluences</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onToggleGoalPreview}
            className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${
              state.goalPreviewStr75
                ? 'bg-emerald-500/20 border border-emerald-400 text-emerald-200'
                : 'btn-3d-navy text-[#F4EFE6]/90 hover:text-[#E6B566]'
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
                : 'btn-3d-navy text-[#E6B566]'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>{settings.controlMode === 'manual' ? 'Ручной режим' : 'Авто из трекера'}</span>
          </button>
        </div>
      </div>

      {/* Model Source Controls: Device / Google Drive / IndexedDB Cache / Asset Path */}
      <div className="rounded-lg bg-[#0B2017]/90 border border-[#C88A3B]/30 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#E6B566]">
            <FolderOpen className="w-3.5 h-3.5 shrink-0" />
            <span>Источник 3D-модели (.glb)</span>
          </div>
          <span className="text-[11px] font-mono text-[#CFE2D7]/75 truncate max-w-[300px]">
            <span className="text-[#F4EFE6]/90">{activeModelLabel}</span>
            {activeFileSize ? ` (${formatBytes(activeFileSize)})` : ''}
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
            className="btn-3d-navy min-h-[36px] px-3 rounded-lg text-xs font-semibold text-[#E6B566] flex items-center gap-1.5"
          >
            {driveBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <Cloud className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>Выбрать .glb с Google Диска</span>
          </button>

          {cachedBufferInfo && settings.sourceType === 'asset' && (
            <button
              type="button"
              onClick={handleRestoreFromIdbCache}
              className="min-h-[36px] px-2.5 rounded-lg bg-emerald-950/50 border border-emerald-500/45 hover:border-emerald-400 text-[11px] text-emerald-200 font-medium flex items-center gap-1.5"
              title={`Открыть сохранённый в IndexedDB файл ${cachedBufferInfo.name}`}
            >
              <Database className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate max-w-[160px]">Из кэша: {cachedBufferInfo.name}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => handleLoadAssetPath(DEFAULT_AVATAR_GLB_PATH)}
            className="min-h-[36px] px-2.5 rounded-lg bg-[#0E291E] border border-[#5C4018] hover:border-[#C88A3B]/60 text-[11px] text-[#F4EFE6]/90 font-mono flex items-center gap-1"
            title="Загрузить стандартный путь /models/yoshik_avatar.glb"
          >
            <HardDrive className="w-3 h-3 text-[#C88A3B]" />
            <span>/models/yoshik_avatar.glb</span>
          </button>

          {onOpenFlowStudio && (
            <button
              type="button"
              onClick={onOpenFlowStudio}
              className="min-h-[36px] px-2.5 rounded-lg bg-[#143528] border border-[#34D399]/55 hover:border-[#34D399] text-[11px] font-semibold text-[#34D399] flex items-center gap-1"
              title="Открыть вкладку Flow для пересборки .glb через TRELLIS.2 или 2D LivePortrait в Colab"
            >
              <Sparkles className="w-3 h-3" />
              <span>Colab · TRELLIS.2 / Flow</span>
            </button>
          )}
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
            <Link2 className="w-3.5 h-3.5 text-[#CFE2D7]/75 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={assetPathInput}
              onChange={(e) => setAssetPathInput(e.target.value)}
              placeholder="/models/yoshik_avatar.glb"
              className="w-full min-h-[34px] rounded-md bg-[#081711] border border-[#5C4018] focus:border-[#C88A3B] focus:outline-none pl-8 pr-2.5 text-xs font-mono text-[#F4EFE6]"
            />
          </div>
          <button
            type="submit"
            className="btn-3d-navy min-h-[34px] px-3 rounded-md text-xs text-[#F4EFE6]/90 hover:text-[#E6B566] whitespace-nowrap"
          >
            Загрузить путь
          </button>
        </form>

        {/* Drive .glb file list */}
        {drivePickerOpen && driveFiles.length > 0 && (
          <div className="rounded-lg bg-[#081711] border border-[#C88A3B]/35 p-2 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#CFE2D7] px-1">
              <span>Найденные .glb файлы на Google Диске ({driveFiles.length})</span>
              <button
                type="button"
                onClick={() => setDrivePickerOpen(false)}
                className="text-[#CFE2D7]/75 hover:text-white"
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
                        ? 'bg-[#C88A3B]/20 border-[#E6B566]/70 text-[#E6B566]'
                        : 'bg-[#0E291E] border-[#5C4018] hover:border-[#C88A3B]/50 text-[#F4EFE6]/90'
                    }`}
                  >
                    <span className="truncate font-mono">{file.name}</span>
                    <span className="flex items-center gap-1.5 text-[10px] text-[#CFE2D7]/75 shrink-0">
                      {file.size ? formatBytes(Number(file.size)) : ''}
                      <CloudDownload className="w-3.5 h-3.5 text-[#C88A3B]" />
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

      {/* Live Engine Contour Strip (real evaluateSystemCascade + Level Gate telemetry) */}
      <div className={`rounded-lg border px-3 py-2.5 text-xs space-y-1.5 ${engineTelemetry.badgeToneClass}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold flex flex-wrap items-center gap-2">
            <span>Контур аватара: {engineTelemetry.contourLabel}</span>
            <span className="font-mono text-[11px] opacity-90">
              Ур. {engineTelemetry.level}
              {engineTelemetry.gateBlocked
                ? ` · Ворота закрыты (${engineTelemetry.missingGatesCount} усл., +${engineTelemetry.overflowXp} XP)`
                : ''}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
            <span>HP {engineTelemetry.effectiveHp}</span>
            <span>·</span>
            <span>Mana {engineTelemetry.effectiveMana}</span>
            <span>·</span>
            <span>Дух {engineTelemetry.effectiveSpirit}</span>
            <span>·</span>
            <span>Силовые ×{engineTelemetry.bodyTrainingMult.toFixed(2)}</span>
            <span>·</span>
            <span>
              Сеты{' '}
              {engineTelemetry.synergyRampFactor === 1
                ? '100%'
                : engineTelemetry.synergyRampFactor === 0.5
                  ? '50%'
                  : '0%'}
            </span>
          </div>
        </div>
        <div className="text-[11px] opacity-90 leading-snug">
          {engineTelemetry.contourSummary}
          {engineTelemetry.recoveryStepsDone !== null
            ? ` (Квест возврата: ${engineTelemetry.recoveryStepsDone}/3).`
            : ''}
          {engineTelemetry.bodyHighStrainRestricted
            ? ' Внимание: тяжёлые силовые (Авто-C ≥1.5×) сейчас режутся каскадом по HP.'
            : ''}
        </div>
      </div>

      {/* Main 2-Column Interactive Area: 3D Stage + Live Morph Controls */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left: 3D Canvas + Playback Controls + Structured Model Status Card */}
        <div className="xl:col-span-6 space-y-2.5">
          <div className={`relative rounded-xl ${engineTelemetry.stageBorderClass}`}>
            <Avatar3DCanvas
              modelUrl={activeModelUrl}
              modelBuffer={modelBuffer}
              modelLabel={activeModelLabel}
              isWaitingForSource={isHydratingSource}
              waitingMessage={`Проверка кэша IndexedDB для «${activeModelLabel}»...`}
              morphValues={activeMorphs}
              autoRotate={settings.autoRotate}
              rotationSpeed={settings.rotationSpeed}
              resetCameraSignal={resetCameraSignal}
              activeAnimation={currentActiveAnimation}
              onStatusChange={handleStatusChange}
              onOpenFlowStudio={onOpenFlowStudio}
            />

            {/* Top-left lightweight overlay badge */}
            <div className="pointer-events-none absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-mono border backdrop-blur-sm truncate max-w-[65%] ${
                  loadStatus.phase === 'loaded'
                    ? 'bg-emerald-950/85 border-emerald-400/55 text-emerald-200'
                    : loadStatus.phase === 'loading' || isHydratingSource
                      ? 'bg-amber-950/85 border-amber-400/50 text-amber-200'
                      : 'bg-[#0B2017]/85 border-[#C88A3B]/40 text-[#E6B566]'
                }`}
              >
                {loadStatus.phase === 'loaded'
                  ? `${activeModelLabel} · ${loadStatus.detectedMorphKeys.length}/9 морфов`
                  : loadStatus.phase === 'loading' || isHydratingSource
                    ? 'Загрузка GLB...'
                    : 'Ошибка загрузки .glb'}
              </span>

              <span className="rounded-md bg-[#0B2017]/85 border border-[#5C4018] px-2 py-0.5 text-[10px] font-mono text-[#F4EFE6]/90 tabular-nums shrink-0">
                {displayWeightKg.toFixed(1)} кг · жир {displayBodyFatPct.toFixed(1)}%
              </span>
            </div>
          </div>

          {/* Viewport rotation, camera & animation switcher toolbar */}
          <div className="rounded-lg bg-[#0B2017]/90 border border-[#5C4018] px-3 py-2 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateAvatar3DSettings({ autoRotate: !settings.autoRotate })
                  }
                  className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-semibold flex items-center gap-1 border transition-colors ${
                    settings.autoRotate
                      ? 'bg-[#C88A3B]/20 border-[#E6B566]/65 text-[#E6B566]'
                      : 'bg-[#0E291E] border-[#5C4018] text-[#CFE2D7]'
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
                  className="min-h-[30px] px-2 rounded-md bg-[#0E291E] border border-[#5C4018] text-[11px] text-[#CFE2D7] hover:text-[#E6B566] flex items-center gap-1"
                  title="Сбросить ракурс камеры"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Ракурс</span>
                </button>
              </div>

              <label className="flex items-center gap-2 text-[11px] text-[#CFE2D7]/75">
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
                  className="w-20 accent-[#C88A3B]"
                />
                <span className="font-mono text-[#F4EFE6]/90 w-7 text-right tabular-nums">
                  {settings.rotationSpeed.toFixed(1)}×
                </span>
              </label>
            </div>

            {loadStatus.phase === 'loaded' && orderedAnimations.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#5C4018]">
                <div className="flex items-center gap-1.5 text-[11px] text-[#CFE2D7]/75">
                  <Activity className="w-3.5 h-3.5 text-[#C88A3B] shrink-0" />
                  <span>Анимация:</span>
                  <span className="font-mono text-[#E6B566] font-semibold">
                    {currentActiveAnimation ?? '—'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {orderedAnimations.map((clipName) => {
                    const isActive =
                      currentActiveAnimation !== null &&
                      clipName.toLowerCase() === currentActiveAnimation.toLowerCase();
                    return (
                      <button
                        key={clipName}
                        type="button"
                        onClick={() => setSelectedAnimation(clipName)}
                        aria-pressed={isActive}
                        className={`min-h-[28px] px-2.5 rounded-md text-[11px] font-semibold border transition-colors ${
                          isActive
                            ? 'bg-[#C88A3B]/25 border-[#E6B566]/75 text-[#E6B566] shadow-[0_0_10px_rgba(212,175,55,0.18)]'
                            : 'bg-[#0E291E] border-[#5C4018] text-[#CFE2D7] hover:border-[#C88A3B]/50 hover:text-[#E6B566]'
                        }`}
                      >
                        {formatAnimationLabel(clipName)}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Structured Model Info, Source, Rig & Shape Keys Diagnostics */}
          <div className="rounded-lg bg-[#0B2017]/90 border border-[#5C4018] p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[#5C4018] pb-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#E6B566]">
                Статус 3D-модели
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                  loadStatus.phase === 'loaded'
                    ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-200'
                    : loadStatus.phase === 'loading' || isHydratingSource
                      ? 'bg-amber-950/60 border-amber-500/45 text-amber-200'
                      : 'bg-[#0B2017] border-[#5C4018] text-[#CFE2D7]'
                }`}
              >
                {loadStatus.phase === 'loaded'
                  ? `Активна · ${loadStatus.detectedMorphKeys.length}/${AVATAR_MORPH_KEYS.length} морфов`
                  : loadStatus.phase === 'loading' || isHydratingSource
                    ? 'Загрузка'
                    : 'Ошибка загрузки'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
              <div className="rounded-md bg-[#0E291E] border border-[#5C4018] px-2.5 py-1.5 min-w-0">
                <div className="text-[10px] text-[#CFE2D7]/75">Файл / путь</div>
                <div className="font-mono text-[#F4EFE6] truncate" title={activeModelLabel}>
                  {activeModelLabel}
                  {activeFileSize ? (
                    <span className="text-[#CFE2D7]/75"> · {formatBytes(activeFileSize)}</span>
                  ) : null}
                </div>
              </div>

              <div className="rounded-md bg-[#0E291E] border border-[#5C4018] px-2.5 py-1.5 min-w-0">
                <div className="text-[10px] text-[#CFE2D7]/75">Источник</div>
                <div className="text-[#F4EFE6] truncate" title={effectiveSourceLabel}>
                  {effectiveSourceLabel}
                </div>
              </div>

              {loadStatus.phase === 'loaded' && (
                <div className="sm:col-span-2 rounded-md bg-[#0E291E] border border-[#5C4018] px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-[#CFE2D7]">
                    Мешей: <strong className="font-mono text-[#F4EFE6]">{loadStatus.meshCount}</strong>
                    {loadStatus.rigName || loadStatus.boneCount > 0 ? (
                      <>
                        {' · '}Скелет:{' '}
                        <strong className="font-mono text-[#E6B566]">
                          {loadStatus.rigName || 'Rig'}
                        </strong>
                        {loadStatus.boneCount > 0 ? ` (${loadStatus.boneCount} костей)` : ''}
                      </>
                    ) : (
                      ' · без скелета'
                    )}
                    {loadStatus.hasAnimations
                      ? ` · анимация: ${currentActiveAnimation ?? 'активна'} (${orderedAnimations.length})`
                      : ''}
                  </span>
                  {loadStatus.unweightedSkinnedConverted > 0 && (
                    <span className="text-[10px] font-mono text-amber-300">
                      без весов скининга → безопасный статичный рендер
                    </span>
                  )}
                </div>
              )}
            </div>

            <p className="text-[11px] text-[#CFE2D7] leading-relaxed">{loadStatus.message}</p>

            {/* Quick recovery buttons when model loading failed */}
            {loadStatus.phase === 'error' && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {needsSavedDriveFetch && (
                  <button
                    type="button"
                    disabled={driveBusy}
                    onClick={() => void handleDownloadSavedDriveModel()}
                    className="btn-3d-gold min-h-[30px] px-2.5 rounded-md text-[11px] font-bold flex items-center gap-1.5"
                  >
                    <CloudDownload className="w-3.5 h-3.5" />
                    <span>Скачать «{settings.driveFileName || 'yoshik_avatar.glb'}» с Диска</span>
                  </button>
                )}
                {needsLocalReupload && (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="btn-3d-gold min-h-[30px] px-2.5 rounded-md text-[11px] font-bold flex items-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Выбрать .glb снова (кэш браузера пуст)</span>
                  </button>
                )}
                {!needsLocalReupload && (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="btn-3d-navy min-h-[30px] px-2.5 rounded-md text-[11px] text-[#E6B566] flex items-center gap-1.5"
                  >
                    <Upload className="w-3 h-3" />
                    <span>Загрузить .glb с устройства</span>
                  </button>
                )}
                {cachedBufferInfo && settings.sourceType === 'asset' && (
                  <button
                    type="button"
                    onClick={handleRestoreFromIdbCache}
                    className="min-h-[30px] px-2.5 rounded-md bg-emerald-950/50 border border-emerald-500/45 text-[11px] text-emerald-200 flex items-center gap-1"
                  >
                    <Database className="w-3 h-3" />
                    <span>Открыть из кэша ({cachedBufferInfo.name})</span>
                  </button>
                )}
              </div>
            )}

            {/* Shape Keys Map with live influence percentages */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[10px] text-[#CFE2D7]/75">
                <span>Целевые Shape Keys ({loadStatus.detectedMorphKeys.length}/9 найдено в .glb)</span>
                <span className="font-mono">текущее влияние</span>
              </div>
              <div className="flex flex-wrap gap-1">
                {AVATAR_MORPH_KEYS.map((key) => {
                  const isDetected = detectedSet.has(key);
                  const pct = Math.round(activeMorphs[key] * 100);
                  return (
                    <span
                      key={key}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono border tabular-nums ${
                        isDetected
                          ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-200'
                          : 'bg-[#0E291E] border-[#5C4018] text-[#CFE2D7]/75'
                      }`}
                      title={
                        isDetected
                          ? `Shape Key "${key}" найден в .glb (${pct}%)`
                          : `Shape Key "${key}" отсутствует в .glb (безопасный фолбэк, цель ${pct}%)`
                      }
                    >
                      {isDetected ? '✓ ' : ''}
                      {key}: {pct}%
                    </span>
                  );
                })}
              </div>
              {loadStatus.extraMorphKeys.length > 0 && (
                <div className="text-[10px] font-mono text-[#CFE2D7]/60">
                  Доп. морфы в файле: {loadStatus.extraMorphKeys.join(', ')}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right: Real-Time Tracker Linkage + Manual Preview Sliders */}
        <div className="xl:col-span-6 space-y-3">
          {/* Mode Banner + Quick Actions */}
          <div className="rounded-lg bg-[#0B2017]/90 border border-[#C88A3B]/30 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#E6B566]">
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
                  className="px-2 py-1 rounded bg-[#0E291E] border border-[#5C4018] hover:border-[#C88A3B]/60 text-[11px] text-[#F4EFE6]/90 flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3 text-[#C88A3B]" />
                  <span>Вернуть данные трекера</span>
                </button>
              )}
            </div>

            <p className="text-[11px] text-[#CFE2D7]/75 leading-relaxed">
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
                  <span className="text-[#F4EFE6]/90 font-medium">
                    Вес тела → <span className="font-mono text-[11px] text-[#E6B566]">weight_mass</span>
                  </span>
                  <span className="font-mono text-[#E6B566] tabular-nums">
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
                  className="w-full accent-[#C88A3B]"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#F4EFE6]/90 font-medium">
                    Процент жира → <span className="font-mono text-[11px] text-[#E6B566]">body_fat</span>
                  </span>
                  <span className="font-mono text-[#E6B566] tabular-nums">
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
                  <span className="text-[#F4EFE6]/90 font-medium">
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
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#5C4018]">
              <button
                type="button"
                onClick={handleCommitBodyMetrics}
                className="btn-3d-navy min-h-[32px] px-3 rounded-md text-[11px] font-semibold text-[#E6B566] flex items-center gap-1.5"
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
          <div className="rounded-lg bg-[#0B2017]/90 border border-[#5C4018] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#E6B566]">
                <Dumbbell className="w-3.5 h-3.5" />
                <span>Мышечные группы (Shape Keys)</span>
              </div>
              <span className="text-[10px] font-mono text-[#CFE2D7]/75">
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
                      <span className="text-[#F4EFE6]/90 font-medium truncate" title={meta.hint}>
                        {meta.label}{' '}
                        <span className="text-[10px] font-mono text-[#CFE2D7]/60">
                          {hits > 0 ? `(${hits})` : ''}
                        </span>
                      </span>
                      <span className="font-mono text-[11px] text-[#E6B566] tabular-nums shrink-0">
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
                      className="w-full accent-[#C88A3B]"
                      aria-label={`${meta.label} (${key})`}
                    />
                    <div className="flex items-center justify-between text-[10px] font-mono text-[#CFE2D7]/60">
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
