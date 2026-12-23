# Architecture — Trucking Simulator

**Version:** 1.2.0  
**Status:** Active  

## 1. Layered Architecture

```text
Presentation Layer (HTML + CSS + ES Modules)
  ├─ settingsView.js
  ├─ dealerView.js          (collapsible <details> spec tables)
  ├─ fleetView.js           (inline Unit # editing, manual terminal moves, archive)
  └─ operationsView.js      (orders, async dispatch, explicit Bobtail/Empty/Loaded rows, map)
         │
Application & Worker Layer
  ├─ dispatch-worker.js     (Web Worker for non-blocking optimization + Stop support)
  └─ wasmAdapter.js         (transparently selects .wasm when compiled, else js-mirror)
         │
Business & Dispatch Core (FULL PARITY — V1.2.0)
  ├─ core/ (Pure C11)       trucking_core.h, cost.c, allocation.c, dispatch.c
  └─ frontend/js/services/  engineService.js (JS mirror), routingService.js
         │
Data & Persistence Layer
  ├─ frontend/js/repositories/storeRepo.js   (localStorage + non-destructive backfill + JSON backup)
  └─ database/migrations/                    (SQLite 001_initial_schema, 002_seed_ca_terminals)
         │
Static Verified Data
  ├─ data/terminals_ca.json
  ├─ data/mileage_ca_matrix.json
  ├─ data/dealer_catalog.json
  └─ data/default_settings.json
```

## 2. Why Two Engines Exist (`core/` C11 + `engineService.js`)
- Browsers cannot execute `.c` files directly; Emscripten (`emcc`) compiles `core/` into WebAssembly (`.wasm`).
- `js-mirror` ensures the app runs out-of-the-box without requiring `emcc` installation.
- As of **V1.2.0**, `core/` C11 and `engineService.js` are in **full feature and calculation parity** (both pass identical GCWR, PDP, Multi-Stop, Bobtail/Empty, and joint selection assertions).

## 3. Data Separation & Safety
- Code lives separately from user data; updates ship as minimal `*-patch.zip` archives that never overwrite `user-data/` or reset `localStorage`.
- `storeRepo.js` performs non-destructive backfills inside `migrateIfNeeded()` (e.g., adding `curb_weight_lbs`, `gcwr_lbs`, and `empty_weight_lbs` from `purchase_snapshot` / catalog).

## 4. Test Architecture
- **C11 Unit/Integration:** `core/tests/test_core.c` compiled with `gcc -std=c11 -Wall -Wextra -Werror -O2` (**8 / 8 PASS**).
- **JS Integration:** `tests/test_js_suite.mjs` run with Node.js (**15 / 15 PASS**).
- **SQLite Migration:** `tests/test_sqlite_migration.py` run with Python 3 stdlib `sqlite3` (**PASS**).
