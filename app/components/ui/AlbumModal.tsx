'use client';

import { useEffect, useRef, useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import { Modal } from '@/components/ui/Modal';
import { useStore } from '@/lib/local/store';
import { compressImage, formatBytes } from '@/lib/local/image';
import {
  addPhoto,
  deletePhoto,
  listPhotos,
  type TripPhoto,
} from '@/lib/db/photos';

/**
 * 一次旅程的相册。
 *
 * 照片只存在本地库里（压缩后的 data URL），上传不进任何服务器 ——
 * 这也是为什么这里没有进度条、不需要登录、断网也能加照片。
 */
export function AlbumModal({
  open,
  onClose,
  recordId,
  title,
}: {
  open: boolean;
  onClose: () => void;
  recordId: string | null;
  title: string;
}) {
  const { db, userId } = useStore();
  const [photos, setPhotos] = useState<TripPhoto[]>([]);
  const [idx, setIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open || !db || !userId || !recordId) return;
    let alive = true;

    void (async () => {
      try {
        const rows = await listPhotos(db, { userId, recordId });
        if (!alive) return;
        setPhotos(rows);
        setIdx(0);
        setError(null);
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : '照片读取失败');
      }
    })();

    return () => {
      alive = false;
    };
  }, [open, db, userId, recordId]);

  async function upload(files: File[]) {
    if (!db || !userId || !recordId || files.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      for (const file of files) {
        const img = await compressImage(file);
        await addPhoto(db, {
          userId,
          recordId,
          name: file.name,
          mime: img.mime,
          data: img.data,
          thumb: img.thumb,
          width: img.width,
          height: img.height,
          bytes: img.bytes,
        });
      }
      const rows = await listPhotos(db, { userId, recordId });
      setPhotos(rows);
      setIdx(Math.max(0, rows.length - files.length));
    } catch (err) {
      setError(err instanceof Error ? err.message : '照片上传失败');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!db || !userId) return;
    const current = photos[idx];
    if (!current) return;
    await deletePhoto(db, { userId, id: current.id });
    const rows = photos.filter((p) => p.id !== current.id);
    setPhotos(rows);
    setIdx(Math.min(idx, Math.max(0, rows.length - 1)));
  }

  const current = photos[idx] ?? null;

  return (
    <Modal
      open={open}
      title={title}
      sub={`ALBUM / ${photos.length} PHOTOS`}
      width={600}
      onClose={onClose}
      footer={
        <>
          <span className="hint">只存在本机，不会上传</span>
          <div className="right">
            {current ? (
              <button className="btn btn-sm" onClick={() => void remove()}>
                <Icon name="trash" strokeWidth={1.8} />
                删除这张
              </button>
            ) : null}
            <button className="btn btn-sm btn-primary" onClick={() => inputRef.current?.click()}>
              <Icon name="plus" strokeWidth={2} />
              加照片
            </button>
          </div>
        </>
      }
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          void upload(files);
        }}
      />

      {photos.length === 0 ? (
        <div
          className="dropzone"
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void upload(Array.from(e.dataTransfer.files ?? []));
          }}
          style={{ cursor: 'pointer', borderColor: dragging ? 'rgba(31,111,92,.55)' : undefined }}
        >
          <div className="ic">
            <Icon name="clip" strokeWidth={1.8} />
          </div>
          <div>
            <div className="t">{busy ? '正在压缩并保存…' : '拖拽照片到这里，或点击选择'}</div>
            <div className="s">JPG / PNG · 可多选 · 上传前缩到长边 1600</div>
          </div>
        </div>
      ) : (
        <>
          <div className="album-view">
            {current ? (
              // eslint-disable-next-line @next/next/no-img-element -- data URL 走不了 next/image
              <img
                src={current.data}
                alt={current.name || '旅程照片'}
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
            ) : null}

            {photos.length > 1 ? (
              <>
                <button
                  className="album-nav prev"
                  aria-label="上一张"
                  onClick={() => setIdx((i) => (i - 1 + photos.length) % photos.length)}
                >
                  <Icon name="chevronRight" strokeWidth={2} style={{ transform: 'rotate(180deg)' }} />
                </button>
                <button
                  className="album-nav next"
                  aria-label="下一张"
                  onClick={() => setIdx((i) => (i + 1) % photos.length)}
                >
                  <Icon name="chevronRight" strokeWidth={2} />
                </button>
              </>
            ) : null}

            <div className="album-idx">
              {idx + 1} / {photos.length}
            </div>
          </div>

          <div className="album-thumbs">
            {photos.map((p, i) => (
              <div
                className={`thumb${i === idx ? ' on' : ''}`}
                key={p.id}
                onClick={() => setIdx(i)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- data URL 走不了 next/image */}
                <img
                  src={p.data}
                  alt={p.name || '缩略图'}
                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                />
              </div>
            ))}
            <button
              className="thumb add"
              aria-label="添加照片"
              onClick={() => inputRef.current?.click()}
            >
              <Icon name="plus" strokeWidth={2} />
            </button>
          </div>

          {current ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                marginTop: 10,
                fontFamily: 'var(--mono)',
                fontSize: 9.5,
                color: 'var(--txt-3)',
                letterSpacing: '.03em',
              }}
            >
              <span
                style={{
                  flex: 1,
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {current.name || '未命名'}
              </span>
              <span>
                {current.width && current.height ? `${current.width}×${current.height} · ` : ''}
                {formatBytes(current.bytes)}
              </span>
            </div>
          ) : null}
        </>
      )}

      {busy && photos.length > 0 ? (
        <p style={{ marginTop: 10, fontSize: 11.5, color: 'var(--txt-3)' }}>正在压缩并保存…</p>
      ) : null}

      {error ? (
        <p style={{ marginTop: 10, fontSize: 11.5, color: 'var(--red)' }}>{error}</p>
      ) : null}
    </Modal>
  );
}