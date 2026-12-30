# Dispatch Algorithm — Trucking Simulator V6.2.12

Core deterministic rules are implemented in **pure C11** (`core/include/trucking_core.h`, `core/src/{cost.c, allocation.c, dispatch.c}`) and mirrored in **JavaScript** (`frontend/js/services/engineService.js`) running inside a Web Worker (`frontend/js/workers/dispatch-worker.js?v=4.4.0`). Large-order heuristic search (DFS / SA / multi-option candidates) and live clock rendering run in the JS layer; `wasmAdapter.js` automatically falls back to `js-mirror` when `wasm/trucking_core.wasm` is not compiled locally.

## Pipeline & Constraints
1. **Strict Trailer Isolation & Allocation**
   - Enforces terminal compatibility, lifecycle status (`Available` only — excludes `Maintenance`, `Washing`, `In Transit`, `Archived`), trailer type (`Dry Van` / `Reefer` / `Tanker`), Tanker subtype (`Food Grade`), clean/dirty tank rules (`Clean` required before loading; `Dirty` after each completed food-grade dispatch), `dedicated_only` flag, federal **`80,000 lbs` GCWR**, remaining weight (`lbs`), volume (`cu ft` or `gal`), and pallet positions (`48x40`).
   - Supports **Multi-Stop consolidation**, **PDP** (en-route pickup / drop-then-pickup), **Trailer Reservation Reuse**, **Empty Repositioning**, and **Bobtail** tractor-only moves.
   - Uses **verified offline highway distances only** (straight-line fallback is strictly disabled).

2. **General Batch Ordering & Single Check-in/BOL (`V4.5.1`)**
   - `dedupeBatchOrderings()` evaluates EDF, nearest-compatible-origin-first, reverse ordering, and **exact permutations for `<= 4` batches (`N! <= 24`)** uniformly across Dry Van, Reefer, and Tanker (synced in C11 `ts_generate_batch_orderings()`).
   - When the same tractor transitions directly from unloading to loading at the same terminal (`same_terminal_after_unload`), `base_dock_minutes` (`Check-in/BOL`) is charged **only once** per stop (synced in C11 `ts_calc_load_dock_minutes_single_bol()`).

3. **Timing, Time Windows & FMCSA Inspections (`V4.4.0`–`V4.5.0`)**
   - **Pre-Trip Check** (`pre_trip_minutes`, default `15 min`): scheduled before every tractor dispatch.
   - **Order Time Windows**: `earliest_pickup_min` creates real `pickup_wait_min` when arriving early; `delivery_due_min` drives order `slack_min` / `late_min` / `Late` status.
   - **Dock & Liquid Pump Timing**: `base_dock_minutes + pallets * minutes_per_pallet`, `drop_hook_minutes` for pre-loaded trailers, `volume_gal / liquid_pump_rate_gpm` for Tankers.
   - **Post-Trip Check / DVIR** (`post_trip_minutes`, default `15 min`): applied **once per tractor** after its final leg; **excluded** from order `delivery_min`, `slack_min`, and `Late` status.
   - **Day Cab Policy**: `<= 450 mi` hard max; Freight Dispatch ending away `<= 150 mi` auto-adds paid Bobtail return, `> 150 mi` compares `$150` hotel fee vs Bobtail return; Manual Repositioning `<= 100 mi` uses `$2.00/mi` recovery capped at `$150`.

4. **Economics & Post-Dispatch Metering (`V3.5.0`–`V6.2.12`)**
   - `Revenue = Weight × Loaded Road Miles × Type Rate`
   - `Driver Cost = (Empty Miles + Loaded Miles) × Driver CPM`
   - `Fuel Cost = ((Empty Miles + Loaded Miles) / (Tractor MPG × (1 + Side Skirt Bonus))) × Diesel Price`
   - `Reefer TRU Fuel Cost` (dyed diesel, separate from tractor fuel): `Chilled` / `Frozen` use TRU full burn rating; `Ambient` uses `reefer_ambient_fuel_burn_gph` (`0.2 gal/hr` default).
   - `Late Penalty = Late Order Count × late_penalty_usd_per_order` (`$300` default).
   - **Metering on completion (`settleCompletedDispatches` / `ts_accumulate_odometer_and_tru`)**:
     - Accumulates `empty_miles + loaded_miles` onto both Tractor and Trailer `odometer_miles`.
     - Accumulates `drive_hours + dock/load/unload_hours` onto Reefer `tru_engine_hours` (`100%` for `Chilled`/`Frozen`, `25%` for `Ambient`).

## Solution Status Rigor
- **`Feasible`**: valid plan satisfying all constraints.
- **`Best Found`** / **`Best Found (With Late Orders)`**: improved heuristic solution within iteration/time budget (**NOT** claimed mathematically globally optimal).
- **`Optimal`**: reserved strictly for trivial single-order cases where no alternative ordering exists.
