# 部署包 —— 把「壹时一」放到你自己的服务器

> **注意：本目录的脚本部署的是旧版「离线静态包」。**
>
> 现在的默认形态是**服务端数据库 + 服务端计算**：数据存在服务器上的 Postgres，
> 浏览器、桌面端、安卓端都只是客户端。服务端版本的跑法见下面「服务端模式」。
> 静态包仍然可用，作为离线/单机形态。

## 服务端模式（本地先跑通）

```bash
cd app
npm install
npm run build
npm start          # http://localhost:3000
```

首次运行会在 `.data/pg` 建一个内嵌 Postgres（PGlite），并生成 `.data/secret.key`
（加密接入点 Key 用的主密钥）。两个环境变量决定上线形态：

| 变量 | 作用 | 不设时 |
| --- | --- | --- |
| `DATABASE_URL` | 连真实 Postgres | 用 `.data/pg` 的内嵌库（只适合单人本地） |
| `SECRET_KEY` | 32 字节 base64/hex，加密 API Key | 用 `.data/secret.key`，**备份时必须一起保留** |

打开页面 → 注册（邮箱 + 密码）→ 登录后在「设置 › AI 连接」填接入点。
登录后若浏览器里还有旧数据，右下角会出现一次「迁移到账号」的提示。

桌面端与安卓端可以当在线客户端使用：

```bash
# 桌面端指向服务端
YISHIYI_SERVER=http://localhost:3000 npx electron .

# 安卓端指向服务端（局域网地址或域名）
CAP_SERVER_URL=http://192.168.1.20:3000 npm run android:sync
```

不设这两个变量时，两端仍加载打包进来的静态界面（离线本地模式）。

上线前至少要补：HTTPS（Caddy/Nginx 反代）、邮箱验证、备份策略、隐私政策。
服务器上存的是健康、心理、财务这类敏感个人信息，你就是处理者。

---

## 离线静态包（旧）

这个包里是**静态站点**：构建好的 HTML/JS/CSS，加一份 Caddy 配置。
服务器上不需要跑 Node，也不需要数据库。

## 先说清楚一件事：数据不会跟着部署走

这个应用的记录存在**每个浏览器自己的 IndexedDB 里**（浏览器里的 PGlite）。
部署这个包 = 把应用搬上服务器，**数据仍然在各个设备上**。

所以：

- 换了个域名/端口 = 浏览器认为是另一个来源，**会看到一个空库**（数据不会跟过去）
- 把数据带过去：旧站点「设置 › 数据 › 导出」拿到 JSON，新站点再导入
- 这也意味着：服务器上没有任何你的数据，备份的是应用本身，不是内容

## 为什么必须 HTTPS

API Key 用 WebCrypto（`crypto.subtle`）加密，而它**只在安全上下文可用** ——
也就是 HTTPS 或 `localhost`。用明文 HTTP 部署到域名上，**存 API Key 那一步会直接失败**。

Caddy 会自动申请证书，所以下面默认用它。

---

## 方式 A：Docker（推荐）

服务器上要装 Docker 与 Docker Compose。

```bash
tar -xzf yishiyi-web.tar.gz -C /opt/yishiyi
cd /opt/yishiyi

# 有域名就写上，Caddy 会自动签证书
echo "SITE_ADDRESS=your.domain.com" > .env

docker compose up -d
```

完事。80/443 端口要能连到服务器，域名 A 记录指向服务器 IP。

看日志：`docker compose logs -f web`

## 方式 B：裸机 Caddy（不用 Docker）

```bash
sudo mkdir -p /srv/www
sudo tar -xzf yishiyi-web.tar.gz -C /srv/www

# 装 Caddy
sudo apt install -y debian-keyring debian-archive-keyring debian-archive-stretch
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
  | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
  | sudo tee /etc/apt/sources.list.d/caddy-stable-deb.list
sudo apt update && sudo apt install -y caddy

sudo cp /srv/www/Caddyfile /etc/caddy/Caddyfile
# 改里面的 SITE_ADDRESS 那一行
sudo systemctl reload caddy
```

## 方式 C：已有 nginx

包里的 `nginx.conf` 是现成的，证书路径按你自己的改。

```bash
sudo mkdir -p /srv/www
sudo tar -xzf yishiyi-web.tar.gz -C /srv/www
sudo cp /srv/www/nginx.conf /etc/nginx/conf.d/yishiyi.conf
sudo nginx -t && sudo systemctl reload nginx
```

---

## 换域名后要留意三处

**一、模型服务商可能拦你的新域名。** 应用是浏览器直连服务商的（`ai.hzfzlz.com` 之类），
CORS 按来源域名放行。域名换了、端口换了，都算新来源，服务商没放行就会报「浏览器跨域被拦截」。
这跟部署本身无关，是服务商那边的白名单 —— 需要找服务商加，或者用能自建中转的。

**二、RSS 抓取要走公共通道。** 浏览器直接抓 RSS 大概率跨域失败，应用已经备了
「公共转码 / 公共代理」两条退路，会自动切换。代价是 feed 地址会经过第三方服务 ——
只放公开订阅源。

**三、数据是空的。** 见开头。

## 升级

本地重新打包再传上去：

```bash
bash deploy/pack.sh          # 构建 → 收集 → 打出 deploy/yishiyi-web.tar.gz
```

服务器上覆盖 `dist/` 再 `docker compose up -d` 即可。**用户在浏览器里的数据不受影响** ——
静态站点每次发版只换文件，不动用户的数据。

## 常见问题

| 现象 | 原因 |
| --- | --- |
| 打开是空白页 | 静态路由没映射对：`/journey` 要能落到 `/journey.html`（Caddyfile 里 `try_files` 的顺序） |
| 存 API Key 报错 | 没走 HTTPS。`crypto.subtle` 只在安全上下文可用 |
| AI 报「浏览器跨域被拦截」 | 服务商没放行你这个域名，见上面第一处 |
| 换了域名数据没了 | 数据在浏览器 IndexedDB 里，按来源域名隔离 |
| 证书签不下来 | 80/443 没开放，或域名没解析到这台服务器 |

## 包里有什么

```
dist/            静态站点（24 个路由 + 静态资源）
Caddyfile        自动 HTTPS 的配置
docker-compose.yml
nginx.conf       不用 Caddy 时的备选
README.md        这份
```
