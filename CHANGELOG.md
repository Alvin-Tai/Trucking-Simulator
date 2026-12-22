# Changelog

All notable changes to **Trucking Simulator** are documented here.

## [1.0.2] - 2026-12-22
### Fixed & Improved
- **Operations / Dispatch Table**: When a tractor must deadhead empty (Bobtail) from its current terminal to pick up a loaded trailer at another terminal, `engineService.js` now emits an explicit standalone `Bobtail` leg (`is_empty_reposition: true`, `trailer_unit_id: null`) right before the loaded leg. For example, `SF → SAC` followed by `LA → SF` now displays 3 rows (`#1 SF → SAC Loaded`, `#2 SAC → LA Bobtail`, `#3 LA → SF Loaded`).
- **UI Formatting**: Added `formatUsd()` helper in `operationsView.js` to display negative profit cleanly as `-$491.75` instead of `$-491.75`, and tagged Bobtail legs with a `Bobtail` badge.
- **Tests**: Added `testExplicitBobtailLegGeneration` in `tests/test_js_suite.mjs`.

## [1.0.1] - 2026-12-21
### Fixed & Improved
- **Operations**: Added **Delete** button for Open freight orders in `operationsView.js` and `deleteOrder()` in `storeRepo.js` so over-capacity or mistaken orders can be removed without blocking dispatch. Automatically clears stale preview plans if a referenced order is removed. Completed orders remain protected.
- **Dealer / Fleet**: Removed the Unit # input field from `dealerView.js` (acquire directly with default auto-numbered ID). Added inline Unit # editing (`Save #`) in `fleetView.js` and `updateUnitNumber()` in `storeRepo.js` with non-empty and uniqueness validation.
- **Tests**: Added `testDeleteOpenOrderAndBlockCompleted` and rename assertions in `tests/test_js_suite.mjs`.
- **Docs**: Updated `README.md` with V1.0.1 behavior and macOS Gatekeeper launch tip.

## [1.0.0] - 2026-12-21
### Added
- Independent standalone `Trucking-Simulator-V1.0` project structure.
- Four core modules: **Settings**, **Dealer**, **Fleet**, and **Operations**.
- Pure **C11** core business logic (`core/src/cost.c`, `core/src/allocation.c`, `core/src/dispatch.c`) with unit tests (`core/tests/test_core.c`) and Emscripten build script (`wasm/build.sh`).
- Web Worker dispatch optimizer (`dispatch-worker.js`) supporting Greedy Feasible → Local Search Best Found and cooperative stop/cancel.
- Clean JS/WASM adapter (`wasmAdapter.js`) and OPFS capability detector (`db-worker.js`).
- Versioned SQLite migrations (`001_initial_schema`, `002_seed_ca_terminals`) with foreign keys, CHECK constraints, immutable `trip_cost_snapshots`, and Consist tables reserved for future Double Pup expansion.
- Verified bidirectional California 5-terminal highway mileage matrix (`LA`, `SF`, `SD`, `SAC`, `FRS`) with strict no-straight-line-fallback rule.
- Initial Dealer catalog with source URLs, dates, units, and `Verified`/`Estimated` tags (`2018 Freightliner Cascadia Day Cab` & `Utility 4000D-X Composite 53 ft Dry Van`).
- Offline Lower 48 GeoJSON map fallback + online Leaflet/OpenStreetMap integration.
- macOS `start.command` and Node.js `npm start` local HTTP launchers.
- JSON backup Export/Import with automatic schema migration.
- Automated tests: C11 unit tests, JS integration tests, and Python `sqlite3` migration tests.

### Known Limitations
- Precompiled `wasm/trucking_core.wasm` is not included because `emsdk` is not installed in the build environment; runtime uses verified JS mirror mode (`js-mirror`).
- `@sqlite.org/sqlite-wasm` binary is not bundled for offline zero-dependency startup; SQLite schema & migrations are verified via Python `sqlite3`.
