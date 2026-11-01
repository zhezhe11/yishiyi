/**
 * 桌面端主进程。
 *
 * 用自定义协议 `app://bundle/` 加载静态导出的界面，而不是起一个本地端口：
 * IndexedDB 按「源」隔离，本地端口随机一变就是一个新库，用户的数据会像丢了
 * 一样。自定义协议注册成 standard + secure，源固定，关掉重开还是同一份数据。
 *
 * 界面本身是 Next 的静态导出（out/），没有服务端逻辑 —— 所有分析、存储都在
 * 渲染进程里跑，和浏览器版是同一套代码。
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

function createWindow() {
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

  void win.loadURL(`${SCHEME}://${HOST}/`);

  // 打包产物没法靠肉眼验证时用：SMOKE=1 启动，加载完打印一行就退出
  if (process.env.SMOKE === '1') {
    win.webContents.once('did-finish-load', () => {
      win.webContents
        .executeJavaScript(
          `JSON.stringify({
             title: document.title,
             hasShell: !!document.querySelector('.sidebar'),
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
    });
  }
}

app.whenReady().then(() => {
  protocol.handle(SCHEME, serve);

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});