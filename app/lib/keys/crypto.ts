/**
 * 本地密钥加密（§20、§25）。
 *
 * 用 Web Crypto 的 AES-GCM 加密 API Key 后再落库。
 *
 * 诚实说明它防什么、不防什么：
 *   ✓ 防止直接翻 IndexedDB / 导出数据库文件时看到明文 Key
 *   ✓ 防止备份、截图、同步到云端时泄露
 *   ✗ 防不住 XSS —— 攻击者能在页面里读 localStorage
 *   ✗ 防不住拿到这台设备的人
 *
 * 密钥本身存在 localStorage（按设备），所以换设备要重新填 Key。
 * 这是刻意的取舍：不要求每次打开都输入口令。
 */

const KEY_STORAGE = 'yishiyi.deviceKey';
const ALGO = 'AES-GCM';
const IV_BYTES = 12;

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

let cached: CryptoKey | null = null;

async function deviceKey(): Promise<CryptoKey> {
  if (cached) return cached;

  const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY_STORAGE) : null;
  let raw: Uint8Array;
  if (stored) {
    raw = fromB64(stored);
  } else {
    raw = crypto.getRandomValues(new Uint8Array(32));
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(KEY_STORAGE, toB64(raw));
    }
  }

  // Web Crypto 要求确切的 ArrayBuffer，而 TS 的 Uint8Array 泛型可能是 SharedArrayBuffer
  const keyBytes = new ArrayBuffer(raw.byteLength);
  new Uint8Array(keyBytes).set(raw);

  cached = await crypto.subtle.importKey('raw', keyBytes, { name: ALGO }, false, [
    'encrypt',
    'decrypt',
  ]);
  return cached;
}

/** 加密 → base64(iv + ciphertext) */
export async function encryptSecret(plain: string): Promise<string> {
  if (!plain) return '';
  const key = await deviceKey();
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: ALGO, iv },
      key,
      new TextEncoder().encode(plain),
    ),
  );
  const packed = new Uint8Array(iv.length + ct.length);
  packed.set(iv);
  packed.set(ct, iv.length);
  return toB64(packed);
}

/** 解密；解不开返回 null（换了设备或数据被改过） */
export async function decryptSecret(payload: string): Promise<string | null> {
  if (!payload) return null;
  try {
    const key = await deviceKey();
    const packed = fromB64(payload);
    const iv = packed.slice(0, IV_BYTES);
    const ct = packed.slice(IV_BYTES);
    const plain = await crypto.subtle.decrypt({ name: ALGO, iv }, key, ct);
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

/** 掩码显示：sk-ant-…4f2a */
export function maskKey(key: string | null): string {
  if (!key) return '（未设置）';
  if (key.length <= 8) return '••••';
  return `${key.slice(0, 6)}…${key.slice(-4)}`;
}