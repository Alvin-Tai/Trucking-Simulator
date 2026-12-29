#!/bin/bash
# macOS 双击启动脚本：启动本地 HTTP 服务并自动打开浏览器（避免 file:// 限制）
# 可选参数：
#   --refresh-roads   强制从 OpenStreetMap Overpass API 重新抓取加州高速几何并对齐休息站
#   --offline         跳过联网检查，完全离线启动
set -e
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

PORT=8000
URL="http://localhost:${PORT}/frontend/"
FORCE_ROADS=0
SKIP_ROADS=0

for arg in "$@"; do
  case "$arg" in
    --refresh-roads)
      FORCE_ROADS=1
      ;;
    --offline)
      SKIP_ROADS=1
      ;;
    *)
      echo "Unknown option: $arg"
      echo "Usage: bash start.command [--refresh-roads] [--offline]"
      exit 1
      ;;
  esac
done

# V5.0.1: 首次启动自动获取真实 OSM 高速公路曲线并对齐休息站；已完成时 0 秒跳过；离线/超时绝不阻塞启动
if [ "$SKIP_ROADS" -eq 0 ] && command -v python3 >/dev/null 2>&1 && [ -f "scripts/fetch_us_boundaries.py" ]; then
  if [ "$FORCE_ROADS" -eq 1 ]; then
    python3 scripts/fetch_us_boundaries.py --force || echo "[boundaries] Refresh skipped (keeping local boundaries)."
  else
    python3 scripts/fetch_us_boundaries.py || echo "[boundaries] Offline fallback (keeping local boundaries)."
  fi
fi

if [ "$SKIP_ROADS" -eq 0 ] && command -v python3 >/dev/null 2>&1 && [ -f "scripts/fetch_osm_ca_highways.py" ]; then
  if [ "$FORCE_ROADS" -eq 1 ]; then
    python3 scripts/fetch_osm_ca_highways.py --force || echo "[roads] Refresh skipped (keeping local road data)."
  else
    python3 scripts/fetch_osm_ca_highways.py || echo "[roads] Offline fallback (keeping local road data)."
  fi
fi

echo "=========================================="
echo " Trucking Simulator V5"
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
