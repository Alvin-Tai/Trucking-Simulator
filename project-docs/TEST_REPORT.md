# Test Report — Trucking Simulator V7.4.5

Executed in sandbox (`gcc`, `node v18.20.4`, `Python 3 / stdlib sqlite3`) on `2026-12-30`.
- **V6.4.0 Microclimate & Synoptic Front Verification (`2026-12-30`)**: `node tests/test_js_suite.mjs` **`54/54 PASS`** (`regions=16, affected=408, weatherClosed=0, clearETA=107m, snowETA=167m`).

- **V6.3.0 Traffic & Weather Realism Verification (`2026-12-30`)**: `node tests/test_js_suite.mjs` **`54/54 PASS`**; targeted assertions verified `light_fog` (`50 mph`, `clear`), `tule_fog` (`33 mph`, `slow`), smooth peak ramp (`06:45=0.82` -> `08:00=1.10`), and 1:1 legend/map `getTrafficSummary` parity.

## Executed & Passed
1. **Pure C11 Core Unit Tests (`17/17 PASS`)**
   - Command: `gcc -std=c11 -O2 -Wall -Wextra -Werror -Icore/include core/src/*.c core/tests/*.c -lm -o /tmp/test_core && /tmp/test_core`
   - Covers: cost calculation, federal `80,000 lbs` GCWR & allocation, Multi-Stop/PDP/Bobtail/Empty Reposition, joint tractor-trailer selection, Day Cab `450 mi` hard max & two-tier hotel/recovery fees, dock/preload/late penalty, economic-first comparator (`compare_plans`), V2.6.0–V3.4.0 synced helpers, and **`test_v350_v470_synced_core_features`** (Reefer 3-mode dyed diesel cost, TRU engine hours, Pre/Post-Trip windows, `pickup_wait_min`, single Check-in/BOL per terminal stop, exact `<= 4` batch permutations, odometer accumulation, fixed 365-day calendar & next-month clamping).

2. **JavaScript Integration & End-to-End Logic Suite (`54/54 PASS`)**
   - Command: `node tests/test_js_suite.mjs`
   - Syntax checks passed via `node --check` on all modified JS modules.
   - Latest V4.x tests verified:
     - `[PASS] testV400SimClockAndActiveDispatches` — pure anchor clock, weekday/month/day formatting, active dispatches.
     - `[PASS] testV430TimedExteriorTruckWash` — timed exterior truck wash & manual release.
     - `[PASS] testV440TimeWindowsPreTripAndCancel` — dynamic `Today..+7d` date/hour options, `Pre-Trip Check`, pre-departure `Cancel Dispatch`.
     - `[PASS] testV450PostTripInspection` — `Post-Trip Check / DVIR` excluded from order late status.
     - `[PASS] testV451GeneralBatchPermutationAndSingleBol` — general batch permutation (`empty=93.3mi, profit=$802.53` on Reefer pair) & single `Check-in/BOL`.
     - `[PASS] testV460OdometerPmAndTruService` — `odometer_miles`, Reefer `tru_engine_hours` (`100%` Frozen / `25%` Ambient), timed `PM Service` (`180m/$450` tractor, `120m/$250` trailer), independent `TRU Service` (`120m/$350`), manual release.
     - `[PASS] testV470CalendarSkipCargoValueAndLoadId` — fixed 365-day calendar (`Jan 31 → Feb 28`, `Mar 31 → Apr 30`, `Dec 15 → Jan 15`), `declared_value_usd` default `$1,000`, inline `Load ID` rename + duplicate/empty validation.

3. **SQLite Migration & Constraint Tests (`PASS`)**
   - Command: `python3 tests/test_sqlite_migration.py`
   - Output: `[PASS] SQLite migration 001/002 UP/DOWN, FK, CHECK constraints, and user data preservation passed.`

## Not Executed in Sandbox (Pending Local macOS Intel Verification)
- **Emscripten C11 → `.wasm` compilation** (`wasm/build.sh`): `emcc` is not installed in the sandbox VM; runtime seamlessly uses `js-mirror` until compiled locally.
- **Interactive browser UI & Leaflet online tiles**: No headless GUI browser run in sandbox; verified via syntax checks and Node ESM integration tests.
- **OPFS / `@sqlite.org/sqlite-wasm` runtime persistence**: Optional npm binary package is not bundled.

## V6.2.4 Synced Verification Summary (2026-12-30)
- **JS Integration Suite (`npm test`)**: **54/54 PASS** (covers RoadGraph `473` nodes / `1,030` edges, live traffic, roadwork, `20` holidays, `128` commodities, `10` California microclimate regions, weather speed/ETA impact, NPC incidents & auto closure handling).
- **C11 Core Engine (`npm run test:c`)**: **17/17 PASS**, zero warnings under `gcc -std=c11 -Wall -Wextra -O2 -lm` (synced through `V6.2.4`: Grain bulk-only, effective edge speed, seasonal multipliers & `0.90x` rate floor, Class 8 PM defaults, FHWA weather-linked crash risk, auto closure action, asymmetric `05:00/15:00` diurnal curve).
- **SQLite Migration (`npm run test:db`)**: **PASS** (`001`/`002` UP/DOWN, FK & CHECK constraints, user data preservation).

## V6.2.12 Synced Verification Summary (2026-12-30)
- **JS Integration Suite (`node tests/test_js_suite.mjs`)**: **`54/54 PASS`** (verified `nodes=496`, `edges=1076`, `holidays=20`, `comms=128`, `dualClass=15`, `regions=10`).
- **C11 Core Engine (`gcc -std=c11 -O2 -Wall -Wextra -Werror`)**: **`17/17 PASS`**, zero warnings (rules synced through `V6.2.4`).
- **SQLite Migration (`python3 tests/test_sqlite_migration.py`)**: **`PASS`** (`001`/`002` UP/DOWN, FK, CHECK constraints, user data preservation).

- `testV742GateQueuesConnectorsAndDriverGuard`: PASS (driver reserved-window guard, SD=24/7, LB/OAK dual-shift gate snap, 10-min queue inertia, `end_connector` interpolation & queue-coupled speed label, locked `origin_gate_queue_min`/`dest_gate_queue_min` snapshot, `avg_speed_mph: 45` override).
- `testV743FmcsaRealismUpgrades`: PASS (8-day rolling cycle recap, 30m non-driving break credit, post-drive `onDutyAfterDriveMin`, adverse driving `+2h`, route weather detection, near-destination `Terminal <dest>` rest snap).
- `testV744DelayShiftAndFourPointWindows`: PASS (`Waiting for Pickup` vs `Scheduled`, delayed tractor not falsely `Done`, `Appt`/`FCFS` classification & 4-point Load Board windows).
- `testV745PredictiveEtaHosDeadlinesAndMissedPickup`: PASS (`night=182m < peak=275m`, `short=265m`, `longWithHOS=1468m`).
