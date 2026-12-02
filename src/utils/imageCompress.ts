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

export const MAX_SINGLE_PHOTO_CHARS = 650_000;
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
