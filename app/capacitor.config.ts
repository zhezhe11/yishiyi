import type { CapacitorConfig } from '@capacitor/cli';

/**
 * 安卓端配置。
 *
 * 界面就是 Next 的静态导出（out/），和桌面端同一份产物。
 * 自定义协议用 https（Capacitor 的默认），源固定为 https://localhost ——
 * IndexedDB 按源隔离，源一变数据就像没了。
 */
/**
 * 在线客户端：设了 CAP_SERVER_URL 就直接加载远端页面（账号、数据都在服务端），
 * 没设则继续用打包进来的静态界面（离线本地模式）。
 * 例：CAP_SERVER_URL=http://192.168.1.20:3000 npm run android:sync
 */
const remote = process.env.CAP_SERVER_URL?.trim();

const config: CapacitorConfig = {
  appId: 'com.yishiyi.growth',
  appName: '壹时一',
  webDir: 'out',
  server: {
    androidScheme: 'https',
    ...(remote
      ? { url: remote, cleartext: remote.startsWith('http://') }
      : {}),
  },
  android: {
    backgroundColor: '#FAF7F1',
  },
};

export default config;