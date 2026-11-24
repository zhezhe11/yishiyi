/**
 * 变更日志的统一入口。
 *
 * 为什么需要它：`appendChange` 要求调用方自己传 deviceId 与 HLC，
 * 而这两个东西以前是各处硬编码成 'local' / {ms:0,c:0} 的 —— 等于没有。
 * 多设备同步的前提是每台设备有**稳定且不同**的 id，并且写入顺序可全序比较。
 *
 * 这里把「设备 id + HLC 的推进」收在一处：
 *   · 设备 id 首次使用时随机生成，存在 localStorage（每台设备一份）
 *   · HLC 用单调时钟，每次写入推进一次并持久化
 *
 * 记日志失败不阻断主写入 —— 同步是尽力而为，丢一条日志比丢一条记录好。
 */

import type { DbClient } from './client';
import { appendChange, type SyncTable } from './sync';
import { hlcNow, type HLC } from '@/lib/sync/hlc';
import { isRemote, remote } from '@/lib/data/remote';

const DEVICE_KEY = 'yishiyi.deviceId';
const HLC_KEY = 'yishiyi.hlc';

// 没有 localStorage 时（Node / 测试）退化成进程内内存
let memDevice: string | null = null;
let memHlc: HLC | null = null;

function hasStorage(): boolean {
  return typeof localStorage !== 'undefined';
}

/** 这台设备的 id —— 第一次调用时生成 */
export function deviceId(): string {
  if (hasStorage()) {
    const saved = localStorage.getItem(DEVICE_KEY);
    if (saved) return saved;
    const made = randomId();
    localStorage.setItem(DEVICE_KEY, made);
    return made;
  }
  if (!memDevice) memDevice = randomId();
  return memDevice;
}

function randomId(): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** 推进并持久化 HLC */
function advanceHlc(node: string): HLC {
  let prev: HLC | null = null;

  if (hasStorage()) {
    const raw = localStorage.getItem(HLC_KEY);
    if (raw) {
      try {
        prev = JSON.parse(raw) as HLC;
      } catch {
        prev = null;
      }
    }
  } else {
    prev = memHlc;
  }

  const next = hlcNow(prev ?? { ms: 0, c: 0, node }, undefined);
  next.node = node;

  if (hasStorage()) localStorage.setItem(HLC_KEY, JSON.stringify(next));
  else memHlc = next;

  return next;
}

export interface ChangeInput {
  userId: string;
  tbl: SyncTable;
  rowId: string;
  op: 'upsert' | 'delete';
  /** 只放本次变动的字段；delete 时给 {} */
  fields?: Record<string, unknown>;
}

/**
 * 记一条变更。失败静默 —— 不能让日志问题阻断用户自己的写入。
 */
export async function recordChange(
  db: DbClient,
  input: ChangeInput,
): Promise<void> {
  if (isRemote(db)) return remote('changes.recordChange', input);
  try {
    const node = deviceId();
    const hlc = advanceHlc(node);
    await appendChange(db, {
      userId: input.userId,
      tbl: input.tbl,
      rowId: input.rowId,
      op: input.op,
      fields: input.fields ?? {},
      hlc,
      deviceId: node,
    });
  } catch {
    // 同步是尽力而为：丢一条日志，好过丢一条记录
  }
}
