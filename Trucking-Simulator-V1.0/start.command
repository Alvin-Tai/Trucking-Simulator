#!/bin/bash
# macOS 双击启动脚本：启动本地 HTTP 服务并自动打开浏览器（避免 file:// 限制）
set -e
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

PORT=8000
URL="http://localhost:${PORT}/frontend/"

echo "=========================================="
echo " Trucking Simulator V1.0"
echo " Starting local HTTP server at $URL"
echo " Press Ctrl+C in this window to stop."
echo "=========================================="

(sleep 1 && open "$URL") &

if command -v python3 >/dev/null 2>&1; then
  exec python3 -m http.server "$PORT" --bind 127.0.0.1
elif command -v node >/dev/null 2>&1; then
  exec node scripts/serve.js
else
  echo "Error: Neither python3 nor node was found."
  exit 1
fi
