'use client';

import { useState, type CSSProperties } from 'react';

/**
 * 渐进加载的图片。
 *
 * 照片是 data URL，体积不小；解码前先铺一块底色，加载完再淡入 ——
 * 免得相册翻页时先闪一下空白，再「啪」地跳出整张图。
 */
export function ProgressiveImage({
  src,
  alt,
  style,
  className,
}: {
  src: string;
  alt: string;
  style?: CSSProperties;
  className?: string;
}) {
  const [loaded, setLoaded] = useState(false);

  return (
    <span className={`pimg${loaded ? ' loaded' : ''}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- data URL 走不了 next/image */}
      <img
        src={src}
        alt={alt}
        className={className}
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', ...style }}
      />
    </span>
  );
}
