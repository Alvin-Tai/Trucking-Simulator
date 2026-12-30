# Trucking Simulator — System Architecture

**Version:** 6.2.12  
**Status:** Active — Shipped (`Schema v21`, UI badge `V5`)  
**Related Documents:** `PROJECT_SPEC.md`, `DATABASE_SCHEMA.md`, `DISPATCH_ALGORITHM.md`

---

## 1. Architecture Goals
The system is modular, zero-framework, offline-friendly, safe for user-generated data, and maintainable across incremental patches (`*-patch.zip`). Clear module boundaries keep UI, state persistence, simulation clock, Web Worker optimization, and C11/JS core rules decoupled.

## 2. High-Level Layered Architecture
```text
Presentation Layer (Vanilla HTML / CSS / ES Modules)
  Operations · Fleet · Maintenance · Wash · Dealer · Settings
  Global Simulation Clock Bar (Mon, Jan 1 · 00:00 + unified Skip ▾ menu)
        |
        v
Application & State Layer
  app.js (bootstrap, 1s partial live tick, settlement banners)
  storeRepo.js (localStorage Schema v21, migrations 001–020, JSON backup)
  clockService.js (pure anchor time derivation, 365-day calendar, live unit phases)
        |
        +-------------------------------+
        |                               |
        v                               v
Optimization & Core Logic Layer   Data & Routing Layer
  dispatch-worker.js (Web Worker)   routingService.js (verified CA 7-hub matrix)
  engineService.js (JS mirror)      data/vehicles, parts, reefer_units, terminals
  core/ (pure C11, 16/16 PASS)      database/migrations/ (SQLite 001/002)
  wasmAdapter.js (auto js-mirror)   Leaflet OSM + offline Lower 48 GeoJSON SVG
```

## 3. Actual Project Structure (`V6.2.12`)
```text
Trucking-Simulator-V1.0/
├── README.md
├── CHANGELOG.md
├── package.json
├── start.command                  # macOS Python HTTP launcher
├── scripts/serve.js               # Node.js static launcher
├── frontend/
│   ├── index.html                 # Header badge "V4", app.js?v=4.7.0
│   ├── css/styles.css
│   └── js/
│       ├── app.js                 # Bootstrap, clock controls, Skip menu, 1s tick
│       ├── adapters/wasmAdapter.js
│       ├── repositories/
│       │   ├── storeRepo.js
│       │   └── migrations.js    # 21-version schema migration & backfill
│       ├── services/
│       │   ├── clockService.js    # Anchor clock, 365-day calendar, next-month clamp
│       │   ├── engineService.js   # Re-export entry point for dispatch engine
│       │   ├── engine/            # costRules.js, pdpSolver.js, timing.js, optimizer.js
│       │   ├── routingService.js  # Bidirectional highway matrix (no straight-line)
│       │   └── vinService.js      # SIM- VIN generator
│       ├── views/
│       │   ├── operationsView.js  # Freight Dispatch & mode switcher
│       │   ├── ops/               # opsMapLayer, opsLoadBoardPanel, opsRepositionPanel, opsActivePanel, opsShared
│       │   ├── fleetView.js       # Odometer/TRU col, live badges, Parts Inventory
│       │   ├── maintenanceView.js # Timed PM & independent TRU Service, Side Skirts
│       │   ├── washView.js        # Timed CIP Tank Washout & Exterior Truck Wash
│       │   ├── dealerView.js      # Tractors, Trailers, Parts & Accessories
│       │   └── settingsView.js    # Economy, Day Cab policy, Timing, PM/TRU settings
│       └── workers/
│           ├── dispatch-worker.js # Background optimizer with Stop & keep best
│           └── db-worker.js       # OPFS capability probe
├── core/
│   ├── include/trucking_core.h    # C11 API (synced through V6.2.4 helpers; JS frontend through V6.2.12)
│   ├── src/{cost.c, allocation.c, dispatch.c}
│   └── tests/test_core.c          # 16/16 strict C11 unit tests
├── wasm/build.sh                  # Optional Emscripten build script
├── data/
│   ├── terminals_ca.json          # 7 CA hubs (LA, SF, SD, SAC, FRS, LB, OAK)
│   ├── mileage_ca_matrix.json     # 21 verified bidirectional highway routes
│   ├── default_settings.json      # Default economy, timing, wash, PM & TRU config
│   ├── us_lower48.geojson         # Offline Lower 48 map fallback
│   ├── vehicles/                  # Modular tractor & trailer JSON specs
│   ├── parts/                     # Side Skirt JSON specs
│   └── reefer_units/              # Carrier & Thermo King TRU specs
├── database/migrations/           # Executable SQLite 001/002 UP/DOWN scripts
├── tests/
│   ├── test_js_suite.mjs          # 42/42 integration tests
│   └── test_sqlite_migration.py   # SQLite migration & constraint verification
├── project-docs/                  # Technical docs, rules, spec, roadmap, reports
├── backups/
└── user-data/                     # Strictly excluded from patches & releases
```

## 4. Module Responsibilities
- **Operations**: 4-group `Create Freight Order`, `Open Freight Orders` (inline `Load ID` editing + `Cargo Value`), `Equipment Repositioning`, `Active Dispatches (N)` (`By Tractor | By Order`), dispatch history, and map visualization.
- **Fleet**: Independent Tractor/Trailer records, inline `Unit #` rename, dedicated **`Odometer / TRU`** column (`Since PM`, `Total`, `TRU`), live status badges, `Archive`, and `Parts Inventory`.
- **Maintenance**: Real `odometer_miles` & `tru_engine_hours` tracking, timed `PM Service` (`Tractor 180m/$450`, `Trailer 120m/$250`), separate timed Reefer `TRU Service` (`120m/$350`), manual release, Side Skirt install/remove when idle.
- **Wash**: Timed Food-Grade CIP Tank Washout (`120m/$250`, certified terminals only) and Exterior Truck Wash (`Tractor 30m/$52`, `Trailer 25m/$35`), manual release.
- **Dealer**: Vehicle catalog (new MSRP + provenance) and `Parts & Accessories`.
- **Settings**: Company profile (`USDOT`/`KYU`), HQ, fuel/rate/speed, Day Cab policy, timing & late penalty, wash, and PM/TRU thresholds/durations/costs.

## 5. C11 & WebAssembly Integration
- Pure C11 core (`core/`) is kept strictly warning-free (`gcc -std=c11 -O2 -Wall -Wextra -Werror`) and synced through V6.2.4 core helpers (Reefer 3-mode dyed diesel cost, TRU hours, `Pre-Trip` / `Post-Trip` windows, `pickup_wait_min`, single Check-in/BOL, `<= 4` batch permutations, fixed 365-day calendar & next-month clamping, `declared_value_usd` & odometer fields).
- `wasmAdapter.js` automatically runs in `js-mirror` mode when `wasm/trucking_core.wasm` is absent. Local Emscripten builds can be generated with `bash wasm/build.sh`.
- Large-order heuristic search (DFS / SA / multi-option plans) runs inside `dispatch-worker.js` so the UI never freezes.

## 6. Data Persistence & Backup
- Browser persistence uses `localStorage` (`trucking_simulator_v1_state`, **`Schema v21`**) with sequential non-destructive migrations (`001`–`020`) and one-click JSON export/import backup.
- Executable SQLite migrations (`001`/`002`) remain verified in `database/migrations/` for future OPFS/`sqlite-wasm` integration.
