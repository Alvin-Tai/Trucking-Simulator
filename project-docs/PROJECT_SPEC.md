# Trucking Simulator — Project Specification

**Version:** 6.2.12  
**Status:** Active — Implemented through `V6.2.12` (`Schema v21`, UI badge `V5`)  
**Project:** US Trucking Company Management & Dispatch Simulator

---

## 1. Project Overview
A web-based trucking company management and logistics dispatch simulator grounded in the real United States trucking industry. Players manage equipment purchases, fleet locations and maintenance, washouts, freight orders, multi-order trailer allocation, timed dispatch plans, and trip profit estimates across the **California 7-terminal hub network** (within the Lower 48 map view).

## 2. Technology Stack
| Component | Actual Implementation (`V6.2.12`) |
|---|---|
| Frontend | Vanilla HTML, CSS, JavaScript (ES Modules, zero heavy frameworks) |
| Core Logic | Pure C11 (`core/`) + JS mirror (`frontend/js/services/engineService.js`) |
| Background Solver | Web Worker (`frontend/js/workers/dispatch-worker.js?v=4.4.0`) |
| WASM Bridge | `wasmAdapter.js` (auto `js-mirror` when `.wasm` not compiled locally) |
| Persistence | Browser `localStorage` (`Schema v21`) + JSON backup; SQLite `001`/`002` scripts verified |
| Mapping | Leaflet + OpenStreetMap + offline Lower 48 GeoJSON SVG fallback |
| Version Control | Git + GitHub (`main`), incremental `*-patch.zip` releases |

## 3. Implemented Modules (`V6.2.12`)

### 3.1 Dealer
- Modular JSON catalog (`data/vehicles/`, `data/parts/`, `data/reefer_units/`).
- **Tractors**: `Day Cab` and `Sleeper` models with engine/MPG/curb weight/GCWR and new-vehicle MSRP (`Verified` / `Estimated` / `User Defined`).
- **Trailers**: `Dry Van`, `Reefer` (with TRU brand/model/burn rate), and `Tanker` (`Food Grade` subtype with gallon capacity).
- **Parts & Accessories**: `Side Skirt` aero kits stored in global `parts_inventory`.
- Purchased equipment retains immutable `purchase_snapshot` independent of future catalog edits.

### 3.2 Fleet
- Independent Tractor & Trailer locations and lifecycle statuses (`Available`, `In Transit`, `Maintenance`, `Washing`, `Archived`).
- Inline `Unit #` rename, simulated `SIM-` VIN, dedicated **`Odometer / TRU`** column (line 1 `Since PM`, line 2 `Total`, line 3 `TRU` on Reefers), live progress badges, `Archive` protection, and `Parts Inventory` sub-tab.

### 3.3 Maintenance
- Real **`odometer_miles`** accumulated on both Tractor and Trailer; **`tru_engine_hours`** accumulated on Reefer loaded legs (`100%` `Chilled`/`Frozen`, `25%` `Ambient`).
- Unified timed bay workflow (`Waiting for Service` → `Servicing · XX%` with ETA & progress bar → `Complete · Ready to Release` manual release).
- Default `Estimated` intervals/durations/costs (editable in **Settings**):
  - **Tractor PM**: `15,000 mi` warn / `20,000 mi` overdue · **`180 min / $450`**
  - **Trailer PM**: `20,000 mi` warn / `25,000 mi` overdue · **`120 min / $250`**
  - **Reefer TRU Service (separate button)**: `500 hrs` warn / `750 hrs` overdue · **`120 min / $350`**
- **No breakdowns / damage / hard dispatch locks yet** (PM badges are informational only).
- Side Skirt install/remove supported when a Dry Van / Reefer is idle in `Maintenance`.

### 3.4 Wash
- **Food-Grade CIP Tank Washout** (certified terminals only): **`120 min / $250`**, resets Tanker `Dirty → Clean`.
- **Exterior Truck Wash**: Tractor **`30 min / $52`**, Trailer **`25 min / $35`** (never clears Tanker interior `Dirty`).
- Timed on the Global Simulation Clock with manual release.

### 3.5 Operations & Global Simulation Clock
- **Global Simulation Clock**: Pure anchor formula (`1x` default), fixed 365-day calendar (**`Mon, Jan 1 · 00:00`**, no year, Feb fixed at `28` days), Play/Pause SVG + status dot, `1x / 10x / 60x`, unified **`Skip ▾`** menu (`+1h`, `+4h`, `+1d`, `+1w`, `+1mo` same-day clamped, **`Next Event`**).
- **7 California Terminals**: `LA` (HQ), `SF`, `SD`, `SAC`, `FRS`, `LB`, `OAK`; **21 verified bidirectional highway routes** (no straight-line fallback).
- **Real TMS 4-Group `Create Freight Order` Form**:
  1. `Load & Equipment` (`Trailer Type`, `Tanker Subtype`, `Commodity`)
  2. `Route` (live highway mileage hint)
  3. `Cargo & Requirements` (weight, volume/pallets/gallons, `Temp Mode`, **`Cargo Value ($)`** default **`$1,000`**, `Allow Consolidation`)
  4. `Schedule / Time Window` (`Today..+7d` date + whole-hour selects, quick `+4h/+12h/+24h/+48h`, feasibility & `> 6h` lock warning)
- **Open Freight Orders**: Auto-generated unique `LD-xxxx` with **inline `Load ID` editing + `Save`** (locked once dispatched).
- **Dispatch Features**: Multi-Stop consolidation, PDP (en-route pickup & drop-then-pickup), Trailer Reservation Reuse, Empty Repositioning, Bobtail, federal **`80,000 lbs` GCWR**, Day Cab **`450 / 150 / 100 mi`** policy, `Pre-Trip Check` (`15m`), `Post-Trip Check / DVIR` (`15m`, excluded from late status), single `Check-in/BOL` per terminal stop, general batch permutation (`<= 4` batches), pre-departure `Cancel Dispatch`, and `Active Dispatches (N)` (`By Tractor | By Order`).

### 3.6 Settings
- Company profile (`USDOT`, optional `KYU`), HQ, diesel & dyed reefer diesel prices, driver CPM, per-type freight rates, average speed (`45 mph` default CA), Day Cab policy, dock/pump/inspection timing, wash settings, and PM/TRU settings. Changing settings never modifies historical snapshots.

## 4. Deferred / Future Features (Not Yet Implemented)
- **Load Board** (California dynamic order pool with RPM fluctuation & expiry)
- **Pre-Trip / Post-Trip DVIR Defect Linkage** (Minor vs Major OOS severity, linked to PM status)
- **Seasons / Months** (weather & demand effects derived from the 365-day calendar)
- **Realism / Exceptions** (traffic multipliers, weather, road closures like `I-5 Grapevine`, roadside breakdowns)
- **Cargo Insurance & Claims** (leveraging `declared_value_usd`)
- **Double Pup / Converter Dolly**, **Driver HOS**, **Full Accounting/Finance**, **Hazmat / Placards**, and **More US Terminals**
