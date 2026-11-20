import { describe, expect, it } from 'vitest';

import { entityHref } from '@/lib/local/entity-route';

describe('实体跳转', () => {
  it('地点去足迹的城市页，并带上城市名', () => {
    expect(entityHref({ id: 'e1', name: '泉州', type: 'place' })).toBe(
      '/journey?tab=cities&city=%E6%B3%89%E5%B7%9E',
    );
  });

  it('城市名里有特殊字符也要编码', () => {
    const href = entityHref({ id: 'e2', name: 'A&B C', type: 'place' });
    expect(href).toContain('city=A%26B%20C');
  });

  it('其他实体去关联页', () => {
    expect(entityHref({ id: 'e3', name: '原则', type: 'book' })).toBe('/entities?id=e3');
    expect(entityHref({ id: 'e4', name: 'Rust', type: 'skill' })).toBe('/entities?id=e4');
  });
});
