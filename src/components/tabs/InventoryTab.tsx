import React, { useRef, useState } from 'react';
import {
  Camera,
  Check,
  ImagePlus,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
} from 'lucide-react';
import type { InventoryItem, ItemRarity, PlayerState, StatKey } from '../../types/rpg';
import { STAT_META } from '../../utils/engine';
import { compressImageFile, sanitizePhotoForStorage } from '../../utils/imageCompress';
import { formatMediaPermissionError } from '../../utils/habitsAndBlindSpots';

interface InventoryTabProps {
  state: PlayerState;
  onToggleEquip: (itemId: string) => void;
  onUnlockItem: (itemId: string) => void;
  onSetItemPhoto: (itemId: string, photoDataUrl: string | undefined) => void;
  onAddScannedItem: (item: InventoryItem, coords: { x: number; y: number }) => void;
  onPlayScanSound: () => void;
  onPlayErrorSound: () => void;
  onConfirmMediaPermission?: (kind: 'camera' | 'mic') => void;
}

const RARITY_CONFIG: Record<
  ItemRarity,
  { label: string; border: string; text: string; bg: string }
> = {
  gray: {
    label: 'Серый · Старт',
    border: 'border-[#C88A3B]/55',
    text: 'text-[#CFE2D7]',
    bg: 'bg-[#143528]/60',
  },
  green: {
    label: 'Зелёный · Спорт',
    border: 'border-emerald-500/50',
    text: 'text-emerald-300',
    bg: 'bg-emerald-950/25',
  },
  blue: {
    label: 'Синий · Редкий',
    border: 'border-[#C88A3B]/70',
    text: 'text-[#E6B566]',
    bg: 'bg-[#143528]/80',
  },
  purple: {
    label: 'Фиолетовый · Эпик',
    border: 'border-[#B85A1E]/75',
    text: 'text-[#E6B566]',
    bg: 'bg-[#B85A1E]/18',
  },
  gold: {
    label: 'Золотой · Легенда',
    border: 'border-[#E6B566]/70',
    text: 'text-[#E6B566]',
    bg: 'bg-[#C88A3B]/10',
  },
};

export const InventoryTab: React.FC<InventoryTabProps> = ({
  state,
  onToggleEquip,
  onUnlockItem,
  onSetItemPhoto,
  onAddScannedItem,
  onPlayScanSound,
  onPlayErrorSound,
  onConfirmMediaPermission,
}) => {
  const [filter, setFilter] = useState<'all' | ItemRarity>('all');
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [pendingCameraConfirm, setPendingCameraConfirm] = useState(false);
  const [lastScanned, setLastScanned] = useState<InventoryItem | null>(null);
  const [uploadingItemId, setUploadingItemId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const perItemFileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingPhotoItemIdRef = useRef<string | null>(null);

  const visibleItems =
    filter === 'all'
      ? state.inventory
      : state.inventory.filter((item) => item.rarity === filter);

  const handlePhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsScanning(true);
    setScanError(null);
    onPlayScanSound();

    try {
      const compressed = await compressImageFile(file, 800, 0.72);
      const safePhoto = sanitizePhotoForStorage(compressed.dataUrl);

      const response = await fetch('/api/vision/item', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: compressed.base64,
          mimeType: compressed.mimeType,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error || 'Не удалось распознать предмет через Gemini Vision.');
      }

      const validRarities: ItemRarity[] = ['gray', 'green', 'blue', 'purple', 'gold'];
      const rarity: ItemRarity = validRarities.includes(data.rarity) ? data.rarity : 'green';

      const bonuses: Partial<Record<StatKey, number>> = {};
      if (Array.isArray(data.bonuses)) {
        for (const b of data.bonuses) {
          if (
            b &&
            typeof b.stat === 'string' &&
            b.stat in STAT_META &&
            typeof b.value === 'number'
          ) {
            bonuses[b.stat as StatKey] = Math.max(-3, Math.min(8, Math.round(b.value)));
          }
        }
      }

      const newItem: InventoryItem = {
        id: `inv_scan_${Date.now()}`,
        name: String(data.name || 'Распознанный предмет'),
        category: String(data.category || 'Экипировка'),
        rarity,
        colorName: String(data.colorName || 'Не определён'),
        colorHex: /^#[0-9a-fA-F]{6}$/.test(String(data.colorHex)) ? data.colorHex : '#C88A3B',
        description: String(data.description || 'Предмет просканирован через Gemini Vision API.'),
        owned: true,
        equipped: true,
        bonuses,
        photoDataUrl: safePhoto.photoDataUrl,
      };

      if (safePhoto.dropped) {
        setScanError(
          'Предмет добавлен, но фото превысило безопасный размер для синхронизации и не было прикреплено.'
        );
      }
      setLastScanned(newItem);
      onAddScannedItem(newItem, {
        x: window.innerWidth / 2,
        y: window.innerHeight * 0.35,
      });
    } catch (err) {
      onPlayErrorSound();
      setScanError(err instanceof Error ? err.message : 'Ошибка связи с Gemini Vision API.');
    } finally {
      setIsScanning(false);
    }
  };

  const handlePerItemPhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetId = pendingPhotoItemIdRef.current;
    e.target.value = '';
    if (!file || !targetId) {
      pendingPhotoItemIdRef.current = null;
      return;
    }

    setUploadingItemId(targetId);
    setScanError(null);
    try {
      const compressed = await compressImageFile(file, 720, 0.7);
      const safePhoto = sanitizePhotoForStorage(compressed.dataUrl);
      if (safePhoto.dropped || !safePhoto.photoDataUrl) {
        onPlayErrorSound();
        setScanError('Фото слишком тяжёлое даже после сжатия — выберите более лёгкое изображение.');
        return;
      }
      onSetItemPhoto(targetId, safePhoto.photoDataUrl);
    } catch (err) {
      onPlayErrorSound();
      setScanError(
        err instanceof Error
          ? err.message
          : 'Не удалось обработать фото вещи. Попробуйте другое изображение.'
      );
    } finally {
      setUploadingItemId(null);
      pendingPhotoItemIdRef.current = null;
    }
  };

  return (
    <div className="space-y-5">
      {/* Hidden shared input for attaching real photos (no capture lock so iPhone allows Gallery & Camera) */}
      <input
        ref={perItemFileInputRef}
        type="file"
        accept="image/*"
        onChange={handlePerItemPhotoChange}
        className="hidden"
      />

      {/* Header + Gemini Vision Scanner CTA */}
      <div className="deco-panel rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#E6B566]">
              Инвентарь и Экипировка
            </h2>
            <p className="text-xs text-[#CFE2D7]/75">
              Прикрепите реальное фото к любой своей вещи (куртке, кроссовкам, телефону) — при нажатии «Надеть» оно отобразится на аватаре в режиме «Вещь (фото)»
            </p>
          </div>

          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handlePhotoSelected}
              className="hidden"
            />
            <button
              type="button"
              disabled={isScanning}
              onClick={() => {
                if (state.mediaPermissions?.cameraConfirmed) {
                  try {
                    fileInputRef.current?.click();
                  } catch (err) {
                    onPlayErrorSound();
                    setScanError(formatMediaPermissionError('camera', err));
                  }
                } else {
                  setPendingCameraConfirm(true);
                }
              }}
              className="btn-3d-gold w-full sm:w-auto min-h-[44px] px-4 rounded-lg text-xs sm:text-sm flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-60"
            >
              {isScanning ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Анализ Gemini Vision...</span>
                </>
              ) : (
                <>
                  <Camera className="w-4 h-4" />
                  <span>+ Новая вещь по фото</span>
                </>
              )}
            </button>
          </div>
        </div>

        {pendingCameraConfirm && (
          <div className="rounded-lg bg-[#0E291E] border border-[#C88A3B]/55 p-3 space-y-2 text-xs">
            <div className="font-semibold text-[#E6B566]">
              Подтвердить использование камеры (однократно)
            </div>
            <p className="text-[#CFE2D7] leading-relaxed">
              Камера используется для сканирования предметов экипировки. Подтверждение сохранится в приложении и Google Drive, чтобы не спрашивать повторно.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setPendingCameraConfirm(false);
                  onConfirmMediaPermission?.('camera');
                  try {
                    fileInputRef.current?.click();
                  } catch (err) {
                    onPlayErrorSound();
                    setScanError(formatMediaPermissionError('camera', err));
                  }
                }}
                className="btn-3d-gold min-h-[34px] px-3 rounded-md text-xs font-bold"
              >
                Подтвердить и выбрать фото
              </button>
              <button
                type="button"
                onClick={() => setPendingCameraConfirm(false)}
                className="btn-3d-navy min-h-[34px] px-3 rounded-md text-xs text-[#CFE2D7]"
              >
                Отмена
              </button>
            </div>
          </div>
        )}

        {/* Scan Error Alert */}
        {scanError && (
          <div className="rounded-lg bg-rose-950/60 border border-rose-500/50 px-3.5 py-2.5 text-xs text-rose-200">
            <strong>Ошибка фото:</strong> {scanError}
          </div>
        )}

        {/* Newly Scanned Item Preview Banner */}
        {lastScanned && (
          <div className="rounded-lg bg-[#0B2017]/90 border border-[#E6B566]/55 p-3.5 flex flex-col sm:flex-row items-start sm:items-center gap-3">
            {lastScanned.photoDataUrl && (
              <img
                src={lastScanned.photoDataUrl}
                alt={lastScanned.name}
                referrerPolicy="no-referrer"
                className="w-16 h-16 rounded-lg object-cover border border-[#C88A3B]/50 shrink-0"
              />
            )}
            <div className="min-w-0 flex-1 space-y-1">
              <div className="text-[11px] text-[#E6B566] font-semibold flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                Добавлено через Gemini Vision и надето · Цвет: {lastScanned.colorName}
              </div>
              <div className="text-sm font-bold text-[#F4EFE6]">{lastScanned.name}</div>
              <p className="text-xs text-[#CFE2D7]/75">{lastScanned.description}</p>
            </div>
          </div>
        )}

        {/* Interactive Rarity Filter Bar */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold border transition-colors ${
              filter === 'all'
                ? 'bg-[#C88A3B] text-[#0B2017] border-[#E6B566]'
                : 'bg-[#0B2017]/75 text-[#CFE2D7] border-[#5C4018] hover:border-[#C88A3B]'
            }`}
          >
            Все ({state.inventory.length})
          </button>
          {(['gray', 'green', 'blue', 'purple', 'gold'] as ItemRarity[]).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setFilter(r)}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold border transition-colors ${
                filter === r
                  ? 'bg-[#C88A3B] text-[#0B2017] border-[#E6B566]'
                  : `bg-[#0B2017]/75 ${RARITY_CONFIG[r].text} border-[#5C4018] hover:border-[#C88A3B]`
              }`}
            >
              {RARITY_CONFIG[r].label.split(' · ')[0]}
            </button>
          ))}
        </div>
      </div>

      {/* Inventory Items Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {visibleItems.map((item) => {
          const rCfg = RARITY_CONFIG[item.rarity];
          const bonusEntries = Object.entries(item.bonuses) as [StatKey, number][];
          const isUploading = uploadingItemId === item.id;

          return (
            <div
              key={item.id}
              className={`rounded-xl border p-4 flex flex-col justify-between gap-3 transition-colors ${rCfg.border} ${rCfg.bg}`}
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[11px] text-[#CFE2D7]/75">
                      <span className={`font-semibold ${rCfg.text}`}>{rCfg.label}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.category}</span>
                    </div>
                    <h3 className="text-sm sm:text-base font-bold text-[#F4EFE6] mt-0.5 leading-snug">
                      {item.name}
                    </h3>
                  </div>

                  {item.photoDataUrl ? (
                    <img
                      src={item.photoDataUrl}
                      alt={item.name}
                      referrerPolicy="no-referrer"
                      className="w-14 h-14 rounded-lg object-cover border border-[#C88A3B]/55 shrink-0"
                    />
                  ) : (
                    <div
                      className="w-9 h-9 rounded-md border border-[#C88A3B]/55 shrink-0 flex items-center justify-center"
                      style={{ backgroundColor: item.colorHex }}
                      title={`Цвет: ${item.colorName}`}
                    >
                      {item.owned ? (
                        <ShieldCheck className="w-4 h-4 text-white/90 drop-shadow" />
                      ) : (
                        <Lock className="w-3.5 h-3.5 text-white/80 drop-shadow" />
                      )}
                    </div>
                  )}
                </div>

                <p className="text-xs text-[#CFE2D7] leading-relaxed">{item.description}</p>

                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono tabular-nums pt-1">
                  {bonusEntries.map(([st, val]) => (
                    <span
                      key={st}
                      className={val >= 0 ? 'text-emerald-300' : 'text-rose-300'}
                    >
                      {STAT_META[st].label} {val >= 0 ? `+${val}` : val}
                    </span>
                  ))}
                  <span className="text-[#CFE2D7]/60">·</span>
                  <span className="text-[#CFE2D7]/75 font-sans text-[11px]">
                    {item.photoDataUrl ? 'Реальное фото прикреплено' : 'Фото не прикреплено'}
                  </span>
                  {item.equipped && state.activeEquippedItemId === item.id && (
                    <>
                      <span className="text-[#CFE2D7]/60">·</span>
                      <span className="text-[#E6B566] font-sans text-[11px] font-semibold">
                        В центре
                      </span>
                    </>
                  )}
                </div>
              </div>

              <div className="pt-2.5 border-t border-[#5C4018] flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isUploading}
                    onClick={() => {
                      pendingPhotoItemIdRef.current = item.id;
                      perItemFileInputRef.current?.click();
                    }}
                    className="btn-3d-navy min-h-[38px] px-2.5 rounded-lg text-[11px] text-[#F4EFE6]/90 flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {isUploading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ImagePlus className="w-3.5 h-3.5 text-[#C88A3B]" />
                    )}
                    <span>{item.photoDataUrl ? 'Сменить фото' : 'Загрузить / Снять фото'}</span>
                  </button>

                  {item.photoDataUrl && (
                    <button
                      type="button"
                      onClick={() => onSetItemPhoto(item.id, undefined)}
                      className="min-h-[38px] px-2.5 rounded-lg bg-[#0B2017]/70 border border-[#5C4018] text-[11px] text-[#CFE2D7] hover:text-rose-300 hover:border-rose-500/50 flex items-center gap-1 whitespace-nowrap"
                      title="Удалить фото вещи"
                      aria-label={`Удалить фото ${item.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Удалить фото</span>
                    </button>
                  )}
                </div>

                {item.owned ? (
                  <button
                    type="button"
                    onClick={() => onToggleEquip(item.id)}
                    className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap ${
                      item.equipped ? 'btn-3d-navy text-[#F4EFE6]/90' : 'btn-3d-gold'
                    }`}
                  >
                    {item.equipped ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Снять</span>
                      </>
                    ) : (
                      <span>Надеть</span>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onUnlockItem(item.id)}
                    className="btn-3d-navy min-h-[40px] px-3.5 rounded-lg text-xs text-[#E6B566] flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    <span>Получено</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
