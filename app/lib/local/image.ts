/**
 * 上传前压图。
 *
 * 相机的原图动辄三五兆，直接塞进浏览器里的 Postgres 会让整个本地库
 * 变慢，也迟早撑爆 IndexedDB 配额。统一缩到长边 1600、JPEG 0.82，
 * 屏幕上看着没差别，体积掉一个数量级。
 *
 * 同时再存一张长边 320 的缩略图：城市封面和行程行要在相册外面显示
 * 照片，只读缩略图就不用为了几张小图把几十兆原图全搬进内存。
 */

const MAX_EDGE = 1600;
const THUMB_EDGE = 320;
const QUALITY = 0.82;
const THUMB_QUALITY = 0.7;

export interface CompressedImage {
  data: string;
  thumb: string;
  mime: string;
  width: number;
  height: number;
  bytes: number;
}

function render(bitmap: ImageBitmap, width: number, height: number, quality: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('这台设备的浏览器不支持画布，无法压缩图片');

  ctx.drawImage(bitmap, 0, 0, width, height);
  return canvas.toDataURL('image/jpeg', quality);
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

  try {
    const longEdge = Math.max(bitmap.width, bitmap.height);
    const scale = Math.min(1, MAX_EDGE / longEdge);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const thumbScale = Math.min(1, THUMB_EDGE / longEdge);
    const thumbW = Math.max(1, Math.round(bitmap.width * thumbScale));
    const thumbH = Math.max(1, Math.round(bitmap.height * thumbScale));

    const data = render(bitmap, width, height, QUALITY);
    const thumb = render(bitmap, thumbW, thumbH, THUMB_QUALITY);

    const comma = data.indexOf(',');
    const base64 = comma >= 0 ? data.slice(comma + 1) : '';

    return {
      data,
      thumb,
      mime: 'image/jpeg',
      width,
      height,
      // base64 每 4 个字符还原 3 字节
      bytes: Math.round((base64.length * 3) / 4),
    };
  } finally {
    bitmap.close();
  }
}

export function formatBytes(n: number | null | undefined): string {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}