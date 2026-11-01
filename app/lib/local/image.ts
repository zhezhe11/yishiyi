/**
 * 上传前压图。
 *
 * 相机的原图动辄三五兆，直接塞进浏览器里的 Postgres 会让整个本地库
 * 变慢，也迟早撑爆 IndexedDB 配额。统一缩到长边 1600、JPEG 0.82，
 * 屏幕上看着没差别，体积掉一个数量级。
 */

const MAX_EDGE = 1600;
const QUALITY = 0.82;

export interface CompressedImage {
  data: string;
  mime: string;
  width: number;
  height: number;
  bytes: number;
}

export async function compressImage(file: File): Promise<CompressedImage> {
  if (!file.type.startsWith('image/')) {
    throw new Error(`${file.name} 不是图片`);
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(`${file.name} 打不开 —— 可能是浏览器不认识的格式（比如 HEIC）`);
  }

  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('这台设备的浏览器不支持画布，无法压缩图片');
  }

  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const data = canvas.toDataURL('image/jpeg', QUALITY);
  const comma = data.indexOf(',');
  const base64 = comma >= 0 ? data.slice(comma + 1) : '';

  return {
    data,
    mime: 'image/jpeg',
    width,
    height,
    // base64 每 4 个字符还原 3 字节
    bytes: Math.round((base64.length * 3) / 4),
  };
}

export function formatBytes(n: number | null): string {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}