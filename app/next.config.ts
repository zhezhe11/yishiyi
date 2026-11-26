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
  /**
   * 开发期从局域网访问（手机、另一台电脑）时，Next 会拦下 dev 资源的跨源请求，
   * 表现是整个页面黑屏。这里放行本机的局域网地址；
   * 地址变了就改这里，或用 DEV_ALLOWED_ORIGINS=192.168.1.20,192.168.1.21 覆盖。
   * 只对 `next dev` 生效，生产构建不受影响。
   */
  allowedDevOrigins: (process.env.DEV_ALLOWED_ORIGINS ?? '192.168.222.1')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  ...(packaging
    ? { output: "export" as const, images: { unoptimized: true } }
    : {
        cacheComponents: true,
        partialPrefetching: true,
        experimental: {
          instantInsights: {
            // 页面全是客户端组件、数据在浏览器里异步取，页面本来就要等数据
            // 才成形。默认级别会对每个 page 段做隐式校验，到处报
            // “segment was dropped from rendering”，没有可操作的信息。
            // 改成只校验显式声明了 `instant` 的段（当前一个都没有）。
            validationLevel: "manual-warning",
          },
        },
      }),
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
