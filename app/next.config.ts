import type { NextConfig } from "next";

/**
 * 打包桌面端 / 安卓端时用静态导出（`BUILD_TARGET=app`），
 * 普通 Web 构建保持原来的行为。
 *
 * 静态导出下不能有服务端逻辑，也不需要 next/image 的即时优化，
 * 所以关掉 unoptimized。这两个缓存开关与 export 不兼容，导出时让位。
 */
const packaging = process.env.BUILD_TARGET === "app";

const nextConfig: NextConfig = {
  ...(packaging
    ? { output: "export" as const, images: { unoptimized: true } }
    : { cacheComponents: true, partialPrefetching: true }),
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
