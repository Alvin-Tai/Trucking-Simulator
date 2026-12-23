# Changelog

All notable changes to **Trucking Simulator** are documented here.

## [2.1.0] - 2026-12-23
### Added
- **2016 Freightliner Cascadia Evolution (72" Sleeper)** (`data/vehicles/tractors/freightliner_cascadia_2016_sl.json`, registered in `data/vehicles/index.json`): `cab_type: "Sleeper"`, DD15 455 HP / 1,550 lb-ft, DT12, 6x4, dual 100 gal (`200 gal`), `6.3 MPG` (`Est`, Fuelly 36 vehicles / 3.16M mi), `19,500 lbs` curb (`Est`), `80,000 lbs` GCWR, `$145,000` new MSRP (`Est`).
- **Day Cab 300-Mile Schedule Limit (`engineService.js`, `core/src/dispatch.c`)**: Schedules exceeding `day_cab_max_miles` (default `300 mi`, editable in Settings) are restricted to `Sleeper` tractors. Automatically selects a `Sleeper` when available and blocks `Day Cab`-only over-range dispatches cleanly (JS throws descriptive error; C11 returns `-30`).
- **Tests**: Added `testV210SleeperCatalogAndDayCabRangeLimit` (JS `19/19 PASS`) and `test_v210_day_cab_300mi_limit_requires_sleeper` (C11 `11/11 PASS`, 0 warnings under `-Werror`).

### Changed
- **Default California Diesel Price**: Updated `data/default_settings.json` `diesel_price_usd_per_gal` from `$3.80` to **`$6.50 / gal`** (reflects Dec 2026 CA retail diesel: EIA `$6.522/gal`, AAA `$6.80/gal`). Existing user saves are preserved non-destructively.
- **UI Version Labels**: Standardized frontend labels (`index.html`, `app.js`, `fleetView.js`, `operationsView.js`, `routingService.js`) to display major version only (**`V2`**).

## [2.0.1] - 2026-12-23
### Fixed
- **Parallel Time-Aware Tractor/Trailer Selection (`engineService.js`, `core/src/dispatch.c`)**: Added live `(tractor_time, trailer_time)` tracking inside `simulateBatchSequence` / `simulate_batch_sequence` and evaluated both distance-greedy and earliest-arrival-greedy candidates (`[Parallel Time-Aware]`). Idle tractors/trailers are now dispatched in parallel when reusing an already-busy vehicle would cause avoidable deadline misses (e.g., `LD-0049`/`LD-0047`/`LD-0048` scenario drops from 2 late orders / `6h 59m` to 1 unavoidable late order / `3h 12m`).
- **Regression Tests**: Added `testV201ParallelTimeAwareUsesIdleTractor` (JS `18/18 PASS`) and `test_v201_parallel_time_aware_uses_idle_tractor` (C11 `10/10 PASS`, 0 warnings under `-Werror`).

## [2.0.0] - 2026-12-23
### Added
- **Time-Aware Scheduling (Phase 2, Iteration 1)** across both the JS engine (`engineService.js`, `dispatch-worker.js`) and C11 core (`trucking_core.h`, `dispatch.c`).
- **Default Effective Speed (`45 mph`)**: Editable `avg_speed_mph` in Settings (`data/default_settings.json`, `settingsView.js`), set conservatively for California-only routes (statutory truck max `55 mph` under CVC 22406, adjusted for grades, ramps, traffic, and stops).
- **Required Order Deadlines (`due_in_hours`)**: Default `24` hours; internal math uses integer minutes (`deadline_min`, `drive_min`, `start_min`, `end_min`) with all Open orders starting simultaneously at `t = 0`.
- **Deadline-First Ranking & Soft Infeasibility Fallback**: Candidates are ranked by `(total_late_min, late_order_count, -total_profit)`. When no plan meets every deadline, the solver returns `Best Found (With Late Orders)` (`TS_SOLVER_BEST_FOUND_LATE` in C11) with red late-order highlighting instead of dropping orders.
- **Dual Dispatch Tables**: Replaced the single trip table in `operationsView.js` with **Order Dispatch Schedule (Order-Centric)** (with `Depart -> Arrive`, `Deadline`, `Slack`, `Status`) and **Tractor Movement Schedule (Tractor-Centric)** (chronological `Bobtail`/`Empty`/`Loaded` legs, trailer, orders, duration, profit).
- **Reserved Phase 2+ Fields** (default `0` / `null` / `false`, schema bumped to `v3` with non-destructive backfill): `default_service_minutes`, `drop_hook_minutes`, `enable_hos`, `earliest_pickup_min`, `service_minutes`, `available_at_min`, `hos_drive_used_min`, `rest_until_min`.
- **Tests**: Added `testV2TimingAndDualSchedules` (JS 17/17 PASS) and `test_v2_timing_45mph_and_late_fallback` (C11 9/9 PASS, 0 warnings under `-Werror`).

## [1.3.0] - 2026-12-23
### Added & Improved
- **Modular Vehicle Data Folder (`data/vehicles/`)**: Split catalog into `data/vehicles/index.json`, `tractors/*.json`, and `trailers/*.json` (one file per model). Updated `frontend/js/app.js` and `tests/test_js_suite.mjs` to load via `index.json`.
- **Tractor `cab_type` Sub-Tag**: Added `cab_type` (`Day Cab` / `Sleeper`) to tractor models, `storeRepo.js` (with non-destructive backfill for existing units), Dealer, and Fleet views while keeping all badge colors unchanged.
- **Unified New-Vehicle MSRP Rule**: Updated **2018 Wabash DuraPlate (53 ft Dry Van)** `msrp_usd` to `$41,000` (new-vehicle estimate, `Estimated`) to match Utility 4000D-X's new-MSRP basis.
- **Fleet Grouping (`frontend/js/views/fleetView.js`)**: Groups `tractor` units together and `trailer` units together (natural numeric sort by `Unit #`, non-mutating copy).
- **Tests**: Expanded JS suite to **16 / 16** (`testVehicleFolderStructureAndCabType`).

## [1.2.0] - 2026-12-23
### Added & Synced
- **Federal 80,000 lbs GCWR Limit (`engineService.js`, `storeRepo.js`, `core/`)**: Enforces `tractor.curb_weight_lbs + trailer.empty_weight_lbs + cargo_lbs <= min(80,000, tractor.gcwr_lbs)` on every load check, batch allocation, and PDP leg. With a 16,800 lb Cascadia, Utility 4000D-X (12,380 lb empty) legally carries up to **50,820 lbs** while Wabash DuraPlate (13,600 lb empty) legally carries up to **49,600 lbs**. `storeRepo.js` non-destructively backfills weight fields for existing saved units from `purchase_snapshot` / catalog.
- **Full C11 Core Parity (`core/include/trucking_core.h`, `core/src/allocation.c`, `core/src/dispatch.c`)**: Synced all dispatch features to C11 so C and JS match identically: explicit `Bobtail` / `Empty` / `Loaded` legs with `pickup_order_ids` & `drop_order_ids`, Multi-Stop LTL consolidation, Trailer Reuse (`reserved_after_order_id`), Empty Repositioning, Mid-Route PDP, Joint `(tractor, trailer)` selection, and 80,000 lbs GCWR enforcement.
- **Tests**: JS suite expanded to **15 / 15** (`testFederalGcwr80000Limit`); C11 suite expanded to **8 / 8** (compiled cleanly with `gcc -std=c11 -Wall -Wextra -Werror -O2`).

## [1.1.2] - 2026-12-23
### Added & Improved
- **Dealer Catalog (`data/dealer_catalog.json`)**: Added **2018 Wabash DuraPlate (53 ft Dry Van)** (`TRL-WAB-DURA-2018-53-DV`) with specs schema aligned 1-to-1 with Utility 4000D-X (`Verified / Estimated` provenance, collected `2026-12-23`). Removed `model_note` from the Utility 4000D-X card.
- **Dealer UI (`frontend/js/views/dealerView.js`)**: Wrapped model specifications and provenance links inside a native collapsible `<details>` dropdown (`View Specifications`, collapsed by default). Keeps vehicle name, category/confidence badges, and `Acquire to HQ` button visible; expanded view keeps the existing table format.
- **Tests**: Added `testDealerCatalogWabashEntry` in `tests/test_js_suite.mjs` (14 / 14 passing).

## [1.1.1] - 2026-12-22
### Improved
- **Joint Tractor + Trailer Selection (`engineService.js`)**: `buildPdpCandidate` now evaluates combined `(Bobtail: tractor → trailer) + (Empty: trailer → origin) + (Loaded: origin → destination)` distance across feasible `(tractor, trailer)` pairs when opening a new route, instead of picking a trailer by trailer-to-origin distance alone. Prefers idle tractors before reusing already-assigned ones.
- **Tests**: Added `testJointTractorTrailerSelection` in `tests/test_js_suite.mjs` (13 / 13 passing).

## [1.1.0] - 2026-12-22
### Added & Improved
- **Multi-Stop LTL Consolidation (`engineService.js`)**: Same-origin, different-destination orders can now be consolidated onto a single compatible trailer (comparing split runs vs. optimal drop-off sequences).
- **Mid-Route Pickup & Delivery — PDP (`engineService.js`)**: Supports en-route pickups while partially loaded (`LA → FRS (Pickup) → SF`) and unload-then-load at the same terminal to free capacity (`LA → FRS (Drop A, Pickup B) → SF`), enforcing real-time weight, volume, and pallet limits on every leg.
- **Trailer Reuse (`Reserved`) & Empty Repositioning (`Empty`)**: Evaluates both reserving an inbound trailer from a preceding planned delivery and pulling an empty compatible trailer from another terminal, picking the highest-profit feasible plan.
- **Explicit Per-Move Trip Rows & UI Labels (`operationsView.js`)**: Displays `Bobtail`, `Empty`, `Pick:`, `Drop:`, `Multi-Stop`, `PDP`, and `Reserved` tags; removed the `(Every X → Y Move = 1 Leg)` suffix from the **Dispatched Trips** heading.
- **Tests**: Added `testMultiStopConsolidationBeatsSplit`, `testEmptyTrailerRepositioningTwoLegs`, `testInboundTrailerReservationReuse`, `testPdpEnRoutePickupWhilePartiallyLoaded`, and `testPdpDropThenPickupFreesSpace` in `tests/test_js_suite.mjs` (12 / 12 passing).

## [1.0.2] - 2026-12-22
### Fixed & Improved
- Split tractor Bobtail deadhead into explicit standalone rows and fixed negative currency formatting (`-$491.75`).

## [1.0.1] - 2026-12-21
### Fixed & Improved
- Added **Delete** button for Open freight orders; moved editable **Unit #** (`Save #`) to Fleet and removed it from Dealer.

## [1.0.0] - 2026-12-21
### Added
- Independent standalone `Trucking-Simulator-V1.0` project structure with Settings, Dealer, Fleet, Operations, pure C11 core, SQLite migrations, verified California 5-terminal highway matrix, offline Lower 48 GeoJSON map, and backup/restore.
