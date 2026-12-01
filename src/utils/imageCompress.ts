import type { PlayerState } from '../types/rpg';

export interface CompressedImage {
  dataUrl: string;
  base64: string;
  mimeType: string;
  approxBytes: number;
}

export interface CompressImageOptions {
  maxDataUrlChars?: number;
  maxInputBytes?: number;
}

export const MAX_SINGLE_PHOTO_CHARS = 180_000;
export const MAX_SAFE_STATE_CHARS = 3_600_000;
const DEFAULT_MAX_INPUT_BYTES = 25 * 1024 * 1024;

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const canUseObjectUrl =
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';

    const decodeFromSrc = (src: string, revokeAfter: boolean) => {
      const img = new Image();
      img.onerror = () => {
        if (revokeAfter) URL.revokeObjectURL(src);
        reject(new Error('Не удалось декодировать изображение. Попробуйте JPG/PNG или другое фото.'));
      };
      img.onload = () => {
        if (revokeAfter) URL.revokeObjectURL(src);
        resolve(img);
      };
      img.src = src;
    };

    if (canUseObjectUrl) {
      try {
        const objectUrl = URL.createObjectURL(file);
        decodeFromSrc(objectUrl, true);
        return;
      } catch {
        // Fall back to FileReader below
      }
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Не удалось прочитать файл изображения.'));
    reader.onload = () => decodeFromSrc(String(reader.result || ''), false);
    reader.readAsDataURL(file);
  });
}

function encodeCanvasJpeg(
  img: HTMLImageElement,
  width: number,
  height: number,
  quality: number
): string {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas не поддерживается браузером.');
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  // Release backing store promptly on low-RAM devices
  canvas.width = 0;
  canvas.height = 0;
  return dataUrl;
}

/**
 * Resizes and adaptively compresses photos (e.g. from iPhone camera/gallery) to compact JPEG
 * so Gemini Vision uploads stay fast and localStorage/RAM never overflow on low-spec devices.
 */
export async function compressImageFile(
  file: File,
  maxDimension = 800,
  quality = 0.72,
  options?: CompressImageOptions
): Promise<CompressedImage> {
  if (!file) {
    throw new Error('Файл изображения не выбран.');
  }
  const maxInputBytes = options?.maxInputBytes ?? DEFAULT_MAX_INPUT_BYTES;
  if (file.size > maxInputBytes) {
    throw new Error('Файл слишком большой (более 25 МБ). Выберите меньшее фото.');
  }
  if (file.type && !file.type.startsWith('image/')) {
    throw new Error('Выбранный файл не является изображением.');
  }

  const maxDataUrlChars = options?.maxDataUrlChars ?? MAX_SINGLE_PHOTO_CHARS;
  const img = await loadImageFromFile(file);

  let width = img.naturalWidth || img.width;
  let height = img.naturalHeight || img.height;
  if (!width || !height) {
    throw new Error('Изображение повреждено или имеет нулевой размер.');
  }

  if (width > maxDimension || height > maxDimension) {
    if (width > height) {
      height = Math.round((height * maxDimension) / width);
      width = maxDimension;
    } else {
      width = Math.round((width * maxDimension) / height);
      height = maxDimension;
    }
  }

  const qualitySteps = Array.from(
    new Set([quality, Math.min(quality, 0.62), 0.5, 0.4].filter((q) => q > 0 && q <= 1))
  );
  const scaleSteps = [1, 0.75, 0.55];

  let bestDataUrl = '';
  for (const scale of scaleSteps) {
    const w = Math.max(160, Math.round(width * scale));
    const h = Math.max(160, Math.round(height * scale));
    for (const q of qualitySteps) {
      bestDataUrl = encodeCanvasJpeg(img, w, h, q);
      if (bestDataUrl.length <= maxDataUrlChars) {
        break;
      }
    }
    if (bestDataUrl.length <= maxDataUrlChars) {
      break;
    }
  }

  const mimeType = 'image/jpeg';
  const base64 = bestDataUrl.split(',')[1] ?? '';
  const approxBytes = Math.round((base64.length * 3) / 4);
  return { dataUrl: bestDataUrl, base64, mimeType, approxBytes };
}

export function sanitizePhotoForStorage(photoDataUrl?: string): {
  photoDataUrl?: string;
  dropped: boolean;
} {
  if (!photoDataUrl) {
    return { photoDataUrl: undefined, dropped: false };
  }
  if (photoDataUrl.length > MAX_SINGLE_PHOTO_CHARS) {
    return { photoDataUrl: undefined, dropped: true };
  }
  return { photoDataUrl, dropped: false };
}

export interface SafeStorageSaveResult {
  ok: boolean;
  strippedPhotos: number;
  quotaFallbackUsed: boolean;
  error?: string;
}

function trySetLocalStorage(storageKey: string, json: string): boolean {
  try {
    localStorage.setItem(storageKey, json);
    return true;
  } catch {
    return false;
  }
}

/**
 * Persists PlayerState to localStorage without ever losing text records, food macros,
 * sleep, pillars, chronicle, or XP on QuotaExceededError.
 * If serialized size exceeds the safe budget or localStorage throws, progressively strips
 * only heavy base64 photoDataUrl fields (oldest first) in the persisted snapshot.
 */
export function savePlayerStateSafely(
  storageKey: string,
  state: PlayerState
): SafeStorageSaveResult {
  let json: string;
  try {
    json = JSON.stringify(state);
  } catch {
    return {
      ok: false,
      strippedPhotos: 0,
      quotaFallbackUsed: false,
      error: 'Не удалось сериализовать состояние для сохранения в localStorage.',
    };
  }

  if (json.length <= MAX_SAFE_STATE_CHARS && trySetLocalStorage(storageKey, json)) {
    return { ok: true, strippedPhotos: 0, quotaFallbackUsed: false };
  }

  // Build a non-destructive shallow clone where ONLY photoDataUrl blobs can be trimmed
  const trimmed: PlayerState = {
    ...state,
    foodLog: state.foodLog.map((f) => ({ ...f })),
    weightHistory: state.weightHistory.map((w) => ({ ...w })),
    inventory: state.inventory.map((it) => ({ ...it })),
  };

  let strippedPhotos = 0;

  const tryPersistTrimmed = (): boolean => {
    const candidateJson = JSON.stringify(trimmed);
    if (candidateJson.length > MAX_SAFE_STATE_CHARS) {
      return false;
    }
    return trySetLocalStorage(storageKey, candidateJson);
  };

  // 1. Strip oldest food photos first (foodLog is newest-first)
  for (let i = trimmed.foodLog.length - 1; i >= 0; i -= 1) {
    if (trimmed.foodLog[i].photoDataUrl) {
      trimmed.foodLog[i].photoDataUrl = undefined;
      strippedPhotos += 1;
      if (tryPersistTrimmed()) {
        return { ok: true, strippedPhotos, quotaFallbackUsed: true };
      }
    }
  }

  // 2. Strip oldest weight progress photos next (weightHistory is oldest-first)
  for (let i = 0; i < trimmed.weightHistory.length; i += 1) {
    if (trimmed.weightHistory[i].photoDataUrl) {
      trimmed.weightHistory[i].photoDataUrl = undefined;
      strippedPhotos += 1;
      if (tryPersistTrimmed()) {
        return { ok: true, strippedPhotos, quotaFallbackUsed: true };
      }
    }
  }

  // 3. Strip non-equipped inventory photos, then equipped inventory photos
  for (const equippedPass of [false, true]) {
    for (let i = 0; i < trimmed.inventory.length; i += 1) {
      const item = trimmed.inventory[i];
      if (Boolean(item.equipped) === equippedPass && item.photoDataUrl) {
        item.photoDataUrl = undefined;
        strippedPhotos += 1;
        if (tryPersistTrimmed()) {
          return { ok: true, strippedPhotos, quotaFallbackUsed: true };
        }
      }
    }
  }

  // Final attempt without safe-char cap (in case browser allows slightly more/less)
  if (trySetLocalStorage(storageKey, JSON.stringify(trimmed))) {
    return { ok: true, strippedPhotos, quotaFallbackUsed: strippedPhotos > 0 };
  }

  return {
    ok: false,
    strippedPhotos,
    quotaFallbackUsed: strippedPhotos > 0,
    error:
      'Ошибка записи в localStorage (закончилось место или хранилище заблокировано браузером). Прогресс сохранён в памяти текущей вкладки — скачайте JSON-бэкап прямо сейчас.',
  };
}
