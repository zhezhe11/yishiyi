'use client';

import { useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { useToast } from '@/components/ui/toast';
import { useStore } from '@/lib/local/store';
import { useAsyncData } from '@/lib/local/use-async';
import { listQueue, resolveQueueItem, type QueueRow } from '@/lib/db/capture-queue';

export default function InboxView() {
  const { status, db, userId } = useStore();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  const { data, reload } = useAsyncData(`inbox:${userId ?? ''}`, async () => {
    if (!db || !userId) return [];
    return listQueue(db, { userId, limit: 100 });
  });

  const items = data ?? [];

  async function resolve(item: QueueRow) {
    if (!db || !userId) return;
    setBusy(item.id);
    try {
      await resolveQueueItem(db, { userId, id: item.id });
      await reload();
      toast.show('已处理');
    } finally {
      setBusy(null);
    }
  }

  if (status !== 'ready') {
    return (
      <div className="card pad" style={{ color: 'var(--txt-3)', fontSize: 13 }}>
        正在打开数据库…
      </div>
    );
  }

  return (
    <>
      

      {items.length === 0 ? (
        <div className="card pad" style={{ color: 'var(--txt-3)', fontSize: 13 }}>
          队列是空的。当一段话解析不出结构时，它会出现在这里，而不是被丢掉。
        </div>
      ) : (
        <div className="cols-2">
          {items.map((item) => (
            <div className="card pad" key={item.id}>
              <div className="card-h">
                <h3>{reasonLabel(item.reason)}</h3>
                <span className="sub">{stamp(item.created_at)}</span>
                <div className="right">
                  <span className="badge b-amber">待处理</span>
                </div>
              </div>

              <div
                style={{
                  fontSize: 13,
                  lineHeight: 1.7,
                  background: 'var(--panel-3)',
                  borderRadius: 'var(--r-sm)',
                  padding: '10px 12px',
                  marginTop: 4,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {item.text}
              </div>

              {item.detail ? (
                <div style={{ fontSize: 11.5, color: 'var(--txt-3)', marginTop: 8 }}>
                  {item.detail}
                </div>
              ) : null}

              <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                <a
                  className="btn btn-sm btn-primary"
                  href={`/ai?text=${encodeURIComponent(item.text)}`}
                >
                  <Icon name="sparkle" strokeWidth={1.8} />
                  重新记一次
                </a>
                <button className="btn btn-sm" onClick={() => void resolve(item)} disabled={busy === item.id}>
                  {busy === item.id ? '处理中…' : '我已处理'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function reasonLabel(reason: string): string {
  return (
    {
      no_text_capability: '接入点不允许发文本',
      parse_failed: '没能解析出结构',
      unknown_domain: '不知道属于哪个领域',
      no_records: '没识别出可记录的条目',
      rejected_records: '字段不合规',
    }[reason] ?? reason
  );
}

/** 库里的 timestamptz 回来是 Date 而不是字符串 —— 两种都认 */
function stamp(v: string | Date): string {
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
