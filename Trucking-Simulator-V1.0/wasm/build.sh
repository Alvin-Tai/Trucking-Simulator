#!/bin/bash
# Emscripten (C11 -> WebAssembly) build script for Trucking Simulator V1.0
# Requires emsdk installed and activated (`source /path/to/emsdk/emsdk_env.sh`).
set -e

if ! command -v emcc >/dev/null 2>&1; then
  echo "Error: emcc (Emscripten) is not installed or not in PATH."
  echo "On macOS Intel, install and activate a pinned emsdk version before running this script."
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

emcc -std=c11 -O2 \
  -I"$ROOT/core/include" \
  "$ROOT/core/src/cost.c" \
  "$ROOT/core/src/allocation.c" \
  "$ROOT/core/src/dispatch.c" \
  -s MODULARIZE=1 \
  -s EXPORT_ES6=1 \
  -s EXPORTED_FUNCTIONS='["_ts_calculate_trip_cost","_ts_can_load_order","_ts_allocate_orders","_ts_run_dispatch","_malloc","_free"]' \
  -s EXPORTED_RUNTIME_METHODS='["HEAPF64","HEAP32","cwrap"]' \
  -o "$ROOT/wasm/trucking_core.js"

echo "Built wasm/trucking_core.js and wasm/trucking_core.wasm"
