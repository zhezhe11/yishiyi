import type { CapacitorConfig } from '@capacitor/cli';

/**
 * 安卓端配置。
 *
 * 界面就是 Next 的静态导出（out/），和桌面端同一份产物。
 * 自定义协议用 https（Capacitor 的默认），源固定为 https://localhost ——
 * IndexedDB 按源隔离，源一变数据就像没了。
 */
const config: CapacitorConfig = {
  appId: 'com.yishiyi.growth',
  appName: '壹时一',
  webDir: 'out',
  server: {
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#FAF7F1',
  },
};

export default config;