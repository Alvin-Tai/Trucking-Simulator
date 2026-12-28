# Test Report — Trucking Simulator V1.0

Executed on sandbox environment (`gcc 12.2.0`, `node v18.20.4`, `Python 3.11.2 / stdlib sqlite3`) on `2026-12-21`.

## Executed & Passed
1. **Pure C11 Core Unit Tests** (`gcc -std=c11 -Wall -Wextra -O2`)
   - `[PASS] test_cost_calculation` — Revenue/Driver/Fuel/Profit matched formula (`profit=$1037.72` on 40,000 lbs, LA→SF 383.5 mi).
   - `[PASS] test_allocation_constraints` — Verified origin terminal match, weight limit, volume limit, and pallet limit rejection.
   - `[PASS] test_dispatch_consolidation` — Consolidated 2 LA→SF orders onto 1 Dry Van (`trips=1`, `status=1 Feasible`, `profit=$769.27`).
2. **JavaScript Business Logic Integration Tests** (`node tests/test_js_suite.mjs`)
   - `[PASS] testRoutingService` — Bidirectional verified CA highway distances & explicit error on missing route (no straight-line fallback).
   - `[PASS] testProfitAndSnapshotImmutability` — Revenue, Driver Cost (loaded + empty), Fuel Cost, and Estimated Profit verified.
   - `[PASS] testTrailerAllocationConstraints` — Origin, type (`Reefer` rejected by `Dry Van`), weight, volume, pallet count, and multi-order consolidation verified.
   - `[PASS] testFleetAndConsistCollectiveMove` — `SIM-` VIN prefix, collective consist move, archive blocked while in active consist.
   - `[PASS] testDispatchAndHistorySnapshot` — Equipment position updates to destination, settings change does not overwrite historical dispatch snapshot, backup export/import roundtrip verified.
3. **SQLite Migration & Constraint Tests** (`python3 tests/test_sqlite_migration.py`)
   - `[PASS]` Migration `001_initial_schema` UP/DOWN, `002_seed_ca_terminals` UP/DOWN, `PRAGMA integrity_check == ok`, 5 terminals & 20 directed route rows, FK enforcement, negative diesel price `CHECK` rejection, non-`SIM-` VIN `CHECK` rejection, and user equipment preservation across `002 DOWN`.

## Not Executed in Sandbox (Pending Local macOS Intel Verification)
- **Emscripten C11 → `.wasm` compilation** (`wasm/build.sh`): `emcc` is not installed in the sandbox VM.
- **Browser interactive UI & Leaflet tile rendering**: No GUI browser automation executed in sandbox; offline GeoJSON SVG fallback and ES Module structure are included.
- **OPFS / `@sqlite.org/sqlite-wasm` runtime persistence**: Optional npm binary package is not bundled in this offline zero-dependency ZIP.
