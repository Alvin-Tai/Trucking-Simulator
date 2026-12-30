# Session Handoff — Trucking Simulator V6.2.4

- **Current Version**: **`V6.2.4`** (`Schema v21`, `js/app.js?v=6.2.4`, `dispatch-worker.js?v=4.4.0`; UI header badge displays major version **`V4`** only).
- **Environment Target**: macOS Intel (`x86_64`) + VS Code + Python 3 / Node.js 18+ (`bash start.command` or `npm start`).
- **Delivery Policy**: Minimal-diff incremental patches (`*-patch.zip` preserving relative paths); never touch `user-data/`. Always update `README.md` (including title version) and `CHANGELOG.md` for functional releases.

## Shipped Highlights (through V6.2.4)
- **Global Simulation Clock & Calendar (`clockService.js`)**: Pure anchor formula (`1x` default), fixed 365-day calendar (`Mon, Jan 1 · 00:00`, no year, Feb fixed at 28 days), Play/Pause SVG + status dot, `1x / 10x / 60x`, unified **`Skip ▾`** menu (`+1h` → `+4h` → `+1d` → `+1w` → `+1mo` → **`Next Event`**, `+1mo` clamps to same day of next month).
- **Operations (`operationsView.js`)**: Real TMS 4-group `Create Freight Order` form (`Trailer Type` + `Tanker Subtype`, `Route`, `Cargo & Requirements` with **`Cargo Value ($)`** default **`$1,000`**, `Schedule / Time Window` with `Today..+7d` date/hour selects), auto-generated `LD-xxxx` with **inline `Load ID` editing + `Save`** inside `Open Freight Orders` (locked once dispatched), `Pre-Trip` / `Post-Trip` DVIR checks, pre-departure `Cancel Dispatch`, `Active Dispatches (N)`, and single `Check-in/BOL` per terminal stop.
- **Fleet (`fleetView.js`)**: Dedicated **`Odometer / TRU`** column (line 1 `Since PM`, line 2 `Total`, line 3 `TRU` on Reefers), live `In Transit` / `Washing` / `Maintenance` badges, `Parts Inventory` tab.
- **Maintenance (`maintenanceView.js`)**: Real `odometer_miles` & Reefer `tru_engine_hours`, timed **`PM Service`** (`Tractor 180m / $450`, `Trailer 120m / $250`), separate timed **`TRU Service`** (`120m / $350`), manual release, Side Skirt install/remove when idle. Informational PM badges only (no breakdowns or hard locks yet).
- **Wash (`washView.js`)**: Timed Food-Grade Tank Washout (`120m / $250`) and exterior Truck Wash (`Tractor 30m / $52`, `Trailer 25m / $35`), manual release.
- **C11 Core Sync (`core/`)**: V3.5.0–V6.2.4 core helpers synced (Reefer 3-mode dyed diesel cost, TRU hours, Pre/Post-Trip windows, `pickup_wait_min`, single BOL, `<= 4` batch permutations, fixed 365-day calendar & next-month clamping, `declared_value_usd` & odometer fields). `16/16 PASS` under `gcc -std=c11 -O2 -Wall -Wextra -Werror`.

## Deferred Roadmap (Discussed, Not Yet Implemented)
1. **Load Board (Order Pool)**: California industry-matched dynamic load pool (`LA/LB`, `FRS`, `SF/OAK/SD/SAC`) with RPM fluctuation, clock refresh/expiry, filters, and `Accept Load`.
2. **Pre-Trip / Post-Trip DVIR Defect Linkage (`V4.7` design paused)**: Two-tier FMCSA severity (`Minor` log & keep running vs `Major OOS` lock until repaired), probability tied to V4.6.0 PM status, equipment-specific faults (Tractor, Trailer, Reefer TRU, Tanker seals/valves), manual `Remove` as *Mechanic Sign-off*, and Settings toggle/multiplier.
3. **Realism / Exceptions (`V5.0`)**: Toggleable rush-hour speed multiplier, weather/incidents, road closures (`I-5 Grapevine`), roadside breakdowns.
4. **Seasons / Months**: Light seasonal derivation from the V6.2.4 365-day calendar + optional starting/override month in Settings.

## Pending Local Verification on macOS Intel
1. Unpack the latest patch (`unzip -o`), launch via `bash start.command`, and hard-refresh (`Cmd + Shift + R`).
2. Optionally compile `wasm/trucking_core.wasm` locally using Emscripten (`bash wasm/build.sh`).
3. Optionally integrate `@sqlite.org/sqlite-wasm` (`opfs-sahpool` VFS) into `db-worker.js` when desired.

## V6.2.4 Sync Note (2026-12-30)
- **Engine Parity**: Both JS (`frontend/js/`) and C11 (`core/`) are now aligned to **`V6.2.4`** rules.
- **Map & Weather**: Operations map keeps `zoom >= 12` dual-line split with live USDOT NHS corridor traffic, `hqTopPane` (`zIndex: 680` above markers, below `popupPane` `700`), `Sunny` / `Free Flow` naming, `By Tractor` weather line (no `°F`), and `Full Closure` legend icon. Weather uses 12-month smooth curves, asymmetric `05:00/15:00` diurnal temps, NOAA-calibrated probabilities, front persistence, and lead-time 72h forecast uncertainty.
- **Incidents & PM**: FHWA-calibrated NPC crashes (`1.0x–4.8x` weather risk; player fleet 100% immune) with one-time non-blocking closure alerts and automatic `Detouring` / `Holding` / `Trapped` badges. Default Class 8 PM intervals: Tractor `25,000 / 30,000 mi`, Trailer `30,000 / 40,000 mi`, TRU `1,500 / 2,000 hrs`.
