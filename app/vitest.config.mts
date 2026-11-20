import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // .tsx 是组件渲染测试（tests/time-axis-render.test.tsx）
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    // 十来个文件各自起一个 PGlite（WASM）。并行太多时 Windows 上会偶发
    // worker 崩溃（exit code 0x80000003），限制并发换稳定。
    maxWorkers: 1,
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('.', import.meta.url)),
    },
  },
});
