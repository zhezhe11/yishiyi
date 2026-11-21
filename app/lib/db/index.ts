/**
 * 数据访问层入口。
 */

export type { DbClient, Row } from './client';
export { PgDbClient, type PgOptions } from './drivers/pg';
export { PgliteDbClient, type PgliteOptions } from './drivers/pglite';
export { migrate, appliedVersions, type MigrateResult } from './migrate';
export { MIGRATIONS, type Migration } from './migrations';

export * from './records';
export * from './metrics';
export * from './entities';
export * from './sync';
export * from './audit';
export * from './providers';
export * from './ai-sessions';
export * from './photos';
export * from './book-notes';
export * from './feeds';
export * from './todos';
export * from './record-entities';
export * from './learning-map';
export * from './correlations';
export * from './changes';
export * from './search-config';
export * from './editions';
