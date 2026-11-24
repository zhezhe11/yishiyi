/**
 * 桌面端主进程。
 *
 * 用自定义协议 `app://bundle/` 加载静态导出的界面，而不是起一个本地端口：
 * IndexedDB 按「源」隔离，本地端口随机一变就是一个新库，用户的数据会像丢了
 * 一样。自定义协议注册成 standard + secure，源固定，关掉重开还是同一份数据。
 *
 * 两种运行方式：
 *   · 配了服务端（环境变量 YISHIYI_SERVER，或用户数据目录里的 server.json）
 *     → 直接加载远端页面，账号、数据、AI 调用都在服务端
 *   · 没配 → 退回 app://bundle 加载静态导出（离线本地模式）
 */

const { app, BrowserWindow, protocol, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');

const SCHEME = 'app';
const HOST = 'bundle';
const ROOT = path.join(__dirname, '..', 'out');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

/** 把 URL 路径映射到 out/ 里的文件；找不到就返回 null */
async function resolveFile(pathname) {
  const rel = pathname.replace(/^\/+/, '');
  const candidates =
    rel === ''
      ? ['index.html']
      : [rel, `${rel}.html`, path.posix.join(rel, 'index.html')];

  for (const candidate of candidates) {
    const full = path.join(ROOT, candidate);
    // 防止 ../../ 越界
    if (!full.startsWith(ROOT)) continue;
    try {
      const stat = await fs.stat(full);
      if (stat.isFile()) return full;
    } catch {
      /* 继续试下一个 */
    }
  }
  return null;
}

async function serve(request) {
  const url = new URL(request.url);
  const pathname = decodeURIComponent(url.pathname);

  let file = await resolveFile(pathname);
  let status = 200;

  if (!file) {
    file = path.join(ROOT, '404.html');
    status = 404;
  }

  try {
    const data = await fs.readFile(file);
    const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    return new Response(data, { status, headers: { 'content-type': type } });
  } catch {
    return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
  }
}

/** 服务端地址：环境变量优先，其次 userData/server.json 里的 { "url": "https://…" } */
async function remoteUrl() {
  const fromEnv = process.env.YISHIYI_SERVER?.trim();
  if (fromEnv && /^https?:\/\//i.test(fromEnv)) return fromEnv;
  try {
    const raw = await fs.readFile(path.join(app.getPath('userData'), 'server.json'), 'utf8');
    const parsed = JSON.parse(raw);
    if (typeof parsed?.url === 'string' && /^https?:\/\//i.test(parsed.url)) return parsed.url;
  } catch {
    /* 没配置文件就是本地模式 */
  }
  return null;
}

async function createWindow() {
  const win = new BrowserWindow({
    width: 1320,
    height: 900,
    minWidth: 1040,
    minHeight: 700,
    backgroundColor: '#FAF7F1',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // 站外链接交给系统浏览器，别在应用窗口里开
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  const remote = await remoteUrl();
  void win.loadURL(remote ?? `${SCHEME}://${HOST}/`);

  // 打包产物没法靠肉眼验证时用：SMOKE=1 启动，加载完打印一行就退出
  if (process.env.SMOKE === '1') {
    win.webContents.once('did-finish-load', () => {
      // 等 React 跑完首帧：远端模式要先问一次 /api/auth/me
      setTimeout(() => {
        win.webContents
          .executeJavaScript(
            `JSON.stringify({
               title: document.title,
               hasShell: !!document.querySelector('.sidebar'),
               hasLogin: !!document.querySelector('.auth-screen'),
               brand: document.querySelector('.brand-mark img')?.naturalWidth ?? 0,
               navCount: document.querySelectorAll('.nav-item').length,
               text: document.body.innerText.slice(0, 60).replace(/\\s+/g, ' '),
             })`,
          )
          .then((report) => {
            console.log('SMOKE', report);
            app.quit();
          })
          .catch((err) => {
            console.error('SMOKE_FAILED', err);
            app.exit(1);
          });
      }, 2000);
    });
  }
}

app.whenReady().then(async () => {
  protocol.handle(SCHEME, serve);

  await createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});