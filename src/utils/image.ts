export const MAX_PHOTO_DIMENSION_PX = 1280;
export const PHOTO_JPEG_QUALITY = 0.72;
export const MAX_PHOTO_BYTES = 200_000;

export function calculateResizedDimensions(
  width: number,
  height: number,
  maxDimension: number = MAX_PHOTO_DIMENSION_PX,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) {
    return { width: 0, height: 0 };
  }
  const longest = Math.max(width, height);
  if (longest <= maxDimension) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return 0;
  const base64 = dataUrl.slice(commaIdx + 1);
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface CompressedPhotoResult {
  dataUrl: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
  originalBytes: number;
  compressedBytes: number;
}

/**
 * Compresses an image file iteratively until it fits strictly below 200 KB
 * so it can be safely stored inside Firestore's `shopPhotos` collection.
 */
export function compressImageFile(
  file: File,
  maxDimension: number = MAX_PHOTO_DIMENSION_PX,
  quality: number = PHOTO_JPEG_QUALITY,
  maxBytes: number = MAX_PHOTO_BYTES,
): Promise<CompressedPhotoResult> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read photo file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Could not decode image file.'));
      img.onload = () => {
        const dimensionSteps = [maxDimension, 1024, 800, 640, 480].filter(
          (d, i, arr) => d > 0 && d <= maxDimension && arr.indexOf(d) === i,
        );
        if (dimensionSteps.length === 0) dimensionSteps.push(480);

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas compression unavailable.'));
          return;
        }

        let bestDataUrl = '';
        let bestWidth = 0;
        let bestHeight = 0;
        let bestBytes = Number.POSITIVE_INFINITY;

        for (const dim of dimensionSteps) {
          const target = calculateResizedDimensions(img.naturalWidth, img.naturalHeight, dim);
          canvas.width = target.width;
          canvas.height = target.height;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, target.width, target.height);
          ctx.drawImage(img, 0, 0, target.width, target.height);

          for (let q = quality; q >= 0.3; q = Number((q - 0.1).toFixed(2))) {
            const candidateUrl = canvas.toDataURL('image/jpeg', q);
            const candidateBytes = estimateDataUrlBytes(candidateUrl);
            if (candidateBytes < bestBytes) {
              bestDataUrl = candidateUrl;
              bestWidth = target.width;
              bestHeight = target.height;
              bestBytes = candidateBytes;
            }
            if (candidateBytes > 0 && candidateBytes < maxBytes) {
              resolve({
                dataUrl: candidateUrl,
                mimeType: 'image/jpeg',
                width: target.width,
                height: target.height,
                originalBytes: file.size,
                compressedBytes: candidateBytes,
              });
              return;
            }
          }
        }

        if (bestDataUrl && bestBytes < maxBytes) {
          resolve({
            dataUrl: bestDataUrl,
            mimeType: 'image/jpeg',
            width: bestWidth,
            height: bestHeight,
            originalBytes: file.size,
            compressedBytes: bestBytes,
          });
          return;
        }

        reject(new Error('Could not compress photo below 200 KB. Please try a smaller or clearer photo.'));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
