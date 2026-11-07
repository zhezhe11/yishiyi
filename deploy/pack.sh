#!/usr/bin/env bash
#
# 构建静态产物并打成部署包。
#
#   bash deploy/pack.sh
#
# 产物：deploy/yishiyi-web.tar.gz —— 传到服务器上解压就能跑。

set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$(pwd)"

echo "① 构建静态站点…"
npm --prefix app run build:app

echo "② 收集部署文件…"
rm -rf deploy/dist
mkdir -p deploy/dist
cp -r app/out/. deploy/dist/
cp deploy/Caddyfile deploy/docker-compose.yml deploy/nginx.conf deploy/README.md deploy/dist/

echo "③ 打包…"
cd deploy
rm -f yishiyi-web.tar.gz
tar -czf yishiyi-web.tar.gz -C dist .
cd "$ROOT"

SIZE="$(du -h deploy/yishiyi-web.tar.gz | cut -f1)"
echo
echo "完成：deploy/yishiyi-web.tar.gz（${SIZE}）"
echo
echo "服务器上："
echo "  tar -xzf yishiyi-web.tar.gz -C /opt/yishiyi"
echo "  cd /opt/yishiyi && docker compose up -d"
