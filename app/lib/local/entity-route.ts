/**
 * 点一个实体该去哪。
 *
 * 地点有专门的城市页（能直接打开那座城市），其他实体去关联页看它出现在哪些记录里。
 */
export function entityHref(entity: { id: string; name: string; type: string }): string {
  if (entity.type === 'place') {
    return `/journey?tab=cities&city=${encodeURIComponent(entity.name)}`;
  }
  return `/entities?id=${encodeURIComponent(entity.id)}`;
}
