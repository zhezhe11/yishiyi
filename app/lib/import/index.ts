/**
 * 导入层入口。
 */

export * from './types';
export * from './csv';
export * from './coerce';
export * from './generic-csv';
export * from './github';
export * from './yishiyi-json';
export * from './commit';

import { genericCsvImporter } from './generic-csv';
import { githubImporter } from './github';
import { yishiyiJsonImporter } from './yishiyi-json';
import type { Importer } from './types';

/** 已实现的导入器清单 —— 按可信度/易用度排序 */
export const IMPORTERS: readonly Importer[] = [
  yishiyiJsonImporter,
  genericCsvImporter,
  githubImporter,
];