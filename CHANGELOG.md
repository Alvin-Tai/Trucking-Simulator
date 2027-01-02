# Changelog

## V7.4.5 (2027-01-02)
- **Time-Dependent Predictive ETA (`trafficService.js`, `roadGraphService.js`)**:
  - Exported `getPredictedSpeedMultiplier(edge, arrivalSimTimeMin)` reusing Caltrans-calibrated diurnal bell curves, day-of-week, holiday, and tidal flow bias.
  - Added `RoadGraphService.estimatePathMinutesPredictive()`: near-term segments (`< 60 min` from `nowSim`) use live edge speeds; far-term segments blend into predicted diurnal speed at the truck's estimated arrival time (keeping active roadwork/weather multipliers).
- **HOS- & Gate-Queue-Aware Load Board Deadlines (`loadBoardService.js`)**:
  - `computeLoadMinPhysicalMin()` now includes `30m Break` (drive `> 8h`), `10h Off-Duty` (drive `> 11h` or total shift `> 14h`), and expected gate queue (`+30m` per port `LB`/`OAK`, `+10m` per inland hub).
- **Missed Pickup Window Warning & Configurable Penalty (`default_settings.json`, `migrations.js`, `settingsView.js`, `storeRepo.js`, `operationsView.js`)**:
  - Added `missed_pickup_penalty_usd_per_order: 200` (US broker TONU / missed pickup appt median ~$200, range $150–$300) editable in **Settings**.
  - Enforced in `storeRepo.startDispatch()` when `load_start_min > pickup_window_end_min`, recording `missed_pickup_orders`, deducting penalty from profit, and showing a warning banner in Operations.
- **Verification**: `65/65 PASS` (`node tests/test_js_suite.mjs`), `node --check` clean on all modified modules.

## V7.4.4 (2027-01-02)
- **Fixed `Scheduled` Late-Promotion `delayShift` Bug (`storeRepo.js`)**:
  - Shifted `post_trip_start_min`, `post_trip_end_min`, and nested `hos_rest_stops` (`start_min`, `end_min`) on `plan.trips` during late promotion, eliminating the bug where a delayed tractor falsely displayed `Done / 100%` while its order had not started loading yet.
- **Disambiguated Order Pre-Load Status (`clockService.js`)**:
  - `getOrderLiveState()` now displays **`Waiting for Pickup`** for active (`In Progress`) plans before `load_start_min`, reserving **`Scheduled`** strictly for unstarted plans.
- **4-Point Pickup & Delivery Time Windows (`loadBoardService.js`, `opsLoadBoardPanel.js`, `operationsView.js`)**:
  - Load Board automatically generates `[earliest_pickup_min, pickup_window_end_min]` and `[delivery_earliest_min, delivery_due_min]` with `appointment_type` (`Appt` 1–2h for Reefer & marine ports `LB`/`OAK`; `FCFS` 2–4h pickup / 2–6h delivery for inland dry/bulk), aligned to open terminal gates.
  - Manual **Create Order** now lets players pick all 4 timestamps (`Pickup Start`, `Pickup End`, `Delivery Start`, `Delivery End`) with range validation.
- **Verification**: `64/64 PASS` (`node tests/test_js_suite.mjs`), `node --check` clean on all modified modules.

## V7.4.3 (2027-01-02)
- **FMCSA HOS Realism Upgrades (49 CFR § 395, excl. Sleeper Berth Split & PC/YM)**:
  - **8-Day Rolling Cycle Recap (`rollDriverCycleDays`, `hos_last_cycle_day`)**: Automatically rolls `hos_cycle_days` right past midnight so old work hours drop off on day 8 instead of accumulating forever.
  - **30-Minute Break via Any Consecutive Non-Driving (`49 CFR § 395.3(a)(3)(ii)`)**: Loading, unloading, gate queues, and `post-trip` lasting `>= 30 min` reset `hos_since_break_min` to `0`.
  - **14h Window & Post-Drive On-Duty (`onDutyAfterDriveMin`)**: Unloading, `dest_gate_queue_min`, and `post-trip` consume the 14h window and 70h/8d cycle accurately; Arrival Queue Snapshot locking moved ahead of HOS calculation in `storeRepo.startDispatch()`.
  - **Adverse Driving Conditions Exception (`49 CFR § 395.1(b)(1)`)**: `routeHasAdverseConditions()` enables `+2h` driving (`13h`) and `+2h` window (`16h`) on severe weather/incident routes while strictly keeping the 30m break and 70h/8d cycle.
  - **Highway-Path Rest Area Lookup & Terminal Proximity**: `buildAbsoluteRestStopsForLeg()` / `planHosRestStopsForLeg()` now interpolate along `roadGraph` actual route geometry (`routePath`) and snap rest stops to `Terminal <dest>` when within `20 min` or `>= 92%` of destination.
- **Verification**: `63/63 PASS` (`node tests/test_js_suite.mjs`), `node --check` clean on all modified modules.

## V7.4.2 (2027-01-02)
- **Dynamic Terminal Gate Queue & Operating Hours (`terminalGateService.js`, `app.js`, `loadBoardService.js`, `opsMapLayer.js`)**:
  - Synced every `10` sim minutes alongside live traffic (`TERMINAL_QUEUE_TICK_MINUTES = 10`) with physical inertia (`EMA + ±10 min` max step per tick).
  - Separated street/gate queue wait (`queue_wait_min`) from inside-terminal check-in/dock operations (`base_dock_minutes + minutes_per_pallet`) to prevent double counting.
  - Real CA profiles: Marine Ports (`LB`, `OAK`) run dual-shift gates (`Day 07:00–17:00 · Night 18:00–03:00`, shift change `17:00–18:00`, closed `03:00–07:00`); Inland Hubs (`LA`, `SD`, `SF`, `SAC`, `STK`, `FRS`) run `24/7`.
  - Load Board snaps generated pickup and delivery windows to open gate hours via `snapMinToOpenGate()`.
  - Map terminal marker popups now display operating hours, live gate status (`Open` / `Shift Change (Closed)` / `Closed`), and current queue wait (`~XX min`).
- **Arrival Queue Snapshot Locking (`engine/timing.js`, `storeRepo.js`)**:
  - Locked `origin_gate_queue_min` and `dest_gate_queue_min` on new loaded trips at dispatch commit time (reusing `had_unload_check_in` dedup at the same terminal) so subsequent 10-min ticks never mutate in-progress trips or cause progress jumps.
- **Terminal-to-Highway Connector Fixes & Labels (`roadGraphService.js`, `opsActivePanel.js`)**:
  - Added missing `end_connector` interpolation (`CONN_END_${dest}`) in `getPositionAlongPath()`.
  - Added directional labels (`Local Access (Exiting ...)` / `Approaching Terminal (...)`) and coupled connector speeds with adjacent highway congestion and destination gate queue wait.
- **Hidden Bug Fixes (`driverService.js`, `fleetView.js`, `scheduleService.js`)**:
  - Blocked `dismissDriver()` and `unbindOtrDriver()` on both backend and UI when `reserved_windows` is non-empty even if `status === 'Available'`, and synced button `disabled` states during 1s live refresh in `fleetView.js`.
  - Fixed `evaluateFillInLoad()` passing `default_avg_speed_mph` instead of `avg_speed_mph` to `computeLoadMinPhysicalMin()`.
- **Verification**: `62/62 PASS` (`node tests/test_js_suite.mjs`), `node --check` clean on all modified modules.

## V7.4.1 (2027-01-01)
- **Sync `tractor_schedules`, `order_schedules`, and `post_trip_*` with HOS Rest Stops (`storeRepo.js`)**: Fixed the mismatch where a Sleeper resting in transit (e.g., `10h Off-Duty` between `FRS → SF`) shifted `plan.end_at_min` while `By Order` (`Delivered 100%`), `By Tractor` (`100% Completed`), and `Fleet` (`Done · PLN-0050`) still read unshifted timestamps. Same sync applied on `Delayed Start` promotion.
- **Match Reserved Plan `45 mph` Effective Speed & Empty-Reposition Replacement (`scheduleService.js`, `storeRepo.js`)**:
  - Updated Fill-In load ETA estimation speed to **`45 mph`** (`FILL_IN_EST_AVG_SPEED_MPH = 45`) reflecting realistic California truck effective speed.
  - Stored `first_loaded_start_min` on `reserved_windows`; `storeRepo.startDispatch()` now allows a player-chosen Fill-In trip to replace a `Scheduled` plan's leading empty reposition window when ending within **`100 mi`** of `first_loaded_origin` and finishing **`>= 30m`** before `first_loaded_start_min` (fixing false `reserved schedule conflict` blocks).
- **Version Bump**: `?v=7.4.1` in `frontend/index.html` and `frontend/js/workers/dispatch-worker.js`, `7.4.1` in `package.json`. UI badge remains **`V7`**.

## V7.4.0 (2027-01-01)
- **Regional Fill-In Load Matching (`scheduleService.js`, `storeRepo.js`, `opsLoadBoardPanel.js`, `operationsView.js`)**:
  - Player-driven **Match Reserved Plan** filter (`#lbFilterMatchPlan`) on the Load Board (never auto-accepts or auto-dispatches).
  - Fixed **`100 mi` deadhead radius** (`FILL_IN_MAX_DEADHEAD_MI = 100`) and **`30 min` turnaround buffer** (`FILL_IN_BUFFER_MIN = 30`). For a `SAC` reservation, `SAC (0 mi)`, `STK (48.0 mi)`, `OAK (81.1 mi)`, and `SF (93.3 mi)` all qualify while `FRS (169.6 mi)` is excluded.
  - Displays green deadhead-savings & slack badge directly on each matching Load Board row (`DH 48 mi → SAC (saves 332 mi) · Slack ...`).
  - Relaxed `storeRepo.startDispatch()` geographic continuity guard to allow fill-in trips ending within `100 mi` of the reservation's `first_loaded_origin` / `origin_terminal` when `opts.routing` is supplied.
- **Tests (`tests/test_js_suite.mjs`)**: Added `testV740FillInLoadMatching` (**`61/61 PASS`**).
- **Version Bump**: `?v=7.4.0` in `frontend/index.html` and `frontend/js/workers/dispatch-worker.js`, `7.4.0` in `package.json`. UI badge remains **`V7`**.

## V7.3.4 (2027-01-01)
- **Just-in-Time Empty Reposition Back-Scheduling (`timing.js`, `storeRepo.js`)**: Added `applyJitRepositionBackschedule()` so leading `Empty`/`Bobtail` reposition legs ahead of a future loaded pickup (e.g., `LA → SAC` ahead of a `+16h` SAC pickup) shift forward to arrive `30m` before loading begins instead of leaving immediately and waiting 9+ hours idle.
- **`Delayed Start` Timestamp Shift & Dynamic Blocker Reason (`storeRepo.js`, `opsActivePanel.js`)**: When a delayed `Scheduled` plan finally promotes to `In Progress`, all plan/trip/order-ETA timestamps shift forward by the actual delay (no time teleportation). Records exact blocking resource/status (`Waiting: TRK-001 (In Maintenance)`) and unifies `badge-bad` → `badge-danger`.
- **Geographic Continuity Guard (`storeRepo.js`)**: Fill-in trips completing ahead of a reserved window must end at either the reservation's `origin_terminal` or `first_loaded_origin`, preventing physical teleportation across terminals.
- **Tests (`tests/test_js_suite.mjs`)**: Added `testV734JitAndScheduleFixes` (**`60/60 PASS`**).
- **Version Bump**: `?v=7.3.4` in `frontend/index.html` and `frontend/js/workers/dispatch-worker.js`, `7.3.4` in `package.json`. UI badge remains **`V7`**.

## V7.3.3 (2026-12-31)
- **Fix `Scheduled` Status Overwrite & Early Pre-Trip (`storeRepo.js`, `opsActivePanel.js`)**:
  - Moved `...anchored` before explicit `status`/`start_at_min` fields in `storeRepo.startDispatch()` so `anchored.status` no longer overwrites `'Scheduled'` (which previously caused `Scheduled` dispatches to render without their badge and immediately fall into `Pre-Trip Check`).
  - For future `Scheduled` dispatches, aligned `pre_trip_start_min` / `pre_trip_end_min` right before actual `load_start_min` instead of `sim_time_min` (now), matching real-world operations where drivers inspect shortly before departure rather than 16h early.
  - Added `Scheduled` phase display guard in `opsActivePanel.js`.
- **Version Bump**: `?v=7.3.3` in `frontend/index.html` and `frontend/js/workers/dispatch-worker.js`, `7.3.3` in `package.json`. UI badge remains **`V7`**.

## V7.3.2 (2026-12-31)
- **Sim-Time FMCSA Pre-Trip Deduplication (`timing.js`, `storeRepo.js`)**: Implemented `resolveRequiredPreTripMin()` strictly anchored to `sim_time_min` (49 CFR §396.11/§396.13):
  - Same driver + same sim calendar day + `<10h` since last pre-trip + same trailer → **`0m`** (skip duplicate full pre-trip).
  - Same driver + same sim calendar day + `<10h` + swapped trailer → **`5m`** trailer coupling/walk-around check.
  - First run ever, new sim calendar day, `>=10h` off-duty gap, or different driver → full **`pre_trip_minutes` (`15m`)**.
  - Stamped `last_pre_trip_sim_min`, `last_pre_trip_abs_day`, `last_pre_trip_driver_id`, and `last_pre_trip_trailer_id` on tractors in `storeRepo.js` upon immediate start and `Scheduled → In Progress` promotion.
- **Tests (`tests/test_js_suite.mjs`)**: Added `testV732SimTimePreTripDedupe` (**`59/59 PASS`**).
- **Version Bump**: `?v=7.3.2` in `frontend/index.html` and `frontend/js/workers/dispatch-worker.js`, `7.3.2` in `package.json`. UI badge remains **`V7`**.

## V7.3.1 (2026-12-31)
- **Fix Stale Pre-Lock Prompt & Banner (`operationsView.js`)**: Updated the legacy `farOrders` confirmation dialog and post-start success banner to reflect Option B `reserved_windows` scheduling (`Scheduled` plans only reserve the future time window and keep assigned tractor(s), trailer(s), and driver(s) `Available` until 15m before start).
- **Version Bump**: `?v=7.3.1` in `frontend/index.html` and `frontend/js/workers/dispatch-worker.js`, `7.3.1` in `package.json`. UI badge remains **`V7`**.

## V7.3.0 (2026-12-31)
- **Option B — TMS `reserved_windows` Timeline Schedule (`scheduleService.js`, `storeRepo.js`)**: Future-pickup dispatches starting beyond `sim_time_min + 15m` are saved as `Scheduled` and reserve `[start_min, end_min]` windows on tractors, trailers, and drivers while keeping them `Available` for non-conflicting fill-in runs. Added `15m` turnaround conflict validation, automatic promotion (`Scheduled` → `In Progress`) when the pre-trip window arrives (or `Delayed Start` if delayed by a prior trip), and cleanup on cancel.
- **Realistic Tiered Load Board (`loadBoardService.js`, `opsLoadBoardPanel.js`, `operationsView.js`)**: Expanded Load Board pool from `17–21` to **`35–45`** loads with a front-loaded 3-tier `0–18h` pickup horizon (`0–3h` `40%` / TTL `20–90m`, `3–8h` `35%` / TTL `45–120m`, `8–18h` `25%` / TTL `90–240m`). Added `#lbFilterWindow` quick filter (`All` / `0–3h` / `3–8h` / `8–18h`) and `Scheduled` / `Delayed Start` badges with countdowns in `opsActivePanel.js`.
- **Tests (`tests/test_js_suite.mjs`)**: Updated `testV480LoadBoardAndCommodities` bounds to `18h` / `20–240m` TTL and added `testV730ReservedWindowsAndTieredLoadBoard` (**`58/58 PASS`**).
- **Version Bump**: `?v=7.3.0` in `frontend/index.html` and `frontend/js/workers/dispatch-worker.js`, `7.3.0` in `package.json`. UI badge remains **`V7`**.

## V7.2.5 (2026-12-31)
- **30-Minute Road-Graph Weather Sync (`weatherService.js`, `app.js`)**: Changed `WEATHER_TICK_MINUTES` from `60` to `30` (matching real highway RWIS stations) and wired `app.js` to reuse `WEATHER_TICK_MINUTES` instead of hardcoded `/ 60`.
- **Startup Clock Path Fix (`app.js`)**: Fixed stale `ctx.repo.state.sim_time_min` reference on initial weather sync to read `ctx.repo.state.sim_clock?.sim_time_min ?? ctx.repo.state.sim_time_min ?? 0`.
- **Version Bump**: `?v=7.2.5` in `frontend/index.html` and `frontend/js/workers/dispatch-worker.js`, `7.2.5` in `package.json`. UI badge remains **`V7`**.

## V7.2.4 (2026-12-31)
- **Weather Tab Split Layout (`weatherView.js`, `styles.css`)**: Switched the Weather tab from stacked top/bottom layout to a responsive side-by-side grid (map on the left at `520px` height, selected region's current weather & 3-day forecast card on the right; automatically stacks on viewports `<= 900px`).
- **Version Bump**: `?v=7.2.4` in `frontend/index.html` (`styles.css` & `app.js`) and `frontend/js/workers/dispatch-worker.js`, `7.2.4` in `package.json`. UI badge remains **`V7`**.

## V7.2.3 (2026-12-31)
- **Weather Map Center-Anchored Chip Placement (`weatherView.js`)**: Constrained chip nudging to a tight bounded radius (`±14px` horizontal / `±12px` vertical) around each region's true centroid and switched from strict zero-overlap search to minimum `(overlap_area + distance_penalty)` scoring, preventing coastal chips (e.g., `bay_area`) from flying out over the ocean.
- **Road Graph Weather Alignment Verification**: Verified `applyWeatherToRoadGraph()` uses single-source-of-truth `getRegionForCoord()` directly against the new V7.2.2 seamless Voronoi polygons (`1,050 / 1,076` directed edges hit polygons directly; remaining `26` border/coastal edges fall back cleanly to nearest region center).
- **Version Bump**: `?v=7.2.3` in `frontend/index.html` and `frontend/js/workers/dispatch-worker.js`, `7.2.3` in `package.json`. UI badge remains **`V7`**.

## V7.2.2 (2026-12-31)
- **Weather Map Seamless California Partition (`weatherService.js`)**: Replaced overlapping rectangular sub-region overlays with 16 mutually exclusive Voronoi climate zones clipped to the real mainland California boundary from `data/us_lower48.geojson` (`100%` coverage, `0.00%` pairwise overlap, all 16 `center` anchors strictly inside their own polygons; `LA`/`LB`/`SD` stay in `socal_coast`, `SF`/`OAK` in `bay_area`, `STK` in `san_joaquin_north`, `SAC` in `sac_valley`, `FRS` in `san_joaquin`, `Ontario`/`Riverside` in `inland_empire`, `Banning Pass` in `cajon_banning`, `Tejon`/`Grapevine` in `grapevine_tehachapi`, `Altamont Pass` in `east_bay_altamont`, `Mt. Shasta` in `shasta_siskiyou`).
- **Weather Map Zoom-Tiered Chips & Collision Avoidance (`weatherView.js`)**: At `zoom <= 6`, compact mountain-pass/sub-basin zones collapse to minimal 10px interactive dots unless selected or under a `high`/`severe` alert; at `zoom >= 7`, all 16 temperature chips render. Added greedy screen-space pixel collision avoidance (`latLngToContainerPoint` nudging) so visible temperature chips never overlap.
- **Version Bump**: `?v=7.2.2` in `frontend/index.html` and `frontend/js/workers/dispatch-worker.js`, `7.2.2` in `package.json`. UI badge remains **`V7`**.

## V7.2.1 (2026-12-31)
- **Real Daily Seasonal Freight Corridors (`loadBoardService.js`)**: Replaced the 60-minute unweighted rotation with a **1 real calendar day (`1440 min`)** anchor driven by **`getSeasonalCorridorWeights(monthNumber, holidayCtx)`** (May–Oct Central Valley harvest boosts `i5_sb` & `bay_valley`; Aug–Nov port import peak & Holiday Surge boost `i5_nb` & `socal_port`; Jan–Feb post-holiday lull eases `i5_nb`).
- **`Fastest Time` On-Time Priority (`optimizer.js`)**: `compareFastestTime()` now compares **`late_order_count`** before `makespan_min`, preventing the solver from recommending a high-deadhead late dispatch solely to shave total parallel completion time.

## V7.2.0 (2026-12-31)
- **Corridor-Weighted Load Board (`loadBoardService.js`)**: Rotates **2 active California freight wave corridors** every 60 minutes (`i5_nb`, `i5_sb`, `socal_port`, `bay_valley`), routing **~70%** of loads along active corridors (strictly honoring commodity `origin_terminals` / `dest_terminals`) while keeping **~30%** statewide variety for Multi-Stop / PDP consolidation.
- **Realistic LTL Pricing (`loadBoardService.js`)**: Applied standard US trucking **`LTL_RATE_MULTIPLIER = 1.85×`** linehaul premium and **`LTL_MIN_CHARGE_USD = $185`** regional minimum charge (**`FTL` / `Tanker` / `Grain`** rates untouched), plus realistic `LTL` multi-stop buffers (`2–5h` short-haul / `4–10h` long-haul).
- **Tests**: Added `testV720CorridorWavesAndLtlPricing`; `node tests/test_js_suite.mjs` **57/57 PASS**.

## V7.1.1 (2026-12-31)
- **Top-Level Tab Rename**: Renamed top nav tab **`Drivers`** → **`Recruiting`** (`index.html`, `fleetView.js` hint) to avoid confusion with **`Fleet → Drivers`**.
- **Unified Traffic Status**: Updated `roadGraphService.describeEdgePosition()` to reuse `trafficService.getEffectiveEdgeSpeedInfo()` so **`Active Dispatches → By Tractor`** and the map/popups always share the exact same traffic label (**`Free Flow` / `Slow` / `Congested` / `Closed`**) and speed calculation.
- **Calendar & Weather Today Sync Fix**: Fixed `weatherView.js`, `calendarView.js`, and `app.js` reading `state.sim_time_min` instead of `state.sim_clock.sim_time_min`, which had locked both views to **`Mon, Jan 1`**.
- **Rendered Lane Marker Alignment**: Recorded exact offset polylines (`renderedLaneCoordsByEdge`) in `opsMapLayer.js` and kept the longest segment per `edge_id` so **traffic cones**, **circular full-closure icons**, and **red incident triangles** snap directly onto the rendered directional highway lane.

## V7.1.0 (2026-12-31)
- **Real In-Transit Legal Rest Stops (`ca_rest_areas.json`)**:
  - Added `buildAbsoluteRestStopsForLeg()` and `getLiveDriverHosAt()` in `hosService.js`.
  - `storeRepo.startDispatch()` now accepts `{ roadGraph, terminals }`, schedules real mandatory in-transit rest stops (`30m Break`, `10h Off-Duty`, `34h Restart`) along chained legs, shifts leg/order ETAs and `makespan_min` / `end_at_min` accordingly, and stamps `trip.hos_rest_stops` + `trip.hos_end_snapshot` so `settleCompletedDispatches()` applies exact post-trip HOS state without double counting.
  - `Active Dispatches` (`opsActivePanel.js`) displays live `Resting (reason)` / exact highway rest area / `Until ...` during in-transit rest stops.
- **Live 1-Second HOS Updates (`Fleet → Drivers`)**: Extended `updateFleetLiveCells()` in `fleetView.js` to refresh each driver's `Status` badge (with remaining rest countdown) and `11h / 14h / Break / 70h-8d` clocks every second alongside the global simulation clock.
- **Bug Fix**: Fixed early-break guard in `getLiveDriverHosAt()` that would otherwise double-count active driving minutes before an upcoming rest stop.
- **Tests**: Added `testV710InTransitRestStopsAndLiveHos`; `node tests/test_js_suite.mjs` **56/56 PASS**.

## V7.0.2 (2026-12-31)
- **Driver Name Lexicon & Realistic Gender Weighting (`frontend/js/data/driverNames.js`)**: Replaced the small 24×24 name pool with 80 male + 80 female first names and 120 last names (19,200+ California-diverse combinations), realistic **88% Male / 12% Female** weighting, and active-roster/board deduplication.
- **Custom Driver Employee Codes (`DRV-01`)**: Hired drivers receive sequential default codes (`DRV-01`, etc.) editable inline in **`Fleet → Drivers`** with uniqueness validation; recruiting candidates show **no** employee code; all dispatch views (`By Driver` tables and `Active Dispatches` `Driver` column) display **driver code only**.
- **Fluctuating Recruiting Pool**: `Hire Drivers` board now fluctuates between **`5–8` candidates** per 30-minute refresh (mirroring Load Board).
- **Drivers Tab Cleanup**: Removed summary KPI badge pills (`Total / Local / OTR / Available`) from the top of the **`Drivers`** recruiting view.
- **Bug Fixes**:
  - Wired missing **`By Driver`** table (`renderByDriverTableHtml`) into **Freight Dispatch** `renderPlanPanel()` (`operationsView.js`) and removed unused board imports.
  - Added **`syncDriverRestResets()`** called inside `settleCompletedDispatches()` (before early return) so drivers automatically reset `11h/14h/8h` after `10h Off-Duty` and `70h/8d` after `34h Restart` and return to `Available`.
  - Synced `total_estimated_profit_usd` in `storeRepo.startDispatch()` when individual `driver_cpm` changes `total_driver_cost_usd`.
  - Updated `opsActivePanel.js` to match the **active leg at `simTime`** for slip-seat multi-leg dispatches and display live `driver_code`.
  - Fixed stale `Operations → Hire Drivers` text in `fleetView.js` and stale `Trucking Simulator V5` startup error in `app.js`.
- **Docs & Release**: Rewrote `README.md` covering all 9 top-level tabs and V7.0.2 capabilities; bumped `package.json`, `index.html`, and `dispatch-worker.js` to `7.0.2`.
- **Tests**: `node --check` passed on all 11 modified/new JS modules; `node tests/test_js_suite.mjs` **55/55 PASS**.

All notable changes to **Trucking Simulator** are documented here.

## [7.0.1] - 2026-12-30
- **新增第 10 个主板块 `Drivers`（紧挨 `Dealer` 右侧）**：创建 `frontend/js/views/driversView.js`，在 `index.html` 与 `app.js` 注册独立顶栏标签页 **`Drivers`** 承载每 `30` 分钟刷新的 `Hire Drivers` 招募池，并从 `operationsView.js` 移除原内嵌卡片。
- **修复“无人驾驶”并打通司机全生命周期（`storeRepo.js`）**：
  - `startDispatch()` 在修改任何状态**前**校验并分配同枢纽可用司机（支持 `Local` Day Cab 换班共开与 `OTR` 固定绑车），无司机直接报错拦截；将 `driver_id`、`driver_name`、`driver_type`、`driver_cpm` 写入每段 `trip`，**按实际开车司机自己的 `driver_cpm × 里程` 精确结算司机工资并重算总成本**，并将司机状态设为 `Driving`。
  - `cancelActiveDispatch()` 同步释放司机回 `Available`。
  - `settleCompletedDispatches()` 同步释放司机、迁移 `driver.current_terminal` 至实际终点、按真实驾驶/值勤时长扣除 `11h / 14h / Break / 70h-8d` 时钟；达上限时自动切入 **`Resting`**（`10h Off-Duty` 或 `34h Restart`）。
- **强制启用 HOS & 清理全局 CPM**：`migrations.js` 与 `storeRepo.js` 锁定 `enable_hos = true`（不可关闭）；`settingsView.js` 移除全局 `Driver Cost Per Mile` 输入框。
- **`Active Dispatches` 增强（`opsActivePanel.js`）**：`By Tractor` 表新增 **`Driver`** 列显示当前驾驶司机与类型；休息状态改为严格按 `trip.driver_id` 查找（同时兼容 `Local` 与 `OTR`）。
- **移除 `opsRepositionPanel.js` 冗余后置拦截**（现由 `storeRepo.startDispatch()` 严格前置校验）。
- **全面同步过期版本号与徽章**：顶栏徽章与 `<title>` 由 `V5` 升级为 **`V7`**；`package.json` 升至 **`7.0.1`**；`dispatch-worker.js` 引用更新为 `?v=7.0.1`；`frontend/index.html`、`README.md`、`CHANGELOG.md`、`project-docs/` 同步至 **`V7.0.1`**。

## [7.0.0] - 2026-12-30
- **新增 `frontend/js/services/hosService.js`**：严格按真实 FMCSA Property-Carrying 法规（`49 CFR § 395`）实现绑定在“人”身上的 HOS 核心引擎：`11h` 驾驶 / `14h` 值勤窗口 / 满 `8h` 强制 `30m` 小休 / `10h` 连续重置 / **`70h / 8d` 周上限 + `34h Restart`**，以及 `Local` 专属 **`150 Air-Mile` 短途豁免**（`49 CFR § 395.1(e)(1)`）。
- **新增 `frontend/js/services/driverService.js`**：独立司机名册与每 `30` 分钟刷新的候选司机池（含 `home_terminal`、`type: Local / OTR`、经验、薪资）。强制 **无司机禁发车**、**仅限驾驶当前所在 `terminal` 车辆**、**`Local` 仅限 `Day Cab` 支持换班共开（Slip-Seating）**、**`OTR` 一人一车固定绑定（异常/维修/空闲时可手动解绑重绑）**。
- **`frontend/js/repositories/migrations.js`（`Schema v22`）**：新增 `drivers` 与 `driver_board`，升级旧存档时自动为现有每台牵引车配齐 1 名同枢纽初始司机（`Day Cab → Local`、`Sleeper → OTR` 绑定），避免开局锁死。
- **新增 `frontend/js/views/ops/opsDriverBoardPanel.js` & 接入 `operationsView.js` / `opsRepositionPanel.js`**：主页增加每 30 分钟刷新的 **`Hire Drivers`** 招募卡片；货运与 `Reposition` 调度预览新增以司机为主体的 **`By Driver`** 表格。
- **`frontend/js/views/fleetView.js`**：新增第 3 个子标签页 **`Drivers`**，集中查看司机状态、`Local`/`OTR`、家枢纽、绑定车辆（含 OTR 解绑/绑定/解雇）与实时 `11h / 14h / Break / 70h-8d` 时钟。
- **`frontend/js/views/ops/opsActivePanel.js`**：仅在 `Active Dispatches` 卡片中仿照在途路况格式显示 **`Resting (Reason)`** 与具体高速/休息站或枢纽位置及预计结束时间。
- **`frontend/js/app.js`、`frontend/index.html`、`tests/test_js_suite.mjs`、`README.md`、`CHANGELOG.md`、`project-docs/`**：升级至 **`V7.0.0`**（`js/app.js?v=7.0.0`，顶栏徽章保持 **`V5`**），新增 `testV700HosAndDriverRoster` 测试。

## [6.4.1] - 2026-12-30
- `frontend/js/views/ops/opsRepositionPanel.js`、`frontend/js/views/operationsView.js`: 修复 `V6.2.12` 拆分重构遗漏的 `formatDurationShort` 导入，解决手动调车点击 `Calculate Cost & Preview` 报错 `formatDurationShort is not defined` 及主调度面板相关提示隐患。
- `frontend/js/services/loadBoardService.js`: 移除 Load Board 上的 `Rate +XX%` / `Rate -XX%` 变化量徽章，仅保留 `Holiday Only`、`Holiday Surge`、`Peak Season`、`Seasonal` 等特性标签（单笔 `±10%` 现货随机波动与 `0.90x` 保底定价逻辑不变）。
- `frontend/index.html`、`README.md`、`CHANGELOG.md`、`project-docs/SESSION_HANDOFF.md`、`project-docs/TEST_REPORT.md`: 更新版本号至 **`6.4.1`**（顶栏徽章保持 **`V5`**）。

## [6.4.0] - 2026-12-30
- `frontend/js/services/weatherService.js`:
  - **加州微气候分区由 `10` 个细分为 `16` 个**（完整保留原有 10 个 region ID 与主要城市归属，零破坏）：新增 **`shasta_siskiyou`**（I-5 北端 Shasta/Siskiyou 山口）、**`east_bay_altamont`**（I-580 Altamont 强风山口）、**`san_joaquin_north`**（Stockton / Modesto / Merced）、**`grapevine_tehachapi`**（I-5 Tejon Pass / CA-58 Tehachapi 山口）、**`inland_empire`**（Ontario / Riverside / San Bernardino）与 **`cajon_banning`**（I-15 Cajon Pass / I-10 Banning 强风山口）。
  - **单一数据源点在多边形内判定（Point-in-Polygon）**：`getRegionForCoord(lat, lng)` 改为基于射线法直接读取 `CLIMATE_REGIONS[].polygon`（紧凑山口/子盆地优先匹配，边界外按最近中心兜底），彻底消除手写 `if/else` 边界与地图多边形错位的风险。
  - **片区锋面联动因子（`getSynopticFrontFactor`）**：按北/中/南加州三大气候扇区生成 6 小时确定性天气形势（`storm` 冷锋降雨雪 / `ridge` 高压晴暖 / 南加州秋冬 `santa_ana` 离岸强风 / `neutral`），相邻扇区软耦合，避免 16 区出现不自然的“马赛克”天气。
  - **暴雪封路资格同步扩展**：`isSevereClosureEligible()` 现覆盖 `I-5`、`CA-58` 与 `I-15` 等新增山口走廊。
- `tests/test_js_suite.mjs`: 更新 `testV610WeatherSystemAndPolish` 断言至 `16` 区并新增 6 个新分区及 `getSynopticFrontFactor` 确定性测试。
- `frontend/index.html`、`README.md`、`CHANGELOG.md`、`project-docs/SESSION_HANDOFF.md`、`project-docs/TEST_REPORT.md`: 更新版本号至 **`6.4.0`**（顶栏徽章保持 **`V5`**）。

## [6.3.0] - 2026-12-30
- `frontend/js/services/weatherService.js`: 按加州法定 **`55 mph`** 卡车最高限速重新标定 `WEATHER_DEFS` 的 `speedMult`（`breezy` `0.90 -> 0.96`、`light_rain` `0.90 -> 0.95`、`light_fog` `0.78 -> 0.90`、`heavy_rain` `0.75 -> 0.84`、`high_wind` `0.75 -> 0.82`、`tule_fog` `0.58 -> 0.60`、`snow` `0.60 -> 0.58`），消除轻雾/轻雨导致整片中央谷地无差别染黄的失真现象，同时保留浓雾（Tule Fog）与降雪防滑链的明显降速。
- `frontend/js/services/trafficService.js`:
  - 新增统一口径函数 `getEffectiveEdgeSpeedInfo(edge)`，集中计算叠加日常车流、施工、天气、事故后的有效车速、比例与状态分级；`getTrafficSummary(roadGraph)` 现复用同一函数（并新增 `emergencyClosed` 计数），确保图例数字与地图染色 1:1 严格一致。
  - 新增平滑连续时段曲线 `getPeakCurveFactor(simTimeMin)`，消除整点切换的阶跃跳变。
  - 潮汐拥堵偏置（`getTidalBias`）由写死的 `SB/WB` 改为按**指向最近加州核心都市圈**（`LA`/`LB`/`SD`/`SF`/`OAK`/`SAC`/`FRS`/`STK`）的向量夹角计算：早高峰进城加重、晚高峰出城加重。
  - 空间传播升级为**按同公路同方向向上游 2 跳衰减回堵**（`buildUpstreamSpillbackMap`），由瓶颈、施工、事故及拥堵路段向后排队，不再无差别散点扩散。
- `frontend/js/views/ops/opsMapLayer.js`: 复用 `getEffectiveEdgeSpeedInfo()` 与 `counts.emergencyClosed`，移除重复的有效车速比计算。
- `frontend/index.html`、`README.md`、`CHANGELOG.md`、`project-docs/SESSION_HANDOFF.md`、`project-docs/TEST_REPORT.md`: 更新版本号至 **`6.3.0`**（顶栏徽章保持 **`V5`**），同步修正 `README.md` 有向边数为 `1,076`。

## [6.2.12] - 2026-12-30
- `frontend/js/views/operationsView.js`: 手动调车（Equipment Repositioning）正式接入动态交通流——`#repoPreviewBtn` 现与货运规划一致，通过 `ctx.roadGraph.buildLiveTravelMinutesMap()` 注入 `live_travel_minutes_map`，并优先使用 `ctx.roadGraph.getDistance(a, b, { mode: 'time' })` 计算避开封路的实时路径；预览表 `Route Preview` 与 `Makespan` KPI 新增实时驾驶耗时及相对静态均速的拥堵差值提示（`+XXm traffic` / `faster` / `live`）。
- `frontend/index.html`、`CHANGELOG.md`: 更新版本号至 `6.2.12`。
### Refactored (Structure & Render Optimization)
- `frontend/js/app.js`: 移除 `runSkipAdvance()` 无结单分支下的冗余 `renderOperationsView()` 全量重绘；`syncClockUi()` 跨天时同步刷新顶栏季节徽章与 NTDAW 横幅；`ctx.renderAll()` 改为仅重绘当前激活 Tab 并对未激活 Tab 做按需懒渲染。
- `frontend/js/repositories/storeRepo.js` -> `frontend/js/repositories/migrations.js`: 抽离 21 个版本的 Schema 迁移与字段回填逻辑为 `migrateStateIfNeeded()`。
- `frontend/js/services/engineService.js` -> `frontend/js/services/engine/{costRules,pdpSolver,timing,optimizer}.js`: 拆分为 4 个高内聚子模块，原 `engineService.js` 保留为统一导出入口，并同步更新 `frontend/js/workers/dispatch-worker.js` 引用为 `?v=6.2.12`。
- `frontend/js/views/operationsView.js` -> `frontend/js/views/ops/{opsShared,opsMapLayer,opsLoadBoardPanel,opsRepositionPanel,opsActivePanel}.js`: 将地图渲染、Load Board、Repositioning 与 Active Dispatches 拆分为独立子模块。

## [6.2.11] - 2026-12-30
- `frontend/js/views/operationsView.js`: 修复 `V6.2.10` 漏掉的情况——当旧版 `ca_render.json` 的 `edge_id` **本身存在于 `ca.json` 中**（如北加州 US-101 被预绑定到旧金山 `CA_US101_36_0_SB`）但实际距离超过 **10 mi** 时，`getMergedRenderChains()` 之前会直接跳过重映射。现改为同时校验当前 `edge_id` 的点线距离，只要缺失或超过 `10 mi` 就重新匹配到最近的真实边（超出 `10 mi` 则置 `null`）。
- `frontend/index.html`、`CHANGELOG.md`: 更新版本号至 `6.2.11`。

## [6.2.10] - 2026-12-30
- `data/roads/states/ca.json`: 正式补齐北加州 **US-101** 走廊（从旧金山 `CA_I80_SF_BRIDGE` 向北经 Golden Gate Bridge、San Rafael、Petaluma、Santa Rosa、Ukiah、Eureka、Crescent City 至俄勒冈边境 `BORDER_CA_OR_US101`），新增 **23 个节点 / 46 条双向边**（单向约 `359.66 mi`），全州路网规模更新至 **496 节点 / 1,076 有向边**。
- `frontend/js/views/operationsView.js`: `getMergedRenderChains()` 增加 **10 mi** 最近边吸附距离上限，防止未建图远端路段借用城区边的拥堵状态与属性（解决整条北加州 US-101 因旧金山 9.98 mi 城区边变红而连锁全红的 bug）。
- `frontend/index.html`、`README.md`、`CHANGELOG.md`: 更新版本号至 `6.2.10`。

## [6.2.9] - 2026-12-30
### Fixed
- `frontend/js/views/operationsView.js`: 修复事故/施工标志偏离道路的问题——标记现严格吸附在 `ca_render.json` 实际渲染折线上，且遇到重叠时沿**道路自身**（`35% / 65% / 22% / 78%`）滑动错开，不再横向推到路外。
- `frontend/js/services/incidentService.js`: 修正 `Severe Crash` 占比偏高的幸存者偏差（此前 `severe` 持续时间是 `minor` 的 6 倍，导致同屏严重事故过多）；下调 `severe` 比例至 **`1.5%`（恶劣天气 `3.5%`）**、时长 **`90–210 min`**，并限制全加州同时最多 **`1`** 起 `severe` 事故全封。
- `frontend/index.html`、`README.md`、`CHANGELOG.md`: 更新版本号至 `6.2.9`。

## [6.2.8] - 2026-12-30
### Fixed
- `frontend/js/views/operationsView.js`:
  - **修复 `Major Crash` 等严重减速仍显示 `Free Flow` 的矛盾**：`formatTrafficBadge()` 与 `mergeDirEdges()` 现根据叠加事故/施工/天气后的**实际有效车速比**判定状态与线段颜色（`<55%` 为 `Congested` 红色、`<85%` 为 `Slow` 黄色、其余 `Free Flow` 绿色）。
  - **图标防重叠偏移**：对施工锥筒、封路圆标与红色事故三角做邻近自动错开，避免重叠遮挡。
  - 图例 `Closed · Crash/Wx` 改为全称 **`Closed · Crash/Weather`**。
- `frontend/index.html`、`README.md`、`CHANGELOG.md`: 更新版本号至 `6.2.8`。

## [6.2.7] - 2026-12-30
### Fixed
- `frontend/js/services/trafficService.js` & `frontend/js/views/operationsView.js`: 修复 **`Severe Crash` / 极端天气封路** 路段在线路上仍显示绿色的 bug（`mergeDirEdges` 此前仅检查 `is_closed`，漏检 `incident_closed` 与 `weather_closed`）。
- 区分两种封路颜色：施工封路保持**深灰虚线（`#64748b`）**，严重事故与极端天气紧急封路改为**深红色虚线（`#991b1b`）**；图例栏同步区分 `Closed · Work` 与 `Closed · Crash/Wx`。
- `frontend/index.html`、`README.md`、`CHANGELOG.md`: 更新版本号至 `6.2.7`。

## [6.2.6] - 2026-12-30
### Added
- `frontend/index.html` & `frontend/js/app.js`: 顶栏新增 **`New Save`** 按钮；点击确认后自动按 `Export Backup` 同款格式导出旧存档（`*-before-new-save.json`），阻止 `beforeunload` 回写旧存档后清空 `localStorage` 并刷新进入全新存档。
- `frontend/index.html`、`README.md`、`CHANGELOG.md`: 更新版本号至 `6.2.6`。

## [6.2.5] - 2026-12-30
### Changed
- `core/include/trucking_core.h`、`core/src/cost.c`、`core/tests/test_core.c`: 将 C11 核心库从 `V4.7.0` 完整同步至 **`V6.2.4`** 规则（`Grain Hopper` 散装无托盘约束、综合有效车速、`12` 个月运价倍率与 `0.90x` 保底、Class 8 默认 PM 间隔、FHWA 天气事故风险概率、自动封路动作判定与 `05:00/15:00` 非对称昼夜温差曲线），`gcc -std=c11 -Wall -Wextra -O2 -lm` 零警告通过 **`17/17`** 项测试。
- `project-docs/`: 同步更新全部 **10 个**项目文档至 **`V6.2.4` / `Schema v21` / UI `V5`**（含 **128 种货物** `COMMODITIES_CATALOG.md`）。

## [6.2.4] - 2026-12-30
### Changed
- `frontend/js/services/weatherService.js`: 真实度全面校准：
  - **12 个月平滑气温插值**：消除 `2/28 → 3/1` 跨季骤升 `12–21°F` 的断层，并还原加州沿海（Bay Area / Central Coast / SoCal）9 月偏暖的 Indian Summer。
  - **非对称分钟级日温曲线**：最低点 `05:00`、最高点 **`15:00`**（升温 10h / 降温 14h）；阴雨/雾天改为缩小昼夜温差（夜间保温、午后降温），不再无差别扣减 `-7°F`。
  - **NOAA/WRCC 真实概率与时段偏置**：下调 `blizzard`（`14% → 4%`）、`tule_fog`（`20% → 9%`）、`flash_flood`（`2% → 0.4–0.5%`）、`north_interior` 降雪（`14% → 4%`）；浓雾集中在 `22:00–10:00`，沙漠雷暴/沙尘暴集中在 `13:00–20:00`。
  - **天气锋面持续性**：相邻 3 小时块增加确定性持续权重（约 `62%` 延续上一时段天气），避免 `Blizzard → Sunny → Blizzard` 跳变。
  - **真实天气预报误差**：72h 预报随提前量逐渐降低准确度（`Today` ~90% / `±2°F` → `Tomorrow` ~75% / `±4°F` → `+2d` ~58% / `±6°F`），误差只会偏移至相近天气类型，且当天内刷新保持稳定。
- `frontend/index.html`、`README.md`、`CHANGELOG.md`: 更新版本号至 `6.2.4`。

## [6.2.3] - 2026-12-30
### Fixed
- `frontend/js/views/operationsView.js`: 将 `hqTopPane` 的 `zIndex` 从 `800` 调整为 `680`（高于 `markersTopPane` `650` 上所有标记、锥筒、事故三角与枢纽，同时低于 Leaflet 默认 `popupPane` `700`），修复黄点 **HQ Terminal** 盖住地图弹窗的问题。
- `frontend/index.html`、`README.md`、`CHANGELOG.md`: 更新版本号至 `6.2.3`。

## [6.2.2] - 2026-12-30
### Fixed
- `frontend/js/views/operationsView.js`:
  - 保留 `zoom >= 12` 才拆双线的显示规则，同时修复根因：此前 `withinBounds` 越界判定会直接丢弃整条 `corridor`，导致 `US-101` 等 USDOT NHS 路段退回死代码分支（放大到最大仍是单线、无方向、且永远显示 `Free Flow · ~55 mph` 不动态变化）。现在改为始终关联真实 `corridor`（`withinBounds` 仅用于避免封路虚线溢出立交桥端点），让所有 USDOT NHS 路段都能在 `zoom >= 12` 自动拆出双向平行双线并实时更新路况。
  - 修复图例栏缺少 **Full Closure** 封路标志的问题，并为 `Closed` 虚线增加 `flex-shrink:0` 与更清晰深色边框。
- `frontend/index.html`、`README.md`、`CHANGELOG.md`: 更新版本号至 `6.2.2`。

## [6.2.1] - 2026-12-30
### Changed
- `frontend/js/views/operationsView.js`: 新增最高优先级 **`hqTopPane`（`zIndex: 800`）** 独立 SVG 图层，确保 **HQ Terminal** 始终位于所有标记、施工锥筒、事故三角与线路最上方，绝不被遮挡。
- `frontend/js/services/weatherService.js` & `frontend/js/views/operationsView.js`: 消除重名歧义——天气 `clear` 统一显示为 **`Sunny`**，交通 `clear` 统一显示为 **`Free Flow`**。
- `frontend/js/views/operationsView.js`: 将双线渲染升级为**全缩放级别常开（zoom-adaptive right-hand dual-line）**，包含未拆分的单向渲染兜底段也成对绘制双向并行线，底层路网拓扑与路由计算完全不变。
- `frontend/js/views/operationsView.js`: 在进行中订单 **`By Tractor`** 视图的实时状态栏新增当前路段天气显示（`Weather: ...`，不显示温度）。
- `data/default_settings.json`、`storeRepo.js`、`maintenanceView.js`、`settingsView.js`: 将默认保养里程/工时调整为美国 **Class 8 现实标准**（牵引车 PM `25,000 / 30,000 mi`、挂车 PM `30,000 / 40,000 mi`、冷柜 TRU `1,500 / 2,000 hrs`）。
- `README.md`、`frontend/index.html`、`CHANGELOG.md`: 全面补充完善 `README.md` 覆盖至 `V6.2.1` 全部功能，并更新版本号至 `6.2.1`。

## [6.2.0] - 2026-12-30
### Added
- `frontend/js/services/incidentService.js`: 新增天气联动的 **NPC 交通事故（SigAlert）** 引擎。基础事故率按 FHWA / NHTSA 现实高速暴露量校准（无人工放大，城市路段与早晚高峰按真实系数上浮，天气风险倍率 `1.0x–4.8x`），玩家车辆 **100% 免疫**（留待后续保险系统）。分级：`Minor`（72%，`0.78x`）、`Major`（22%，`0.45x` + 上游回堵）、`Severe`（6% / 恶劣天气 12%，单向全封 + 上游回堵）。
- **自动最优封路处理与一次性弹窗提醒**：在 `app.js` 每 15 分钟同步路网时自动检测在途车辆是否困在封路路段（`Trapped`）或前方遇到封路（对比绕行 ETA 与等待 ETA 自动选择 `Detouring` 或 `Holding`），每个 `(调度单, 车辆, 封路)` 仅触发一次非阻塞顶部提示条。
- `frontend/js/views/operationsView.js` & `frontend/js/services/roadGraphService.js`: 事故减速与全封直接接入 `getEdgeEffectiveSpeedMph()` 和 Dijkstra 路由；运营地图使用红色警示三角图标区分于施工橙色锥桶；`By Tractor` 视图按既有徽章风格显示状态（`Detouring` 与原 `Driving` 并排展示；`Holding` / `Trapped` 直接替换原 `Driving` 徽章位置）。
- `tests/test_js_suite.mjs`: 新增 `testV620IncidentsAndAutoClosureHandling` 回归测试。
- `frontend/index.html`、`README.md`、`CHANGELOG.md`: 更新版本号至 `6.2.0`。

## [6.1.4] - 2026-12-30
### Changed
- `frontend/js/services/weatherService.js`: 细分加州为 **10 个非重叠连续微气候区**（`north_coast`、`north_interior`、`sierra_north`、`bay_area`、`sac_valley`、`central_coast`、`san_joaquin`、`sierra_south`、`socal_coast`、`desert_passes`），与 `getRegionForCoord()` 一一对应并保持季节真实概率；调高雪/暴风雪/雾色值对比度（降雪 `#3b82f6`、暴风雪 `#4338ca`、浓雾 `#475569`），解决浅色 OSM 底图上 16°F 降雪像未上色的问题。
- `frontend/js/views/weatherView.js` & `frontend/css/styles.css`: 改为点击气候区多边形或温度标签高亮选中区域，并在下方仅显示该区域的单张 **Forecast Card**（保留无速度倍率的简洁风格）。
- `tests/test_js_suite.mjs`: 更新 10 个气候区断言，并补充天气影响路段有效车速、封路（0 mph）与 Dijkstra 路由 ETA 的回归验证。
- `frontend/index.html`、`README.md`、`CHANGELOG.md`: 更新版本号至 `6.1.4`。

## [6.1.3] - 2026-12-30
### Fixed
- `frontend/js/views/weatherView.js` & `frontend/js/services/weatherService.js`: 启用天气地图鼠标滚轮缩放（`scrollWheelZoom: true`，`minZoom: 5`、`maxZoom: 12`）；将 5 个重叠圆形改为无缝拼接的 **非重叠气候区多边形（`L.polygon`）** 覆盖全加州，与 `getRegionForCoord` 边界完全对齐；修复 `invalidateSize` 时重置用户缩放级别的问题。
- `frontend/index.html`、`README.md`、`CHANGELOG.md`: 更新版本号至 `6.1.3`。

## [6.1.2] - 2026-12-30
### Fixed
- `frontend/js/views/weatherView.js` & `frontend/js/app.js`: 修复切换到 `Weather` 标签页时 Leaflet 地图因隐藏容器 `0×0` 尺寸导致只加载左上角 1 块瓦片的问题（新增 `ResizeObserver` 与切换标签页 `invalidateSize(true)` 刷新），并微调相邻气候区温度标签位置避免重叠。
- `frontend/index.html`、`README.md`、`CHANGELOG.md`: 更新版本号至 `6.1.2`。

## [6.1.1] - 2026-12-30
### Changed
- `frontend/js/views/operationsView.js`: 路段弹窗第一行统一显示天气（去掉 `°F`）；移除运营地图天气圈叠加层；限制 `ca.json` 直线兜底仅用于未映射高速或 `SR-4` 西段缺口，消除 `I-80`（Tahoe）与 `SR-99`（Yuba City）悬空直线段。
- `frontend/js/views/weatherView.js`: 新增专用 **California Weather Map**（展示 5 大气候区天气圈、图标与 `°F` 气温标签）；移除速度倍率文字，保持界面简洁。
- `frontend/css/styles.css`、`frontend/index.html`、`README.md`、`CHANGELOG.md`: 补充天气地图样式并更新版本号至 `6.1.1`。

## [6.1.0] - 2026-12-30
### Added
- `frontend/js/services/weatherService.js`: 新增加州 5 大气候区（沿海湾区、中央谷地、内华达山脉、南加盆地、山口与沙漠）、季节匹配天气概率表、72 小时确定性预报（`°F`）及 10 mi 路段天气速度系数。
- `frontend/js/views/weatherView.js`: 新增 **Weather** 标签页，展示各区域当前天气、预警横幅、受影响干道及未来 3 天预报。
- `frontend/js/views/operationsView.js`: 地图叠加非交互半透明天气影响范围圈，路段弹窗显示当前天气、温度与速度影响。
### Changed
- `frontend/js/services/roadGraphService.js`: `getEdgeEffectiveSpeedMph` 接入 `weather_speed_mult` 与 `weather_closed`。
- `frontend/js/services/loadBoardService.js`: 运价浮动标签改为 `Rate -10%` / `Rate +18%`（颜色保持不变）。
- `frontend/js/views/calendarView.js`: 日历网格节日/活动徽章改为显示全称。
- `frontend/index.html`、`frontend/js/app.js`、`frontend/css/styles.css`、`README.md`、`CHANGELOG.md`: 更新版本号至 `6.1.0`（UI 主版本徽章保持 `V5`）。

## [6.0.2] - 2026-12-30
### Changed
- `frontend/js/views/calendarView.js`: 恢复月视图标题下方季节徽章旁的月度市场短文案（如 `Post-holiday lull`、`Slowest freight month`），继续隐藏 `Market baseline` 与具体倍率数字。
- `frontend/index.html`、`README.md`、`CHANGELOG.md`: 更新版本号至 `6.0.2`。

## [6.0.1] - 2026-12-30
### Changed
- `frontend/js/views/calendarView.js`: 日历改为周日（`Sun`）起列的美式排版；移除所有倍率与内部机制文字；翻页范围限制在今明两年；保留 `In-Season Produce` 列表；选中节日/活动时在徽章下方显示一句话介绍。
- `frontend/js/services/holidayService.js`: 新增 `eventType`（`holiday` / `event` / `observance`）区分节日、超级碗赛事与 NTDAW 行业周；`back_to_school` 设为 `calendarHidden: true`（后台隐性生效）；补充每个节日/活动的一句话英文简介。
- `frontend/css/styles.css`、`frontend/index.html`、`README.md`、`CHANGELOG.md`: 更新样式与版本号至 `6.0.1`。

## [6.0.0] - 2026-12-30
### Added
- `frontend/js/services/seasonService.js`: 四季与 12 个月份独立货运市场系数（`0.90x–1.18x`），全局运价保底 `0.90x`。
- `frontend/js/services/holidayService.js`: 20 个美国/加州货运节日节点（固定日期、星期规则、按年度周期确定性随机落位的春节与复活节、NTDAW 9 月第 2 周横幅彩蛋），支持节前 2 周刷货与春节后 2 周港口小淡季。
- `frontend/js/views/calendarView.js`: 新增 **Calendar** 月视图日历板块，支持翻月预览、今天高亮、节日详情弹窗与当月应季农产品列表。
- `docs/commodities_reference.md`: 新增简洁英文货物清单文档（共 `128` 种）。
### Changed
- `data/commodities.json`: 全量 Dry Van / Reefer 货物补齐 `load_class_options`（`LTL` / `FTL` / `LTL+FTL`），为加州农产品补充 `strict_seasonal` / `storage_seasonal` 产季标签，并新增 19 种节日与时令货物。
- `data/default_settings.json`: 上调基础默认运价（Dry Van `0.000115`、Grain `0.000125`、Reefer `0.000145`、Tanker `0.000155`）。
- `frontend/js/services/loadBoardService.js` & `frontend/js/services/trafficService.js`: 接入季节/产季/节日刷货权重、动态运价波动（`0.90x` 保底）、`LTL/FTL` 双模式与节日拥堵系数。
- `frontend/index.html`、`frontend/js/app.js`、`frontend/js/views/operationsView.js`、`frontend/css/styles.css`: 新增主页季节徽章、NTDAW 顶部横幅、Load Board 市场标签与 Calendar 标签页，版本升至 `?v=6.0.0`（UI 主版本徽章保持 `V5`）。

## [5.9.5] - 2026-12-30
### Added
- `scripts/build_roads_from_gis.py`: 新增 OpenStreetMap **Overpass API** 自动缺口补全（`RENDER_SOURCE_TAG = "usdot_nhs_render_v595"`）— 主干仍使用官方 USDOT NHS，仅对未出现在 NHS 中的 `ca.json` 缺口走廊（如 `SR-4` Brentwood ↔ Discovery Bay ↔ Middle River ↔ Stockton `I-5`）自动拉取真实道路折线并合并进 `ca_render.json`；离线或限流时优雅跳过。
- `frontend/index.html`、`README.md`、`CHANGELOG.md`: 更新版本号至 `5.9.5`。

## [5.9.4] - 2026-12-30
### Fixed
- `frontend/js/views/operationsView.js`: 当本地存在 `ca_render.json` 时，自动补画所有未在 `ca_render.json` 中出现的 `ca.json` 逻辑走廊（例如非联邦 NHS 主干网的 `SR-4` Brentwood ↔ Discovery Bay ↔ Middle River ↔ Stockton `I-5` 两车道乡村堤坝段），保留实时路况着色、双线偏移与弹窗详情。
- `frontend/index.html`、`README.md`、`CHANGELOG.md`: 更新版本号至 `5.9.4`。

## [5.9.3] - 2026-12-30
### Added
- **Completed `SR-4` (`CA-4`) Corridor (`data/roads/states/ca.json`)**:
  - Extended `SR-4` west from Stockton (`I-5 / SR-4`) through Middle River, Discovery Bay, Brentwood, Antioch, Pittsburg, and Martinez (`I-680`) to East Bay (`I-80`), completing the full **Bay Area ↔ Stockton (`SR-99`)** link (`+14` directed edges, `66.28 mi` EB total).
  - Verified **`SR-99` (`CA-99`)** is already 100% connected from Wheeler Ridge (`I-5`) to Red Bluff (`I-5`) (`120` directed edges, `61` nodes, `1` component).
  - Total road graph: **`473` nodes / `1030` directed edges**.
- **Docs**: Updated `README.md` (`V5.9.3`) and bumped `frontend/index.html` to `js/app.js?v=5.9.3` (UI badge stays **`V5`**).

## [5.9.2] - 2026-12-30
### Fixed
- **Restored Curved Highway Segments & Remapped `10 mi` `edge_id`s (`frontend/js/views/operationsView.js`)**:
  - Removed the overly aggressive `(t < -0.35 || t > 1.35) && dist > 2.5 mi` trimmer added in `V5.9.0` that dropped valid curved segments along `I-80` Tahoe, `US-101` Santa Barbara, `SR-99` Visalia/Delano/Oroville, and Riverside.
  - Added automatic spatial remapping inside `getMergedRenderChains()` so existing `ca_render.json` polylines referencing pre-`V5.9.0` `15 mi` `edge_id`s bind cleanly to the nearest `~10 mi` sub-edge on the same highway (zero GIS re-fetch needed).
- **Web Worker Cache-Bust (`frontend/js/views/operationsView.js`, `frontend/js/workers/dispatch-worker.js`)**:
  - Bumped `dispatch-worker.js?v=5.2.0` → **`?v=5.9.2`** and its `engineService.js` import to **`?v=5.9.2`** so the browser stops running a cached pre-`V5.9.1` optimizer inside the worker (fixing the 3-tractor fallback on `LD-0100`/`LD-0101`).
- **Docs**: Updated `README.md` (`V5.9.2`) and bumped `frontend/index.html` to `js/app.js?v=5.9.2` (UI badge stays **`V5`**).

## [5.9.1] - 2026-12-30
### Fixed
- **PDP Insertion Tie-Break & Dirty Tanker Guard (`frontend/js/services/engineService.js`)**:
  - Updated `tryInsertOrderIntoStops()` to include empty reposition distance from `trailer.current_terminal` to the first stop and break distance ties by preferring routes that start at the trailer's home terminal and have fewer stops (fixes `OAK -> SF -> FRS` being outranked by the backwards `Empty(OAK->SF) -> Loaded(SF->OAK) -> Loaded(OAK->FRS)` backtrack).
  - Added `tank_clean_status !== 'Dirty'` filter when selecting `freeTrailers` inside `buildPdpCandidate()`.
- **Docs**: Updated `README.md` (`V5.9.1`) and bumped `frontend/index.html` to `js/app.js?v=5.9.1` (UI badge stays **`V5`**).

## [5.9.0] - 2026-12-30
### Added & Improved
- **Finer `~10 mi` Logical Road Grid (`data/roads/states/ca.json`)**:
  - Symmetrically subdivided edges longer than `12.5 mi` into `~10 mi` segments (`468` nodes / `1016` directed edges), preserving exact total corridor mileage and `fwd`/`rev` pairing.
- **10-Minute Traffic Updates & Realistic Port of LB Drayage (`frontend/js/services/trafficService.js`)**:
  - Reduced `TRAFFIC_TICK_MINUTES` from `15` to **`10`** with raised state inertia (`0.84 / 0.68 / 0.72`) so traffic shifts smoothly without flickering.
  - Added dedicated `PORT_FREIGHT_NODES` (`CA_I710_LB_PORT`, `CA_I405_I710_LB`, `CA_SR91_I710_CMP`, `CA_I405_I105_LAX`) with persistent weekday daytime drayage weighting (`1.75x` offpeak / `2.15x` peak / `1.25x` weekend).
- **Plan B Stub Cleanup & Smooth Continuous Dual-Lines (`frontend/js/views/operationsView.js`)**:
  - Added `getMergedRenderChains()` (`WeakMap`-cached): trims stray unmodeled NHS stubs far outside their bound logical edge (`(t < -0.35 || t > 1.35) && dist > 2.5 mi`) and chains touching segments sharing `(hw, edge_id)` (`<= 0.08 mi`) into continuous polylines before `offsetPolyline()`, eliminating curved-joint seams and cutting Canvas draw calls.
### Fixed
- **Duplicate `End Time` in Construction Cone Popups (`frontend/js/views/operationsView.js`)**:
  - Added `showEnd = true` parameter to `formatTrafficBadge(e, showEnd)` and passed `false` for roadwork cone popups so `Ends:` appears only once on the final line.
- **Docs**: Updated `README.md` (`V5.9.0`) and bumped `frontend/index.html` to `js/app.js?v=5.9.0` (UI badge stays **`V5`**).

## [5.8.1] - 2026-12-30
### Fixed
- **Popups on Outer/Curved Render Segments (`frontend/js/views/operationsView.js`)**:
  - Widened the interchange projection guard slightly (`[-0.08, 1.08]`) for sharply curved segments (such as Downtown San Diego `I-5`).
  - Updated the `!c` fallback popup so outer segments display `Traffic: Clear` (with speed badge) instead of only the bare highway name.
- **Docs**: Updated `README.md` (`V5.8.1`) and bumped `frontend/index.html` to `js/app.js?v=5.8.1` (UI badge stays **`V5`**).

## [5.8.0] - 2026-12-30
### Fixed
- **Interchange Bounds Guard for Closures & Traffic (`frontend/js/views/operationsView.js`)**:
  - Fixed road closures / congestion spilling past edge interchanges (e.g., `I-8` west of `I-5` in San Diego and `SR-57` north of `SR-60` toward `I-210` in SoCal).
  - Projected each `ca_render.json` polyline midpoint onto its bound logical edge `(from -> to)` and ignored the edge's closure/traffic state whenever `t < -0.03 || t > 1.03`.
- **Cross-Platform C Test Linker Fix (`package.json`)**:
  - Added `-lm` to `npm run test:c` so `round`/`llround` link cleanly on Linux as well as macOS (`16/16 PASS`).
### Docs
- Thoroughly updated `README.md` to **`V5.8.0`**, removed stale `OSM`/`278/626`/`5.4.0` details, documented the decoupled `ca.json` + `ca_render.json` architecture, and accurately noted C engine sync status (`V4.7.0` core vs JS-only `V4.8–V5.8`).
- Bumped `frontend/index.html` to `js/app.js?v=5.8.0` (UI badge stays **`V5`**).

## [5.7.5] - 2026-12-30
### Fixed
- **Automatic Same-Highway Gap Bridging (`frontend/js/views/operationsView.js`)**:
  - Added memoized `getBridgedRenderSegments()` (`WeakMap`-cached, zero re-fetch needed) that detects dangling endpoints (`> 0.12 mi` from any neighbor on the same highway) and greedily connects collinear facing pairs (`dot > 0.35`, `<= 3.5 mi`) on the **exact same highway** using the same `edge_id`.
  - Cleanly seals remaining small NHS dropouts (e.g., Folsom `US-50`, Bakersfield `SR-58`, SF `US-101`, Long Beach `SR-47`/`I-710`) while never bridging different highways or parallel opposite-heading roads.
- **Docs**: Updated `README.md` (`V5.7.5`) and bumped `frontend/index.html` to `js/app.js?v=5.7.5` (UI badge stays **`V5`**).

## [5.7.4] - 2026-12-30
### Fixed
- **Matched `SHS_<num>` in `ROUTEID` (`scripts/build_roads_from_gis.py`)**:
  - Live diagnostic on Folsom `US-50` revealed USDOT BTS marks California State Highway segments with `SIGN1=' '`, `SIGNT1=' '`, `SIGNN1=' '` and `ROUTEID='SHS_050._P'`.
  - Added `SHS_(\d+)` parsing in `match_feature_highway()` so every blank-signed `SHS_*` segment (`US-50`, `CA-58`, `SR-47`, `I-710`, `US-101`, etc.) is captured accurately.
  - Restored fast filtered ArcGIS query `where="STFIPS={stfips} AND (SIGNT1 IN ('I','U','S') OR SIGN1 IS NOT NULL OR ROUTEID LIKE 'SHS_%')"` — cuts fetch back down from ~40 pages to ~14–16 pages while keeping 100% of SHS segments.
  - Bumped `RENDER_SOURCE_TAG` to `usdot_nhs_render_v574`.
- **Seamless Segment Joints (`frontend/js/views/operationsView.js`)**:
  - Switched `lineCap: 'butt'` → `lineCap: 'round'` in the `ca_render.json` branch to eliminate tiny triangular notches between adjacent curved NHS segments.
- **Docs**: Updated `README.md` (`V5.7.4`) and bumped `frontend/index.html` to `js/app.js?v=5.7.4` (UI badge stays **`V5`**).

## [5.7.3] - 2026-12-29
### Fixed
- **Fixed Unclickable Road Popups (`frontend/js/views/operationsView.js`)**:
  - Identified root cause: with `preferCanvas: true`, rendering Rest Area / Terminal `L.circleMarker` layers on custom pane `markersTopPane` (`z-index: 650`) created a second full-viewport `<canvas>` above `overlayPane` (`z-index: 400`), intercepting every click meant for road polylines below.
  - Switched `markersTopPane` circle markers to a dedicated `L.svg({ pane: 'markersTopPane' })` renderer and marked `geoJSON` state boundary polygons `interactive: false`, while keeping `L.canvas({ tolerance: 8 })` on road polylines for fast rendering + generous click targets.
- **Recovered Missing NHS Segments (`scripts/build_roads_from_gis.py`)**:
  - Removed the `SIGNT1 IN ('I','U','S') OR SIGN1 IS NOT NULL` query filter (now `where="STFIPS={stfips}"`) and added `ROUTEID` alongside `LNAME` matching so segments missing `SIGNT1` (such as stretches of `CA-58` in Bakersfield, `SR-47` / `I-710` around Port of LA/LB) are preserved.
  - Bumped `RENDER_SOURCE_TAG` to `usdot_nhs_render_v573` so the next launch (or `--force`) refreshes `ca_render.json` once automatically.
- **Docs**: Updated `README.md` (`V5.7.3`) and bumped `frontend/index.html` to `js/app.js?v=5.7.3` (UI badge stays **`V5`**).

## [5.7.2] - 2026-12-29
### Fixed
- **Dual-direction & Popup Parity on `ca_render.json` (`frontend/js/views/operationsView.js`)**:
  - Updated the `ca_render.json` render branch to look up the full bidirectional corridor (`c = corridors.get(...)`) from `seg.edge_id` and reuse the exact same `splitDual` (`zoom >= 12`), `offsetDeg`, `mergeDirEdges`, line widths (`urban: 3.2`, `rural: 2.6/2.4`, casing `+1.8`), `opacity` (`0.48`/`0.96`), `lineCap: 'butt'`, `dashArray`, and popup HTML format as the original `ca.json` renderer.
  - Added `renderer: window.L.canvas({ tolerance: 8 })` to `L.map(...)` so clicking any highway line in Canvas mode reliably opens its detail popup.
- **Docs**: Updated `README.md` (`V5.7.2`) and bumped `frontend/index.html` to `js/app.js?v=5.7.2` (UI badge stays **`V5`**).

## [5.7.1] - 2026-12-29
### Fixed
- Fixed `Failed to initialize Trucking Simulator V5: rng is not a function` crash introduced in `V5.7.0` (`frontend/js/app.js`): removed accidental `roadRender` argument from `advanceRoadworkTo(...)` (which shifted `nowSim` into `rng`) and properly passed `roadRender` into `ctx` so `operationsView.js` renders `ca_render.json` as intended.
- **Docs**: Updated `README.md` (`V5.7.1`) and bumped `frontend/index.html` to `js/app.js?v=5.7.1` (UI badge stays **`V5`**).

## [5.7.0] - 2026-12-29
### Changed
- **Decoupled Pure Official NHS Render Layer (`scripts/build_roads_from_gis.py`, `frontend/js/app.js`, `frontend/js/views/operationsView.js`)**:
  - Mirrors the proven `fetch_us_boundaries.py` design: fetches official **USDOT BTS NHS** California polylines **AS-IS** into `data/roads/states/ca_render.json` — **zero node snapping, zero Dijkstra stitching, zero straight-line fallbacks, zero spikes, zero gaps**.
  - Each pure NHS polyline binds to its nearest logical `edge_id` on the same highway in `ca.json`, keeping live traffic colors, roadwork cones, one-way closures, popups, Dijkstra ETA, and all 51 tests 100% compatible.
  - Graceful fallback: if `ca_render.json` is absent offline, `operationsView.js` automatically falls back to `ca.json` polylines.
  - Skips in `0s` once `ca_render.json` carries `source = "usdot_nhs_render_v57"`.
- **Docs**: Updated `README.md` (`V5.7.0`) and bumped `frontend/index.html` to `js/app.js?v=5.7.0` (UI badge stays **`V5`**).

## [5.6.1] - 2026-12-29
### Fixed
- **ArcGIS Deterministic Pagination, Divided-Carriageway Pairing & Zero Mid-Air Breaks (`scripts/build_roads_from_gis.py`)**:
  - Added **`orderByFields=OBJECTID ASC`** to prevent non-deterministic `resultOffset` paging drops across California's 25k+ NHS records, and widened `where` filter to also include rows with `SIGN1` / `LNAME` when `SIGNT1` is blank.
  - Upgraded nearest-vertex lookup to **`nearest_vertices_k()`** (tests top `4x4` start/end pairs) so divided highways (`I-5`, `I-15`, `I-40`, `I-80`, `SR-99`, `US-101`) always connect same-side carriageways (NB↔NB or SB↔SB) instead of failing when start lands on NB and end lands on SB.
  - Never leaves old pre-snap coordinates hanging in mid-air (fixes the King City gap).
  - Bumped tag to `usdot_nhs_gis_v561` so `start.command` rebuilds once cleanly.
- **Docs**: Updated `README.md` (`V5.6.1`) and bumped `frontend/index.html` to `js/app.js?v=5.6.1` (UI badge stays **`V5`**).

## [5.6.0] - 2026-12-29
### Changed
- **High-Precision GIS Highway Engine (`scripts/build_roads_from_gis.py`)**:
  - **True Perpendicular Point-to-Segment Snapping**: Projects single-highway `MP+` nodes perpendicularly onto the exact closest NHS line segment rather than discrete vertices.
  - **True Geometric Line-Segment Intersections**: Snaps multi-highway interchange nodes to the exact geometric crossing of their meeting highways' centerlines.
  - **Turn-Penalized Mainline Dijkstra**: Penalizes sharp ramp/U-turn/median hops (`+0.35 mi` for `> 90°`, `+0.08 mi` for `> 60°`) and synthetic bridges (`+0.12 mi`) so paths lock onto freeway mainlines.
  - **Multi-Pass Continuity Bridging (No Silent Straight Lines)**: Automatically tries `0.25 mi` → `0.70 mi` → `1.80 mi` gap passes and writes a full QA report to `data/roads/reports/ca_qa.json` listing any remaining unresolved edges.
  - **~5 m Curve Precision**: Lowered Douglas-Peucker tolerance to `0.00005°` (~5 m) for crisp coastal, mountain, and urban curves.
  - Stamps `geometry_source = "usdot_nhs_gis_v56"` so `start.command` builds accurately once and skips in `0s` afterwards.
- **High-Density Smooth Map Rendering (`frontend/js/views/operationsView.js`)**: Enabled `preferCanvas: true` on Leaflet `L.map(...)` so ~5 m precision polylines pan and zoom smoothly at 60 FPS.
- **Docs**: Updated `README.md` (`V5.6.0`) and bumped `frontend/index.html` to `js/app.js?v=5.6.0` (UI badge stays **`V5`**).

## [5.5.1] - 2026-12-29
### Fixed
- **Connected Discontinuous NHS Highway Islands (`scripts/build_roads_from_gis.py`)**:
  - Raised vertex-graph continuity snap from `0.14 mi` → **`0.55 mi`** and connected segment endpoints to nearby **interior vertices** (not just other endpoints), closing real divided-highway / overpass / T-junction breaks in the USDOT NHS dataset.
  - Relaxed rural step gate from `2.0 mi` → **`8.0 mi`** and detour ratio from `1.48x` → **`1.65x`** so curving mountain/desert corridors (`US-101`, `SR-14`, `SR-99`, `I-15` Cajon Pass, `I-10`) no longer fall back to straight ruler lines.
  - Bumped tag to `usdot_nhs_gis_v551` so `start.command` rebuilds once automatically.
- **Docs**: Updated `README.md` (`V5.5.1`) and bumped `frontend/index.html` to `js/app.js?v=5.5.1` (UI badge stays **`V5`**).

## [5.5.0] - 2026-12-29
### Changed
- **Root-Cause GIS Highway Engine Rewrite (`scripts/build_roads_from_gis.py`)**:
  - **Node-First Snapping**: Moves hand-typed off-highway `MP+` nodes directly onto the real USDOT NHS centerline of their highway (up to `3.5 mi`), and snaps multi-highway interchange nodes to the mutual crossing midpoint (eliminating sideways stubs at Burbank, Pasadena, West Hollywood, Costa Mesa, Santa Clarita, etc.).
  - **True Per-Highway Vertex-Graph Dijkstra**: Replaces greedy segment-level stitching with a `0.005°`/`0.01°` spatial-hashed undirected vertex graph (`0.14 mi` continuity snap), tracing exact smooth on-highway centerlines between snapped nodes.
  - **Strict Quality Gate**: Rejects any path with a straight step `> 2.0 mi` or detour ratio `> 1.48x` direct distance (eliminating cross-mountain/gap jumps like Ventura → Simi Valley → Thousand Oaks).
  - **100% Compatible**: Preserves every node ID, edge ID, direction, `area_type`, `lanes`, `speed_limit_mph`, border node, live traffic Markov chain, roadwork cones, one-way closures, and Dijkstra ETA.
  - Stamps `geometry_source = "usdot_nhs_gis_v55"` so `start.command` rebuilds once automatically and skips in `0s` afterwards.
- **Bundled Complete Package**: Includes all `V5.4.4` + `V5.4.5` updates (`I-110`, `SR-47`, `SR-22`, `SR-57`, `I-10` Santa Monica Fwy, `SR-57/SR-60` junction, `area_type: "urban"`, SoCal bottlenecks).
- **Docs**: Updated `README.md` (`V5.5.0`) and bumped `frontend/index.html` to `js/app.js?v=5.5.0` (UI badge stays **`V5`**).

## [5.4.5] - 2026-12-29
### Added
- **Completed Downtown LA `I-110` & `I-10` Santa Monica Freeway (`data/roads/states/ca.json`)**:
  - Extended **`I-110`** north of `I-10` to **`US-101`** at the real 4-Level Stack (`CA_I110_US101_DTLA`).
  - Added missing **`I-10` Santa Monica Freeway** (`I-405` West LA ↔ `I-110` DTLA ↔ `I-5` East LA), closing the gap through central LA and removing the Beverly Hills stub.
  - Connected `SR-57` Diamond Bar dead-end (`CA_SR57_SR60_DB`) cleanly onto `SR-60`.
  - Graph audit confirmed **`287` nodes / `654` directed edges**, `0` broken references, `0` missing `area_type` fields, and `0` unintended dead-end interchanges in Southern California.
### Fixed
- **Mathematical Interchange Hook & Spike Pruning (`scripts/build_roads_from_gis.py`)**:
  - Added `prune_endpoint_hooks()` (strips overshooting U-turn/hook vertices within `0.75 mi` of welded interchange nodes) and `prune_sharp_spikes()` (removes isolated hairpin bumps `> ~117°` with legs `<= 0.9 mi`).
  - Bumped tag to `usdot_nhs_gis_v3` so `start.command` refreshes once automatically.
- **Bundled with `V5.4.4`**: Includes urban classification (`area_type: "urban"`) on all new LB/LA/OC edges, `I-110` in `HOTSPOT_HIGHWAYS`, and SoCal `BOTTLENECK_NODES` weights in one single patch zip.
- **Docs**: Updated `README.md` (`V5.4.5`) and bumped `frontend/index.html` to `js/app.js?v=5.4.5` (UI badge stays **`V5`**).

## [5.4.4] - 2026-12-29
### Fixed
- **Urban Traffic Classification on New LB / LA / OC Corridors (`data/roads/states/ca.json`)**: Added missing `area_type: "urban"` (replacing unused `is_urban`) to all 16 `I-110`, `SR-47`, `SR-22`, and `SR-57` edges so they no longer default to `rural` (96–99.5% always clear).
### Improved
- **Caltrans D7 / Port of LB Bottleneck Realism (`frontend/js/services/trafficService.js`)**:
  - Added **`I-110`** (Harbor Freeway) to `HOTSPOT_HIGHWAYS`.
  - Added mild daytime/peak congestion weighting (`1.08x` offpeak, `1.16x` peak; never hard-locked red) on iconic SoCal freight bottlenecks (`Port of LB`, `I-405/I-710`, `LAX I-405/I-105`, `East LA I-5/I-10`, `DTLA I-110/I-10`, `SR-91` Compton/Cerritos/Corona).
- **Docs**: Updated `README.md` (`V5.4.4`) and bumped `frontend/index.html` to `js/app.js?v=5.4.4` (UI badge stays **`V5`**).

## [5.4.3] - 2026-12-29
### Added
- **Expanded Long Beach / LA Harbor / OC Freight Corridors (`data/roads/states/ca.json`)**:
  - Added **`I-110`** (Harbor Freeway: Port of LA / San Pedro → `I-405` → `SR-91` → `I-105` → Downtown LA `I-10`), **`SR-47`** (Vincent Thomas Bridge / Port of LA ↔ Port of LB), **`SR-22`** (Garden Grove Freeway: Seal Beach `I-405/I-605` ↔ Orange `I-5`), and **`SR-57`** (Orange Freeway: Orange `I-5` ↔ Anaheim `SR-91` ↔ Diamond Bar `SR-60`).
  - Road graph grew cleanly to **`285` nodes / `642` directed edges** with all 8 terminals and 6 border crossings preserved.
### Fixed
- **Zero Interchange Gaps & Paramount `SR-91` Anchor Fix (`scripts/build_roads_from_gis.py`, `data/roads/states/ca.json`)**:
  - Fixed `SR-91` west endpoint (`CA_I110_I105_LAX` → new **`CA_I110_SR91_GAR`**), eliminating the vertical non-highway line through Paramount.
  - Welded every updated edge's start/end coordinates directly to its exact graph node coordinates and removed the premature `<= 0.4 mi` early return in `stitch_shortest_chain()`, eliminating interchange gaps and protruding stubs.
  - Slightly widened snap tolerances (`max_mi=4.5`, endpoint snap `0.55`, length ratio `0.55–1.55`) and bumped tag to `usdot_nhs_gis_v2` so `start.command` refreshes once automatically.
- **Docs**: Updated `README.md` (`V5.4.3`) and bumped `frontend/index.html` to `js/app.js?v=5.4.3` (UI badge stays **`V5`**).

## [5.4.2] - 2026-12-29
### Changed
- **Switched GIS Source to Official USDOT BTS National Highway System (NHS) (`scripts/build_roads_from_gis.py`)**:
  - Replaced the retired Caltrans `CHhighway/SHN_Lines` MapServer/FeatureServer URL (`Service not found`) with the live federally hosted **`NTAD_National_Highway_System/FeatureServer/0`** on Esri ArcGIS Online (`services.arcgis.com`), covering all 50 US states (California filtered via `STFIPS=6`).
  - Uses `resultOffset` pagination + exact Python matching across `SIGN1`, `SIGNT1`, `SIGNN1`, and `LNAME` (and stays backward-compatible with Caltrans `Route` in offline `--input` files).
  - Stamps `geometry_source = "usdot_nhs_gis_v1"` so future `start.command` launches skip in `0s`.
- **Docs**: Updated `README.md` (`V5.4.2`) and bumped `frontend/index.html` to `js/app.js?v=5.4.2` (UI badge stays **`V5`**).

## [5.4.1] - 2026-12-29
### Fixed
- **Caltrans `SHN_Lines` GIS Fetch Fallback & Diagnostics (`scripts/build_roads_from_gis.py`)**:
  - Added automatic ordered fallback across verified Caltrans ArcGIS REST endpoints (`CHhighway` / `CHHighway`, `FeatureServer` / `MapServer`) and formats (`f=geojson` + `f=json` Esri polyline `paths`), caching the first working endpoint for all remaining routes.
  - Added browser-like request headers (`User-Agent`, `Accept`), detailed HTTP error diagnostics (status code, endpoint label, response snippet), and early abort on the first route when every REST endpoint fails (no 30x error spam).
  - Added offline local file support via `--input <path>` (or auto-detected `data/roads/sources/SHN_Lines.geojson` / `SHN_Lines.json`).
- **Docs**: Updated `README.md` (`V5.4.1`) and bumped `frontend/index.html` to `js/app.js?v=5.4.1` (UI badge stays **`V5`**).

## [5.4.0] - 2026-12-29
### Added
- **Official Caltrans SHN_Lines GIS Highway Builder (`scripts/build_roads_from_gis.py`)**:
  - Replaces the legacy "anchor + OSRM navigation" pipeline with official **Caltrans `SHN_Lines` FeatureServer** vector centerlines (`outSR=4326`, GeoJSON) — eliminating OSRM city-block detours, ramp U-turn triangles, and Overpass `HTTP 429` rate limits.
  - Preserves all existing node IDs, edge IDs, terminal connectors, border nodes, and rest-area links cleanly so live traffic, roadwork cones, one-way closures, Dijkstra ETA, and all 51 tests remain 100% compatible.
  - Stamps `geometry_source = "caltrans_shn_gis_v1"` so future `start.command` launches skip in `0s` (offline-safe).
### Changed
- **Dual-Line Split Zoom Threshold (`frontend/js/views/operationsView.js`)**: Changed `splitDual` from `zoom >= 9` to **`zoom >= 12`** (zoom `<= 11` displays clean single worst-case lines; zoom `>= 12` automatically splits into parallel dual-direction lanes).
- **`start.command`**: Switched highway geometry auto-step to `scripts/build_roads_from_gis.py` (with offline fallback).
- **Docs**: Updated `README.md` (`V5.4.0`) and bumped `frontend/index.html` to `js/app.js?v=5.4.0` (UI badge stays **`V5`**).

## [5.3.0] - 2026-12-29
### Added
- **Road Work & One-Way Full Closures (`frontend/js/services/roadworkService.js`)**:
  - **Lane Closures (`3–8` active statewide)**: Independent `0.75x` speed factor (with **`10 mph`** safety floor) stacked on live traffic; duration `4h–12h` (daytime maintenance) or `2d–7d` (multi-day project).
  - **One-Way Full Closures (`0–2` active statewide)**: Strictly between two real highway nodes (no `MP+` midpoints), prefers **nighttime (`22:00–05:00`, `4h–7h`)**, rare daytime (`6h–18h`).
  - **50-Mile Ahead Protection Guard**: Never closes any edge currently occupied by a driving tractor **or within `50 mi` ahead** along its route.
  - **8-Terminal Connectivity Guard**: Verifies all logistics-hub terminals remain pairwise reachable via BFS before activating any closure.
  - **Upstream Spillback (`trafficService.js`)**: Automatically boosts congestion probability on the `1–2` upstream same-highway, same-direction segments feeding every active lane closure.
- **Traffic Cone Markers & Clean Popups (`operationsView.js`)**:
  - Renders inline SVG **orange/white traffic cone** icons on `lane_closure` midpoints and gray/white **closure badges** on `full_closure` midpoints (`markersTopPane`), plus `Road Work` and `Closed` entries in the Live Traffic legend.
  - Popups show **only final effective speed** and end time (no raw multiplier/percentage).
- **Persistence & Tests**: Stored compactly in `storeRepo.state.roadwork` (`localStorage`, backward-compatible); added **`testV530RoadworkAndClosures`** (`51/51 PASS`).
- **Docs**: Updated `README.md` (`V5.3.0`) and bumped `frontend/index.html` to `js/app.js?v=5.3.0` (UI badge stays **`V5`**).

## [5.2.4] - 2026-12-29
### Fixed
- **Active Dispatches Render Crash (`frontend/js/views/operationsView.js`)**: Added missing local `escapeHtml()` helper (previously threw `ReferenceError: escapeHtml is not defined` as soon as a driving tractor displayed live road status in `V5.2.3`).
- **Docs**: Updated `README.md` (`V5.2.4`) and bumped `frontend/index.html` to `js/app.js?v=5.2.4` (UI badge stays **`V5`**).

## [5.2.3] - 2026-12-29
### Fixed
- **Active Dispatches → By Tractor Live Road Status (`frontend/js/views/operationsView.js`)**:
  - Fixed `getLiveLegInfo()` reading `leg.depart_min` from `plan.tractor_schedules` instead of `leg.start_min` / `leg.arrive_min` from `plan.trips` (already anchored to absolute `sim_time_min` by `storeRepo.startDispatch()`).
  - Driving tractors now reliably display their current highway, direction, traffic state, and effective speed (e.g., `I-5 SB · Clear · ~55 mph`) directly below the Live Phase badge.
- **Docs**: Updated `README.md` (`V5.2.3`) and bumped `frontend/index.html` to `js/app.js?v=5.2.3` (UI badge stays **`V5`**).

## [5.2.2] - 2026-12-29
### Fixed
- **Live Avg Speed KPI (`engineService.js`, `operationsView.js`, `test_js_suite.mjs`)**:
  - Fixed `trip.avg_speed_mph_used` and `plan.avg_speed_mph_used` writing the static fallback `45 mph` instead of the actual live speed computed from total miles / live Dijkstra driving minutes.
  - Relabeled the dispatch preview KPI card from `Avg Speed` to **`Live Avg Speed`**.
  - Added an assertion in `testV520LiveRoutingEtaAndFiveOptions` confirming `plan.avg_speed_mph_used` tracks live `roadGraph` travel times.
- **Docs**: Updated `README.md` (`V5.2.2`) and bumped `frontend/index.html` to `js/app.js?v=5.2.2` (UI badge stays **`V5`**).

## [5.2.1] - 2026-12-29
### Fixed
- **Physical Corridor Deduplication (`frontend/js/views/operationsView.js`)**: Merged concurrent/overlapping highways between the same node pair (e.g., `I-15`/`I-210` or parallel urban corridors) so the map draws at most **2 clean parallel lanes** instead of 4–6 stacked stripes, while preserving worst-case traffic color and listing all highway labels in click popups.
- **Map Zoom Limit (`frontend/js/views/operationsView.js`)**: Raised Leaflet `maxZoom` from `12` to **`15`** for clearer metro/port inspection.
- **Advisory Anchors & U-Turn Spur Pruning (`scripts/fetch_osm_ca_highways.py`)**: Added `&continue_straight=true` to OSRM requests so intermediate anchors guide corridors instead of forcing ramp U-turns, plus `prune_uturn_spurs()` to automatically strip sharp out-and-back ramp loops (e.g., SF Bayview / `434A/434B`).
- **Docs**: Updated `README.md` (`V5.2.1`) and bumped `frontend/index.html` to `js/app.js?v=5.2.1` (UI badge stays **`V5`**).

## [5.2.0] - 2026-12-29
### Added
- **Live Highway Routing & Dynamic ETA (`roadGraphService.js`, `engineService.js`, `operationsView.js`)**:
  - Wired live `roadGraph` Dijkstra (`mode: 'time'`) travel times into dispatch planning via a lightweight `live_travel_minutes_map` sent to the Web Worker (fuel/driver costs keep actual highway `length_mi`; safe fallback to `avg_speed_mph` when graph is absent).
  - Added `estimateRemainingMinutes()` and `describeEdgePosition()` helpers in `roadGraphService.js`.
  - Dynamically recomputes remaining **ETA vs Deadline** in `Active Dispatches → By Order` as 15-min traffic evolves.
  - Displays current road & live traffic (e.g., `I-5 NB · Clear · ~55 mph`) directly inside `Active Dispatches → By Tractor` (backend only; no truck markers on map yet).
- **Up to 5 Deduplicated Dispatch Option Cards (`engineService.js`)**: Added **`Fastest Time`** and **`Shortest Distance`** alongside `Max Profit`, `Min Lateness`, and `Min Deadhead`, merging labels automatically when plans are identical.
- **Batched Regional Anchor Verification (`scripts/verify_and_snap_anchors.py`)**: Upgraded from 78 rapid per-anchor requests to **4 regional batched Overpass queries** (`NorCal/Bay`, `Central Valley`, `LA/SoCal`, `San Diego/Desert`) with `429` retry/backoff to eliminate rate limiting.
### Fixed
- **Double Traffic Multiplier Bug (`roadGraphService.js`)**: `getEdgeEffectiveSpeedMph()` previously multiplied both `TRAFFIC_SPEED_MULTIPLIERS[state]` and `edge.speed_multiplier` (turning congested 55 mph into 5.4 mph). Aligned strictly with `trafficService.js` (`clear 1.0x / slow 0.65x / congested 0.35x`).
- **Map View Limit (`operationsView.js`)**: Set Leaflet `maxZoom: 12` for a clean statewide + metro dispatch view.
- **Settings & Docs Audit (`settingsView.js`, `default_settings.json`, `storeRepo.js`, `README.md`, `index.html`)**:
  - Relabeled `avg_speed_mph` as **`Fallback Avg Speed (mph)`** (kept key for backward compatibility; fallback only when offline graph is unavailable).
  - Aligned `settingsView.js` TRU PM fallback defaults (`500/750 → 1000/1250 hrs`) with `default_settings.json`.
  - Updated `storeRepo.js` init log (`V2.0.0 → V5`), `operationsView.js` worker cache-buster (`?v=4.4.0 → ?v=5.2.0`), `index.html` (`?v=5.2.0`), and refreshed `README.md` (`V5.2.0`, 109 commodities, V5.0–V5.2 features).

## [5.1.3] - 2026-12-29
### Fixed
- **Automated Statewide Interchange Anchor Calibration (`scripts/verify_and_snap_anchors.py`)**:
  - Automatically queries a tiny `±0.025°` (~1.7 mi) Overpass bounding box around each of the **78** real highway anchors, snapping multi-highway junctions onto the exact midpoint between matching motorways and single-highway anchors onto their mainline.
  - Fixes tangled interchange detours across the entire map (`SR-91/I-710`, `I-405/I-710`, `I-405/I-605` Seal Beach, `I-710` Port of LB, etc.) without manual coordinate hunting.
  - Saves progress incrementally to `.ca_anchor_snap_cache.json`, writes a summary report to `.ca_anchor_snap_report.json`, and evicts **only affected spans** from `.ca_osrm_cache.json` so `fetch_osm_ca_highways.py` re-routes just those updated junctions.
- **Tighter Dual-Direction Lane Spacing (`frontend/js/views/operationsView.js`)**: Reduced zoomed-in parallel offset (`0.0042 → 0.0020`, min `0.00022`) so opposing traffic lanes hug each other cleanly at high zoom.
- **Unified `start.command` Auto-Orchestration**: Runs `fetch_us_boundaries.py` → `verify_and_snap_anchors.py` → `fetch_osm_ca_highways.py` automatically in exact dependency order (0s skip once each step is complete; offline-safe; honors `--refresh-roads` and `--offline`).
- **Docs**: Updated `README.md` (`V5.1.3`) and bumped `frontend/index.html` cache buster to `js/app.js?v=5.1.3` (UI badge stays **`V5`**).

## [5.1.2] - 2026-12-29
### Changed
- **Caltrans PeMS / D7 Calibrated Traffic Model (`frontend/js/services/trafficService.js`)**:
  - Updated peak windows to official **Caltrans D7** hours: AM **`07:00–09:00`**, PM **`15:00–18:00`**, weekend **`13:00–17:00`**, with **Friday (`1.15x`)** and **Thursday (`1.07x`)** day-of-week weighting.
  - Added hotspot weighting on real LA bottleneck corridors (`I-405`, `I-10`, `I-710`, `SR-91`, `I-5` urban) while trimming baseline urban `congested` probability (`22% AM / 28% PM`, higher inertia `0.78 / 0.60 / 0.64`).
  - Dropped **`rural` interstate** baseline congestion to **`0.1%–0.5%`** (`95.5%–99.5%` clear) so `I-40`, `I-15` desert, and `I-5` Central Valley stay authentically green absent future weather/incident events.
  - Added gentle **spatial corridor correlation** across adjacent same-highway/direction edges so urban congestion clusters naturally instead of scattering random isolated red segments.
- **Map Caption & Docs (`operationsView.js`, `README.md`, `index.html`)**: Fixed stale `California 7-terminal matrix` caption → `California 8-terminal highway network`; bumped to **`V5.1.2`** (`?v=5.1.2`, UI badge stays **`V5`**).

## [5.1.1] - 2026-12-29
### Changed
- **Seamless Highway Casing & Topmost Markers (`frontend/js/views/operationsView.js`)**:
  - Split polyline rendering into two passes (all outer dark casings first with `lineCap: 'butt'`, all colored traffic segments second) to eliminate dark seam dots between 15-mile segments.
  - Added a dedicated Leaflet pane (`markersTopPane`, `zIndex: 650`) so Rest Areas, Truck Stops, Terminals, and HQ always render cleanly above highway lines (never covered on traffic refresh).
  - Added **`Terminal`** (`#38bdf8`) and **`HQ Terminal`** (`#fbbf24`) entries to the bottom-right Live Traffic legend.
  - Simplified traffic click popups to show effective speed directly (e.g., `Clear · ~55 mph`, `Slow · ~36 mph`, `Congested · ~19 mph`) without the multiplier.
  - Softened state/country borders (dashed blue for active CA, muted thin gray for neighbors).
- **High-Accuracy Offline-First State Boundaries (`scripts/fetch_us_boundaries.py`, `start.command`)**:
  - Fetches official **US Census 5m** (fallback `20m`) Lower-48 state polygons once on first launch (`0s` skip afterward; offline-safe; honors `--refresh-roads` and `--offline`) so California's coastline, Lake Tahoe, Colorado River, and US-Mexico border align cleanly with OSM tiles.
- **Docs**: Updated `README.md` (`V5.1.1`) and bumped `frontend/index.html` cache buster to `js/app.js?v=5.1.1` (UI badge remains **`V5`**).

## [5.1.0] - 2026-12-29
### Added
- **15-Minute Live Traffic State Machine (`frontend/js/services/trafficService.js`)**:
  - Every directed highway edge (`NB/SB`, `EB/WB`) independently transitions between **`clear` (`1.0x`)**, **`slow` (`0.65x`)**, and **`congested` (`0.35x`)** every **15 simulation minutes** using a diurnal + weekday/weekend + `area_type` (`urban`/`suburban`/`rural`) Markov chain with directional peak asymmetry.
  - Large clock skips (`+1d` / `+1w` / `+1mo`) jump straight to the target time's steady-state distribution in O(E) with zero lag.
  - Compact traffic snapshots (`last_tick_min` + non-`clear` edges only) persist cleanly in `localStorage` via `storeRepo.js` without breaking existing saves.
- **High-Contrast Map & Dual-Direction Traffic Display (`frontend/js/views/operationsView.js`)**:
  - Kept **OpenStreetMap Standard** basemap with a subtle CSS desaturation filter (`.leaflet-tile-pane { filter: saturate(0.35) brightness(1.03) contrast(0.95); }`) plus dark polyline casing so green/yellow/red traffic lines stand out sharply against background highways.
  - Renders **both directions offset in parallel** at `zoom >= 9`, automatically merging to a single "worse direction" centerline at statewide zoom (`zoom < 9`); click popups show both directions, speed multipliers, and effective mph.
  - Added a compact bottom-right **Live Traffic Legend** (`Clear / Slow / Congested / Rest Area / Truck Stop` + `Traffic @ HH:MM`) updated in-place without rebuilding the map.
  - Shrunk Terminal markers while keeping original colors (`HQ: 9 → 6`, non-`HQ: 7 → 5.2`; Truck Stop `4.5`, Rest Area `3.5`).
- **Tests**: Added `testV510LiveTrafficAndMapPolish` (**`49/49 PASS`**).

### Fixed
- **Wasco & Paso Robles `SR-46` Detours**: Corrected Famoso `SR-99 / SR-46` (`CA_SR99_SR46_FAM` → `35.59801, -119.20816`) and Paso Robles Exit 231 `US-101 / SR-46` (`CA_US101_SR46_PR` → `35.64267, -120.68753`) in `scripts/build_ca_road_graph.py` and `scripts/fetch_osm_ca_highways.py`; selectively evicts only those spans from `.ca_osrm_cache.json`.

## [5.0.4] - 2026-12-29
### Fixed
- **Stable Retry, Resume Cache & `I-40` Border Fix (`scripts/fetch_osm_ca_highways.py`)**:
  - Added **3-attempt retry with exponential backoff (`2s / 4s`)** across primary/backup OSRM mirrors and polite `0.5s` pacing between corridors to stop HTTP 429 rate-limiting (which previously caused `I-15` and `SR-99` to silently fall back to straight lines).
  - Added **per-span fallback** and **incremental resume cache (`data/roads/states/.ca_osrm_cache.json`)**: every fetched real span is saved immediately so subsequent runs only retry missing spans.
  - Enforced **strict 100% completion check**: only stamps `geometry_source: "osm_osrm_anchors_v2"` when all `113/113` real anchor spans succeed; prints any incomplete corridors clearly.
  - Updated `BORDER_CA_AZ_I40` to verified I-40 Colorado River bridge coordinate (`34.71720, -114.48761`, CA.gov CDFW) to eliminate the eastern south hook.
  - Snaps Rest Areas strictly onto real (`geometry_ok: true`) highway edges.
  - Updated `README.md` (`V5.0.4`) and bumped `frontend/index.html` cache buster to `js/app.js?v=5.0.4` (UI badge remains **`V5`**).

## [5.0.3] - 2026-12-29
### Fixed
- **Highway Detours & Desert U-Turn Triangles (`scripts/fetch_osm_ca_highways.py`)**:
  - Removed all synthetic straight-line `MP+` intermediate waypoints before querying OSRM — previously those slightly off-highway points forced OSRM onto dirt roads and caused desert U-turn triangles (e.g., `I-40` near Bigelow Cholla Garden and `I-15` near Cady Mountains).
  - Routes strictly between the **78** real highway junction/interchange anchors (**30** corridors, **113** real anchor-to-anchor spans, `tol_deg=0.0008`), then **re-slices each real curved centerline into ~`15.0 mi` directed segments** (`NB/SB` or `EB/WB`) so every intermediate node and snapped rest area lies dead-center on the real highway.
  - Uses `geometry_source: "osm_osrm_anchors"` so existing V5.0.2 installs automatically rebuild on next `bash start.command` (skipping in 0s afterward).
  - Updated `README.md` (`V5.0.3`) and bumped `frontend/index.html` cache buster to `js/app.js?v=5.0.3` (UI badge remains **`V5`**).

## [5.0.2] - 2026-12-29
### Fixed
- **Highway Geometry Fetcher Hanging (`scripts/fetch_osm_ca_highways.py`)**:
  - Replaced the slow statewide Overpass query (which could hang/timeout on 30–60+ MB JSON payloads) with **chunked OSRM corridor routing** across the **30** ordered California highway chains (`router.project-osrm.org`, fallback `routing.openstreetmap.de/routed-car`, max 25 waypoints per request, `steps=true`, exact per-segment `[lat, lng]` centerline + real road `distance`).
  - Added live flushed per-highway progress (`[1/30] I-5 (66 segs) ... OK`), macOS Python SSL certificate hint, and a strict guard so `geometry_source = "osm_osrm"` is only stamped when `>= 50%` of directed edges are actually enriched (never locks in an empty/failed run).
  - Updated `README.md` (`V5.0.2`) and bumped `frontend/index.html` cache buster to `js/app.js?v=5.0.2` (UI badge remains **`V5`**).

## [5.0.1] - 2026-12-29
### Added
- **Offline-First OSM Highway Geometry Enricher (`scripts/fetch_osm_ca_highways.py`)**:
  - Python 3 stdlib-only script that fetches real California motorway polylines from OpenStreetMap Overpass API (with fallback mirror `overpass.kumi.systems`), simplifies polylines via Douglas-Peucker, recomputes true `length_mi` while keeping the Dijkstra node/edge topology intact, and snaps all **20** Rest Areas onto the nearest matching highway edge (`snapped_edge_id`, `distance_off_road_mi`).
  - Supports `--force`, `--timeout <sec>`, and `--skip-snap`.
  - Uses atomic `.tmp -> os.replace()` writes, skips immediately (0s) once `geometry_source == "osm_overpass"` unless `--force` is passed, and exits `0` on network/API failure so offline play is never blocked.
- **`start.command` Integration**:
  - Automatically runs `scripts/fetch_osm_ca_highways.py` on first launch (0s skip afterward), never blocking startup when offline.
  - Added `--refresh-roads` (force re-fetch latest OSM geometry & re-snap rest areas) and `--offline` (skip network check completely).
- **Documentation & Tests**:
  - Updated `README.md` to **`V5.0.1`** with full startup flag documentation (`--refresh-roads`, `--offline`), direct script CLI usage, and V5 highway network & rest-area overview.
  - Bumped `frontend/index.html` cache buster to `js/app.js?v=5.0.1` (UI major badge remains **`V5`**).

## [5.0.0] - 2026-12-28
### Added
- **Offline Multi-State Directed California Highway Graph (`data/roads/`, `scripts/build_ca_road_graph.py`)**:
  - Added **278 nodes** and **626 directed edges** (~15 mi segments, `NB/SB` or `EB/WB`) covering major CA Interstates, US Routes, and State freight corridors (`I-5`, `SR-99`, `US-101`, `I-80`, `I-10`, `I-15`, `I-40`, `I-8`, `I-880`, `I-680`, `I-280`, `I-580`, `I-205`, `I-505`, `US-50`, `I-405`, `I-710`, `I-605`, `I-210`, `I-215`, `I-105`, `I-805`, `SR-60`, `SR-91`, `SR-58`, `SR-46`, `SR-152`, `SR-14`, `SR-4`, `SR-905`).
  - Pre-defined **6 interstate border nodes** (`BORDER_CA_OR_I5`, `BORDER_CA_NV_I80`, `BORDER_CA_NV_I15`, `BORDER_CA_AZ_I40`, `BORDER_CA_AZ_I10`, `BORDER_CA_AZ_I8`) and modular `data/roads/states/<state>.json` structure for zero-code future state expansion.
  - Pre-reserved `traffic_state`, `speed_multiplier`, and `is_closed` fields on every edge for V5.1 live traffic and future weather/accidents/construction.
- **Offline Dijkstra Routing Engine (`frontend/js/services/roadGraphService.js`)**:
  - Supports `mode: 'distance' | 'time'`, automatic rerouting around closed/congested edges, and backend truck position interpolation (`getPositionAlongPath()`).
- **20 Real California Rest Areas & Truck Stops (`data/roads/rest_areas/ca_rest_areas.json`)**:
  - Rendered on the Leaflet map with clickable popups (name, highway/direction, type, parking spaces, amenities) to lay the foundation for future HOS.
- **All 8 Terminals Relocated to Real Logistics/Warehousing Hubs (`data/terminals_ca.json`)**:
  - Moved out of downtowns: `LA` (Commerce/Vernon), `LB` (Port of Long Beach/Terminal Island), `SD` (Otay Mesa), `SF` (South San Francisco Industrial Park), `OAK` (Port of Oakland Maritime), `SAC` (West Sacramento Port), `FRS` (South Fresno North Ave Industrial Park), `STK` (Arch Airport/Mariposa Rd).
- **UI & Tests**:
  - Bumped UI major version badge **`V4 → V5`** (`frontend/index.html?v=5.0.0`).
  - Rendered the color-coded highway network and clickable Rest Areas on the map (no truck markers rendered yet).
  - Added `testV500RoadGraphAndLogisticsTerminals` (**`48/48 PASS`**).

## [4.11.1] - 2026-12-28
### Added
- **New Food-Grade Tanker — `2021 Polar 3A Sanitary 7000 gal (Single Comp)`** (`TRL-POL-3A-2021-7000-FG`, `data/vehicles/index.json` `17 → 18` models):
  - Single-compartment 304 SS insulated barrel, `42.5 ft`, `7,000 gal` (`Verified`), `14,800 lbs` empty (`Estimated`), `65,000 lbs` GVWR (`Estimated`), `$99,000` MSRP (`Estimated`).
### Changed
- **Dealer Card MSRP Display (`frontend/js/views/dealerView.js`)**: Displayed each vehicle's MSRP (including combined `w/ TRU` total for Reefer trailers) and part MSRP directly on the card header without requiring opening the specifications dropdown.
- **Tests & Docs**: Added `testV4111PolarTanker7000` (**`47/47 PASS`**), updated `README.md` to **`V4.11.1`**, and bumped `frontend/index.html` to `js/app.js?v=4.11.1`.

## [4.11.0] - 2026-12-28
### Added
- **5 New Freightliner Cascadia Tractor Models** (`data/vehicles/tractors/`, `data/vehicles/index.json` `12 → 17` models):
  - **`2018 Cascadia 126 (72" Sleeper)`** (`TRAC-FL-CAS-2018-SL`): DD15 455 HP / DT12 / 200 gal / `19,500 lbs` / **`6.6 MPG`** / `$155,000` MSRP.
  - **`2026 Cascadia 126 (72" Sleeper · Gen 5)`** (`TRAC-FL-CAS-2026-SL`): Gen 5 DD15 505 HP / DT12 / 200 gal / `20,000 lbs` / **`7.3 MPG`** / `$185,000` MSRP.
  - **`2026 Cascadia 116/126 (Day Cab · Gen 5)`** (`TRAC-FL-CAS-2026-DC`): Gen 5 DD13 450 HP / DT12 / 160 gal / `17,500 lbs` / **`7.5 MPG`** / `$170,000` MSRP.
  - **`2012 Cascadia 125 (72" Sleeper)`** (`TRAC-FL-CAS-2012-SL`): DD15 455 HP / Eaton Fuller 10-Speed / 200 gal / `19,300 lbs` / **`5.8 MPG`** (Fuelly Verified) / `$130,000` MSRP.
  - **`2012 Cascadia 125 (Day Cab)`** (`TRAC-FL-CAS-2012-DC`): DD13 435 HP / Eaton Fuller 10-Speed / 160 gal / `16,600 lbs` / **`6.0 MPG`** / `$115,000` MSRP.
- **Dealer Grouping & Filtering (`frontend/js/views/dealerView.js`)**:
  - Grouped **Vehicles** into structured category sections (`Tractors · Day Cab`, `Tractors · Sleeper`, `Trailers · Dry Van`, `Trailers · Reefer`, `Trailers · Tanker`, `Trailers · Grain`) with item counts, sorted newest first.
  - Added **Type** filter, **Brand** filter, **keyword search** (model, year, brand, engine), and **Reset** button.

### Changed
- **`2003 International 9100i (Day Cab)` Fuel Economy**: Adjusted `mpg` from `6.0` → **`5.4`** to better reflect non-aero early-2000s Cummins N14 + 3.90 rear ratio day cab duty.
- **Tests & Docs**: Added `testV4110CascadiaLineupAnd9100iMpg` (**`46/46 PASS`**), updated `README.md` to **`V4.11.0`**, and bumped `frontend/index.html` to `js/app.js?v=4.11.0`.

## [4.10.0] - 2026-12-28
### Added
- **New Trailer Type — `Grain` (Grain Hopper, strictly `Dedicated`)**:
  - Added `'Grain'` to `DEDICATED_TRAILER_TYPES` in `engineService.js` (no LTL consolidation, multi-stop, or PDP; no TRU fuel burn; no food-grade tank washout).
  - Non-palletized bulk cargo measured in `weight_lbs` + `volume_cuft` (`pallet_count: 0`).
- **Two Real-World 2017 Wilson Pacesetter Grain Hopper Models** (`data/vehicles/trailers/`, `data/vehicles/index.json`):
  - **`2017 Wilson Pacesetter 41 ft (Grain Hopper)`** (`TRL-WIL-PS-2017-41-GR`): `8,960 lbs` empty (`Verified`), `65,000 lbs` GVWR (`Verified`), `1,457 cu ft` water-level / `1,617 cu ft` heaped (`Verified`), `$55,000` MSRP (`Estimated`).
  - **`2017 Wilson Pacesetter 50 ft DWH-600 (Grain Hopper)`** (`TRL-WIL-PS-2017-50-SP-GR`): `11,500 lbs` empty (`Estimated`), `68,000 lbs` GVWR (`Estimated`), `1,780 cu ft` water-level / `1,970 cu ft` heaped (`Estimated`), `$64,000` MSRP (`Estimated`).
- **Real-World Grain Hopper Rate (`grain_rate_per_lb_mile`)**:
  - Added `grain_rate_per_lb_mile: 0.00011` (`+10%` over Dry Van `$0.00010`, aligned with FF Dispatch 0–15% ag hopper premium benchmark) in `default_settings.json`, `storeRepo.js`, `settingsView.js`, `loadBoardService.js`, and `operationsView.js`.
- **16 Real California Bulk Grain & Ag Hopper Commodities (`data/commodities.json`)**:
  - Expanded total catalog from `93` → **`109`** (`Dry Van`: 50, `Reefer`: 31, `Tanker`: 12, `Grain`: 16), including Yellow Dent Corn, Hard Red Winter Wheat, Feed Barley, Rough Paddy Rice, Soybean Meal, DDG's, Almond Hulls, Almond Shells, Pistachio Hulls, Whole Fuzzy Cottonseed, Alfalfa Pellets, Rolled Oats, Milo/Sorghum, Wheat Middlings, Dried Beet Pulp, and Canola Meal.
  - Modeled bulk density (`bulk_density_lb_per_cuft`) + `cuft_range` capped at `46,000 lbs` GCWR-safe payload and `<= 1,457 cu ft` so every load fits both 41' and 50' trailers.
- **No 3rd Axle Subtype Badge**: Omitted `trailer_subtype` on both Wilson Pacesetter models so they render as equal-status `TRAILER · Grain` trailers (optimizer selects by profit and only restricts to 50' when cargo exceeds 41' water-level capacity of `1,457 cu ft`). Axle details remain in `specs.suspension`.
- **Commodities Documentation (`project-docs/COMMODITIES_CATALOG.md`)**: Added categorized Markdown inventory tables covering all **109** commodities (`Dry Van`: 50, `Reefer`: 31, `Tanker`: 12, `Grain`: 16).
- **UI & Tests**:
  - Wired `Grain` across Load Board filters/cards, Open Freight Orders, Live Dispatch, manual Create Order form (auto-hides pallets & consolidation), Fleet capacity display, and Settings.
  - Added `testV4100GrainTrailerAndCommodities` in `tests/test_js_suite.mjs` (**`45/45 PASS`**).
  - Bumped `frontend/index.html` cache buster to `js/app.js?v=4.10.0` and updated `README.md` to **`V4.10.0`**.

## [4.9.2] - 2026-12-28
### Fixed
- **PDP Empty-Reposition Crash (`engineService.js`)**: Fixed a typo on line 923 where `bestTrl` (undefined) was referenced instead of `trl` when computing `trailer_fuel_bonus_pct` for PDP `Empty` reposition legs. Previously, any PDP candidate requiring an empty trailer move before the first pickup silently threw `ReferenceError` and fell back to `Point-to-Point` (e.g., failing to chain `LB → LA → FRS → SAC` for compatible `Chilled` Reefer orders).
- **Regression Test (`tests/test_js_suite.mjs`)**: Added `testV492PdpEmptyRepositionFix` (`44/44 PASS`).
- **Documentation (`README.md`)**: Bumped to **`V4.9.2`** (`js/app.js?v=4.9.2`).

## [4.9.1] - 2026-12-28
### Changed
- **Dealer Reefer Card Cleanup (`dealerView.js`)**:
  - Collapsed the 4 derived TRU fields (`Total Weight`, `Max Payload (GVWR)`, `Reefer Fuel Burn`, `Total MSRP`) into a default-collapsed **`Combined Summary`** `<details>` right under the TRU selector.
  - Removed the duplicate **`Bare Box / Base MSRP`** subtitle line from the card header (already present in `View Body Specifications`).
- **TRU PM Default Intervals (`default_settings.json`, `storeRepo.js`)**: Updated default Reefer TRU Service intervals from `500 / 750 hrs` to **`1,000 hrs` (Due Soon) / `1,250 hrs` (Overdue)**.
- **Load Board Pool Size (`loadBoardService.js`)**: Increased dynamic pool range from `12–18` to **`17–21`** loads to match the 8-terminal network and improve LTL consolidation opportunities.
- **Documentation (`README.md`)**: Updated to **`V4.9.1`** (`js/app.js?v=4.9.1`).

## [4.9.0] - 2026-12-28
### Added
- **New California Terminal — `Stockton Terminal` (`STK`) (`data/terminals_ca.json`, `data/mileage_ca_matrix.json`)**:
  - Added `STK` (`37.9577, -121.2908`) with **`has_truck_wash: true`** and certified **`Food Grade` tank washout** (`TankerWash USA`, `Foodliner Stockton`, `California Tank Lines`).
  - Added 7 verified bidirectional highway routes (`28` total pairs): `STK↔SAC 48 mi`, `STK↔OAK 75 mi`, `STK↔SF 84 mi`, `STK↔FRS 129 mi`, `STK↔LA 339 mi`, `STK↔LB 363 mi`, `STK↔SD 459 mi` (exceeds `Day Cab 450 mi` limit by 9 mi).
- **New Starter Tractor — `2003 International 9100i (Day Cab)` (`data/vehicles/tractors/international_9100i_2003_dc.json`, `data/vehicles/index.json`, `storeRepo.js`)**:
  - `Cummins N14 (14.0L Diesel)`, `370 HP` (`Verified`), `1,450 lb-ft` (`Estimated`), `10-Speed Manual`, `6x4 Tandem Axle`, `52,000` GVWR / `80,000` GCWR, `160 gal` dual tanks (`Estimated`), `6.0 MPG` (`Estimated`), `16,500 lbs` curb weight (`Estimated`), `msrp_usd: $95,000` (`Estimated` new-vehicle list price; no CARB emissions rules modeled).
  - Set as the **default starter tractor (`TRK-001` at `LA`)** on new saves, replacing `2018 Freightliner Cascadia (Day Cab)`.
- **Expanded California Commodities Catalog (`data/commodities.json`)**:
  - Added **70 new real-world California commodities** (`93` total: **`Dry Van`: 50**, **`Reefer`: 31**, **`Food-Grade Tanker`: 12**) and integrated **`STK`** across realistic Central Valley, agricultural, food-processing, bulk-liquid, and inland distribution lanes.

### Changed
- **Documentation & Tests (`README.md`, `tests/test_js_suite.mjs`)**: Updated to **`V4.9.0`** (`js/app.js?v=4.9.0`), 8 terminals / 28 routes, 10 vehicle models, and 93 commodities (`43/43 PASS`).

## [4.8.2] - 2026-12-28
### Added
- **Return Accepted Load Board Orders to Pool (`storeRepo.js`, `operationsView.js`)**:
  - Orders accepted from the `Load Board` are tagged `source: 'load_board'` with `origin_board_id` and `commodity_id`.
  - **`Open Freight Orders`** displays **`Return`** for Load Board orders (vs. **`Delete`** for manually created orders). Returning a still-valid Load Board order re-lists it on the board with a fresh hidden competitor claim window (`15–60 sim min`); expired or infeasible returns are cleanly dropped without creating zombie loads. Manually created orders remain permanently deleted.

### Changed
- **Incremental Refill Floor (`loadBoardService.js`)**: On scheduled `15 min` refills, surviving unexpired loads are preserved and at least `+1` new load is added whenever the pool is below `18` loads.
- **Documentation & Tests (`README.md`, `tests/test_js_suite.mjs`)**: Bumped to `V4.8.2` (`js/app.js?v=4.8.2`) and added return-to-pool, manual-delete isolation, and expired-return tests (`43/43 PASS`).

## [4.8.1] - 2026-12-28
### Changed
- **Fixed-Height Scrollable Load Board (`operationsView.js`)**: Wrapped the Load Board table in a `max-height: 380px` scrollable container (`#loadBoardScrollWrap`) with sticky `<thead>` headers (`var(--surface)`) so filters stay visible and live updates preserve `scrollTop`.
- **`Pickup In` Column & Hidden Competitor Claims (`operationsView.js`, `loadBoardService.js`)**: Replaced visible `Expires` countdown with **`Pickup In`** (time remaining until `earliest_pickup_min`, sorting by `Soonest Pickup`), while keeping `expires_at_min` strictly hidden in the background so loads disappear unpredictably as competitors claim them (and also clear automatically if past `earliest_pickup_min`).
- **Strict Sim-Time Sync Guard (`loadBoardService.js`)**: Added `last_synced_sim_min` so reloading the page while paused (or before `sim_time_min` advances) never reshuffles, removes, or refills loads.
- **Documentation & Tests (`README.md`, `tests/test_js_suite.mjs`)**: Bumped to `V4.8.1` (`js/app.js?v=4.8.1`) and added paused-reload immutability checks (`43/43 PASS`).

## [4.8.0] - 2026-12-28
### Added
- **Standalone California Commodities Catalog (`data/commodities.json`)**:
  - Added 23 specific, industry-grounded California commodities (`Dry Van`: 12, `Reefer`: 8 across `Chilled`/`Frozen`/`Ambient`, `Food-Grade Tanker`: 3) mapped to realistic terminal origins/destinations (`LA`/`LB` ports, `FRS` agriculture & bulk liquids, `SAC` processing/distribution, `SF`/`OAK` retail/coffee/wine, `SD` biomed/instruments/beverage).
  - Each commodity specifies realistic cargo sizes (`pallet_range` + weight/cuft per pallet, or `gal_range` + `density_lb_per_gal` capped at `46,000 lbs` GCWR-safe payload), `declared_value_range_usd`, `spawn_weight`, and realistic **`LTL` (majority)** vs **`FTL`/`Dedicated` (minority; Tanker always `Dedicated`)** flags.
- **Dynamic Realistic `Load Board` (`frontend/js/services/loadBoardService.js`, `storeRepo.js`, `operationsView.js`, `app.js`)**:
  - Driven purely by `sim_time_min` (zero drift when paused) with a dynamic **`12–18` active load pool**, **`15 min` sim-time refill cadence**, and **`20–90 min` sim-time TTL** simulating competitors claiming loads (`Expiring · Xm` warning when `< 10 min`).
  - Fixed freight rates sourced directly from **Settings** (with reserved `rate_multiplier: 1.0` for future seasonal/market pricing), `Earliest Pickup` within the next **`3h`**, and `Delivery Due` at least **`+1h`** past physical minimum.
  - Placed directly inside **`Operations → Freight Dispatch`** above the manual form, with filters for **`Origin`**, **`Destination`**, **`Trailer Type`**, **`Temp Mode`**, and **`Sort`**, plus **`LTL` / `Dedicated`** badges and **`Accept Load`** (re-validates expiry & time window, creates an `Open` order with auto `LD-xxxx`, and removes the offer from the board).
- **Collapsed Manual `Create Freight Order` Form (`operationsView.js`)**:
  - Wrapped the existing 4-group manual order form in a default-collapsed `<details id="manualCreateOrderDetails">` right beneath the `Load Board`, preserving identical fields when expanded.
- **Schema `v21` Migration (`021_load_board_pool`)**: Initializes and non-destructively migrates `state.load_board`.
- **Tests**: Added `testV480LoadBoardAndCommodities` (`43/43 PASS`); updated schema assertions `20 → 21`.

### Fixed
- **Load Board Routing Lookup (`loadBoardService.js`)**: Fixed `generateLoadOffer()` to call `routing.getDistance(origin, dest)` instead of `routing.lookup(origin, dest)`.

### Changed
- **Documentation (`README.md`)**: Refreshed to **`V4.8.0` / `Schema v21`**, showcasing the new `Load Board`, `data/commodities.json`, calendar clock + `Skip ▾`, `Odometer / TRU` column, timed PM/TRU service, C11 core sync, and updated test counts (`43/43` JS, `16/16` C11).
- **Script Cache-Bust (`index.html`)**: Updated `js/app.js?v=4.8.0`.

## [4.7.0] - 2026-12-28
### Added
- **Calendar Month/Day Clock & Unified `Skip ▾` Menu (`clockService.js`, `index.html`, `styles.css`, `app.js`)**:
  - Global clock now displays weekday + month/day + time (**`Mon, Jan 1 · 00:00`**) using a fixed 365-day year (no year shown, February fixed at 28 days) to prepare for future seasons.
  - All skip actions are grouped in one compact **`Skip ▾`** dropdown ordered by duration: **`+1h` → `+4h` → `+1d` → `+1w` → `+1mo` → `Next Event`** (auto-closes on select / outside click / Escape; `+1mo` clamps to same day of next month, e.g., `Jan 31 → Feb 28`).
- **Dedicated `Odometer / TRU` Column in Fleet (`fleetView.js`)**:
  - Split odometer & Reefer TRU hours out of the model subtitle into their own column: line 1 **`Since PM: X mi`**, line 2 **`Total: Y mi`**, line 3 **`TRU: Z hrs`** (Reefers only).
- **Order Cargo Value (`declared_value_usd`) & Inline `Load ID` Editing (`storeRepo.js`, `operationsView.js`)**:
  - Added **`Cargo Value ($)`** under **`3. Cargo & Requirements`** defaulting to **`$1,000`** (stored on orders and backfilled for existing saves in `Schema v20`).
  - Removed manual `Load ID` input from `Create Freight Order` (always auto-generates unique `LD-xxxx`); **`Open Freight Orders`** now supports inline `Load ID` editing + **`Save`** with non-empty & uniqueness checks (locked read-only once dispatched).
- **Full C11 Core Engine Synchronization (`core/include/trucking_core.h`, `core/src/cost.c`, `core/src/dispatch.c`, `core/tests/test_core.c`)**:
  - Synced V3.5.0–V4.7.0 core helpers: Reefer 3-mode dyed diesel cost, TRU hours accumulation, `Pre-Trip` / `Post-Trip` windows, `pickup_wait_min`, single `Check-in/BOL` per terminal stop, exact batch permutations (`<= 4` batches), fixed 365-day calendar & next-month clamping, and `declared_value_usd` / odometer fields.
  - Added `test_v350_v470_synced_core_features` (`16/16 PASS` under `gcc -std=c11 -O2 -Wall -Wextra -Werror`).
- **Schema `v20` Migration (`020_declared_value_and_calendar_clock`)**: Backfills `declared_value_usd: 1000` on existing orders.
- **Tests**: Added `testV470CalendarSkipCargoValueAndLoadId` (`42/42 PASS`).

### Changed
- **Documentation (`README.md`)**: Updated current version to `V4.7.0` / `Schema v20`.
- **Script Cache-Bust (`index.html`)**: Updated `js/app.js?v=4.7.0`.

## [4.6.0] - 2026-12-27
### Added
- **Real Odometer (`odometer_miles`) & Reefer TRU Engine Hours (`tru_engine_hours`) (`storeRepo.js`)**:
  - Every completed `Freight Dispatch` and `Equipment Repositioning` leg accumulates actual `empty_miles + loaded_miles` onto both the assigned Tractor and Trailer.
  - Every completed `Loaded` **Reefer** leg accumulates `drive_hours + dock/load/unload_hours` (`100%` for `Chilled` / `Frozen`, `25%` for `Ambient`, matching `0.2 vs 0.8 gal/hr` fuel burn ratio) onto the trailer's `tru_engine_hours`.
- **Timed Preventive Maintenance (`PM`) & Separate `TRU Service` (`storeRepo.js`, `clockService.js`, `maintenanceView.js`, `fleetView.js`, `app.js`)**:
  - Unified timed bay UX matching `Wash`: `Waiting for Service` → `Servicing · XX%` (live progress bar, ETA, hides start buttons, disables `Remove`) → `Complete · Ready to Release` (stays locked in `Maintenance` until manually released).
  - Default `Estimated` intervals/durations/costs (all editable under **Settings → Preventive Maintenance (PM) & TRU Service**):
    - **Tractor PM**: `15,000 mi` Due Soon / `20,000 mi` Overdue · **`180 min` (3h) / `$450`**
    - **Trailer PM**: `20,000 mi` Due Soon / `25,000 mi` Overdue · **`120 min` (2h) / `$250`**
    - **Reefer TRU Service (separate button)**: `500 hrs` Due Soon / `750 hrs` Overdue · **`120 min` (2h) / `$350`** — resets `last_tru_pm_hours` independently from chassis PM (`last_pm_miles`).
  - Side Skirt install/remove remains available whenever a trailer is idle in `Maintenance` (`!active_maintenance`).
  - **No breakdowns / damage / hard dispatch locks** in `V4.6.0` — PM badges (`OK` / `PM Due Soon` / `PM Overdue` / `TRU Due Soon` / `TRU Overdue`) are informational only.
- **Schema `v19` Migration (`019_odometer_pm_and_tru_hours`)**: Non-destructively backfills odometer, TRU hours, PM baselines, and new settings on existing saves.
- **Tests**: Added `testV460OdometerPmAndTruService` and updated schema assertions to `19`.

### Changed
- **Documentation (`README.md`)**: Updated current version to `V4.6.0` / `Schema v19` and documented real odometer, timed PM, and separate Reefer TRU Service.
- **Script Cache-Bust (`index.html`)**: Updated `js/app.js?v=4.6.0`.

## [4.5.1] - 2026-12-27
### Fixed
- **General Batch Ordering Optimization (`engineService.js`)**:
  - Added **nearest-compatible-origin-first** ordering, reverse ordering, and **exact permutations for `<= 4` batches** (`N! <= 24`) inside `dedupeBatchOrderings()`.
  - Applies uniformly to **Dry Van, Reefer, and Tanker** — eliminates EDF-only blind spots that previously sent equipment hundreds of empty miles past a load already sitting at its current terminal.
- **Single Check-in/BOL per Terminal Stop (`engineService.js`)**:
  - When the same tractor continues straight from unloading to loading at the same terminal, `annotatePlanWithTiming()` now skips the duplicate `loadDockBaseMin` (`base_dock_minutes`), matching `buildTractorTerminalStops()` and eliminating the phantom `Wait 0h 15m` line.
- **Tests**: Added `testV451GeneralBatchPermutationAndSingleBol` covering both **Reefer** and **Dry Van** plus single-BOL stop breakdown verification.
- **Script Cache-Bust (`index.html`)**: Updated `js/app.js?v=4.5.1`.

## [4.5.0] - 2026-12-27
### Added
- **Real TMS 4-Group Freight Order Form (`operationsView.js`)**:
  - Reorganized `Create Freight Order` into 4 structured sections reusing `.settings-group` / `.settings-grid`:
    1. **Load & Equipment** (`Trailer Type` first, `Tanker Subtype` alongside it when `Tanker` is selected, `Commodity`, `Load ID`)
    2. **Route** (`Origin`, `Destination`, live highway mileage hint)
    3. **Cargo & Requirements** (`Weight`, type-specific volume/pallets/gallons, `Temperature Mode`, `Allow Consolidation`)
    4. **Schedule / Time Window** (`Earliest Pickup`, `Delivery Due`, quick `+4h / +12h / +24h / +48h` buttons, live feasibility & `> 6h` lock notice)
- **FMCSA Post-Trip Inspection (`default_settings.json`, `engineService.js`, `clockService.js`, `settingsView.js`, `storeRepo.js`)**:
  - Added `post_trip_minutes` (default **`15 min`**, `0` to disable), editable under **Settings → Timing & Late Penalty**.
  - Applied **once per tractor** after its final leg in both `Freight Dispatch` and `Equipment Repositioning`; **never** affects order `delivery_min`, `slack_min`, or `Late` status.
  - Added **`Post-Trip`** row (`FMCSA Post-Trip Inspection (DVIR)`) in `Tractor Terminal Stop & Wait Schedule` and live **`Post-Trip Check · XX%`** status in `Active Dispatches` and `Fleet`.
- **Schema `v18` Migration (`018_post_trip_inspection`)**: Backfills `post_trip_minutes: 15` on existing saves.
- **Tests**: Added `testV450PostTripInspection` and updated schema assertions to `18`.

### Changed
- **Documentation (`README.md`)**: Rewritten cleanly for `V4.5.0` covering all current features and removing outdated notes.
- **Script Cache-Bust (`index.html`)**: Updated `js/app.js?v=4.5.0`.

## [4.4.1] - 2026-12-26
### Fixed
- **Absolute Clock Times in Dispatch Plan Preview (`operationsView.js`)**:
  - Displayed **`Mon–Sun · HH:MM`** timestamps across **Order Dispatch Schedule**, **Tractor Movement Schedule**, **Tractor Terminal Stop & Wait Schedule**, and **Recommended to Reject** notices instead of relative `0h 15m` offsets.
  - Eliminated raw floating-point `Deadline` leaks (e.g. `13.306903333333336h`) by displaying the formatted absolute deadline (`Wed · 08:00`).
  - Added the missing **`Planned at Mon · HH:MM`** badge in the plan preview summary line.
  - Renamed Order Dispatch Schedule header from `Depart → Arrive` to **`Load → Delivered`** to distinguish it from driving-only departures.
- **Stop & Wait Breakdown Alignment (`engineService.js`)**:
  - Forwarded `pickup_wait_min`, `pre_trip_start_min`, `pre_trip_end_min`, and `load_start_min` onto `tractor_schedules` legs.
  - Added the **`Pre-Trip`** row (`FMCSA Pre-Trip Inspection`) and **`Wait for Pickup`** breakdown line in `buildTractorTerminalStops()` so `Total Wait` matches the sum of its breakdown items.
- **Script Cache-Bust (`index.html`)**: Updated `js/app.js?v=4.4.1`.

## [4.4.0] - 2026-12-26
### Added
- **Order Time Windows (`clockService.js`, `engineService.js`, `operationsView.js`, `storeRepo.js`)**:
  - Replaced `Delivery Deadline (hours)` with dynamic weekday (`Today` ~ `+7d`) + whole-hour (`00:00`–`23:00`) selects for **`Earliest Pickup`** (default ceil hour + `1h`) and **`Delivery Due`** (default ceil hour + `24h`), with quick buttons (`+4h`, `+12h`, `+24h`, `+48h`).
  - Engine converts absolute timestamps to relative minutes for optimization, enforces `pickup_wait_min` (never loads before `Earliest Pickup`), and warns gently on far-future pickups (`> 6h`) and infeasible transit windows.
  - Full backward compatibility for legacy orders using `due_in_hours`.
- **Pre-Trip Check (`default_settings.json`, `settingsView.js`, `engineService.js`, `clockService.js`)**:
  - Added `pre_trip_minutes` (default **`15 min`**, `0` to disable), applied once per tractor before the first leg of every Freight or Reposition dispatch so planned ETA and live execution stay aligned.
  - Displayed live in `Active Dispatches` and `Fleet` (`Pre-Trip Check · XX%`).
- **Pre-Departure `Cancel Dispatch` (`storeRepo.js`, `clockService.js`, `operationsView.js`)**:
  - Added whole-plan **`Cancel Dispatch`** button on `Active Dispatches` cards while strictly in `Pre-Trip Check` or `Waiting for Pickup` (releases locked tractors/trailers and restores orders to `Open`).
- **Live Clock Re-Validation on `Start Dispatch` (`operationsView.js`)**:
  - Stamps `planned_at_min` on optimized plans and checks for drift-induced late orders, overdue deadlines, and `> 6h` early equipment locks before committing.
- **Schema `v17` Migration (`017_time_windows_and_pre_trip`)**: Backfills `pre_trip_minutes: 15` on existing saves.
- **Tests**: Added `testV440TimeWindowsPreTripAndCancel` and updated schema assertions to `17`.

### Changed
- **Script & Worker Cache-Bust (`index.html`, `operationsView.js`)**: Updated to `js/app.js?v=4.4.0` and `dispatch-worker.js?v=4.4.0`.

## [4.3.0] - 2026-12-26
### Added
- **Timed Exterior Truck Wash (`default_settings.json`, `storeRepo.js`, `washView.js`, `fleetView.js`, `settingsView.js`, `app.js`)**:
  - Unified exterior **Truck Wash** with the **Food-Grade Tank Washout (CIP)** workflow and Global Simulation Clock: `Waiting to Wash` → `Washing · XX%` (live progress bar, ETA, start button hidden, `Remove` disabled) → `Wash Complete · Ready to Release` (stays locked in `Washing` until manual `Remove`).
  - Defaults (`Estimated`, editable under **Settings → Timing & Late Penalty**): Tractor **`30 min` / `$52`** (`tractor_wash_minutes`, `tractor_wash_cost_usd`), Trailer **`25 min` / `$35`** (`trailer_wash_minutes`, `trailer_wash_cost_usd`).
  - Exterior Truck Wash **never** clears `tank_clean_status` on Tankers (`Dirty` remains `Dirty` until interior CIP washout completes).
  - Completion notification banner distinguishes `Tank washout finished` vs. `Exterior wash finished`.
- **Schema `v16` Migration (`016_timed_exterior_wash`)**: Backfills the 4 exterior wash settings on existing saves.
- **Tests**: Added `testV430TimedExteriorTruckWash` and updated schema assertions to `16`.

### Changed
- **Fleet Wash Status (`fleetView.js`)**: Displays `Waiting to Wash` / `Washing · XX%` / `Wash Complete` for exterior washes (`Wash Complete · Clean` for Tanker CIP).
- **Script Cache-Bust (`index.html`)**: Updated `js/app.js?v=4.3.0`.

## [4.2.3] - 2026-12-25
### Changed
- **Active Dispatches `By Order` Header (`operationsView.js`)**: Renamed `Cargo` column header to **`Detail`**.
- **Wash Bay Action Visibility (`washView.js`)**: Hidden `Run CIP Washout` button while a Tank Washout is actively running or already `Clean` waiting for manual release (prevents accidental clicks).
- **Fleet Tank Washout Status Progression (`fleetView.js`)**: Shows **`Waiting to Wash`** after adding a Tanker to the bay, **`Washing · XX%`** once CIP starts, and **`Wash Complete · Clean`** when finished awaiting manual release.
- **Script Cache-Bust (`index.html`)**: Updated `js/app.js?v=4.2.3`.

## [4.2.2] - 2026-12-25
### Added
- **Active Dispatches `By Order` Cargo Column (`operationsView.js`)**: Added a type-aware `Cargo` column right next to `Commodity` in `By Order` mode (mirrors `Open Freight Orders`: Tanker shows `lbs · gal (subtype)` without pallets/cu ft; Dry Van shows `lbs · cu ft · plt`; Reefer adds `temp_mode` badge; `Dedicated` badge when applicable).

### Changed
- **Script Cache-Bust (`index.html`)**: Updated `js/app.js?v=4.2.2`.

## [4.2.1] - 2026-12-25
### Changed
- **Active Dispatches `By Order` Commodity Column (`operationsView.js`)**: Added a `Commodity` column exclusively in `By Order` mode on Freight cards.
- **Active Dispatches Reposition Table Cleanup (`operationsView.js`)**: Removed the unused `Orders` column from `Reposition` cards.
- **Fleet Live Status Clarity (`clockService.js`)**: During `Loading` / `Unloading`, only the assigned **Trailer** displays `Loading` / `Unloading`, while the paired **Tractor** displays **`Waiting (TERM)`**.
- **Script Cache-Bust (`index.html`)**: Updated `js/app.js?v=4.2.1`.

## [4.2.0] - 2026-12-25
### Added
- **Timed Food-Grade Tanker Washout (CIP / Interior) (`default_settings.json`, `storeRepo.js`, `washView.js`, `settingsView.js`, `clockService.js`, `app.js`)**:
  - Defaults to **`120 min`** (`tank_washout_minutes`) and **`$250`** (`tank_washout_cost_usd`, US `$150–$400` food-grade CIP range, `Estimated`), editable under **Settings → Timing & Late Penalty**.
  - Starting a Tank Washout locks the tanker in bay with live progress bar, percentage, remaining time, and ETA; `Next Event` now also jumps straight to wash completion.
  - On completion, automatically marks the tanker `Clean`, writes an immutable record into `wash_records` with duration & cost, and **keeps `status: 'Washing'` (`Clean · Ready to Release`)** until manually removed/released in the `Wash` tab.
  - Exterior `Truck Wash` and `Maintenance` remain instant.
- **Fleet Live Wash Status (`fleetView.js`)**: Displays `Wash · XX%` while washing and `Wash Complete · Clean` once finished and awaiting manual release.
- **Collapsible History Tables (`operationsView.js`, `fleetView.js`)**: Wrapped `Completed Dispatch History (N)` (all 3 Operations modes) and `Equipment Location History (N)` in native `<details>` collapsed by default.
- **Schema `v15` Migration (`015_timed_tank_washout`)**.

### Changed
- **Compact Header Clock (`app.js`, `index.html`)**: Removed seconds from the top header clock readout (`Mon · HH:MM`), keeping the pulsing green/amber indicator and SVG Play/Pause icon.
- **Script Cache-Bust (`index.html`)**: Updated `js/app.js?v=4.2.0`.

## [4.1.0] - 2026-12-25
### Added
- **Pure Anchor-Based Simulation Clock (`clockService.js`, `storeRepo.js`, `app.js`)**:
  - Replaced tick-by-tick `sim_time_min += deltaMin` accumulation with pure anchor derivation: `anchor_sim_min + ((Date.now() - anchor_real_ts) / 60000) * time_scale`.
  - Re-anchors only on Pause/Play, speed change, `+1h / +4h`, and `Next Event`, eliminating cumulative drift and unnecessary 15s `localStorage` writes.
  - Added defensive future-timestamp self-heal (`anchor_real_ts > now + 5m`) and `try/catch` error guard inside the self-rescheduling `setTimeout` tick loop.
  - Automatically migrates existing V4.0.0/V4.0.1 saves seamlessly.
- **Cycling Weekday Clock Display (`clockService.js`, `index.html`)**: Replaced `Day 1..Day 999` with looping **`Mon`–`Sun`** (`Mon · 00:00:00` in header, `Mon · HH:MM` in ETA tables).
- **Universal Play / Pause SVG Icons & Status Dot (`index.html`, `styles.css`, `app.js`)**: Replaced text `Pause` / `Play` button with crisp inline SVG **two-bar Pause** and **triangle Play** icons, plus a pulsing green (running) / amber (paused) dot indicator.

### Changed
- **Script Cache-Bust (`index.html`)**: Updated `js/app.js?v=4.1.0`.

## [4.0.1] - 2026-12-25
### Fixed
- **Header Clock Seconds Display (`clockService.js`, `app.js`, `index.html`)**: Added optional `includeSeconds` parameter to `formatSimClock()` and enabled live `Day N · HH:MM:SS` ticking in the top header readout so `1x` real-time progression is immediately visible every second.
- **Clock Tick Precision (`storeRepo.js`)**: Changed `syncClock()` rounding from `1e3` to `1e6` so 60 × 1-second ticks at `1x` advance accurately to `1.000 min` instead of drifting `+2%` fast.
- **Script Cache-Bust (`index.html`)**: Updated `js/app.js?v=4.0.1`.

## [4.0.0] - 2026-12-25
### Added
- **Global Simulation Clock (`clockService.js`, `storeRepo.js`, `index.html`, `app.js`, `styles.css`)**:
  - Unified clock controls placed in the **top header right side** (visible across all 6 tabs): live `Day N · HH:MM` readout, **`Pause / Play`**, speed selector (**`1x / 10x / 60x`**), **`+1h`**, **`+4h`**, and **`Next Event`**.
  - Default **`1x` real-time running** (`is_paused: false`), timestamp-anchored against wall-clock `Date.now()` with negative-drift guard for background tabs and closed-browser offline catch-up.
- **Active Dispatches & Concurrent Execution (`operationsView.js`, `storeRepo.js`)**:
  - Added **3rd pinned Operations sub-tab: `Active Dispatches (N)`** alongside `Freight Dispatch` and `Equipment Repositioning`.
  - Starting a Freight or Reposition plan re-anchors relative timestamps to current `sim_time_min` (never starts in the past) and locks **only** assigned tractors, trailers, and orders (`status: 'In Transit'` / `'In Progress'`, `active_plan_code`), allowing idle equipment and open orders to run **concurrent dispatches**.
  - `Freight` cards include a pinned **`By Tractor | By Order`** toggle (default `By Tractor`); `Reposition` cards show `By Tractor` directly.
  - Idempotent automatic settlement moves units to final terminals, marks Tankers `Dirty` after Loaded trips, releases locks, and moves plans into `dispatch_history`.
- **Fleet Real-Time Activity Status (`fleetView.js`)**:
  - Derives live status badges (`Reserved`, `Waiting`, `Loading`, `Drop & Hook`, `Driving (LA → SD) · 42%`, `Unloading`) via pure `getLiveUnitActivity()` without mutating `localStorage` every second.
  - Keeps existing Tanker **`Clean` / `Dirty`** badges and keeps `Wash` / `Maintenance` instant.
- **Partial 1s UI Refresh (`app.js`)**: Updates only header clock text, `Active Dispatches` container (when active), and `Fleet` status cells (when active) without re-rendering forms or Leaflet map.
- **Schema `v14` Migration (`014_sim_clock_and_active_dispatches`)**.
- **Tests**: Added `testV400SimClockAndActiveDispatches`. JS **`36/36 PASS`**, C11 **`15/15 PASS`**.

### Fixed
- **`operationsView.js`**: Removed stale `(V2)` suffix from `Dispatch Plan & Time Schedule` heading.
- **`engineService.js`**: Explicitly propagated `trailer.reefer_fuel_burn_gph` onto `Loaded` trip objects.
- **`storeRepo.js`**: Guarded `syncClock()` against negative wall-clock drift so backward clock jumps never double-count elapsed time.

### Changed
- **UI Major Version Badge (`index.html`, `app.js`)**: Updated **`V3` → `V4`**.
- **Dispatch Worker Cache-Bust (`operationsView.js`)**: Bumped to `dispatch-worker.js?v=4.0.0`.

## [3.5.0] - 2026-12-25
### Added
- **Reefer Operations & 3 Temperature Modes (`engineService.js`, `operationsView.js`, `storeRepo.js`)**:
  - Added **`Reefer`** option to **Operations → Add Freight Order** with **`Temperature Mode`** selector: **`Chilled (36°F)`**, **`Frozen (0°F)`**, **`Ambient (55–65°F)`**.
  - **Strict Isolation**: `Reefer` trailers cannot haul `Dry Van` orders (and vice versa).
  - **Single-Temp Consolidation (LTL / Multi-Stop)**: Follows **`Allow Consolidation (LTL / Multi-Stop)`** (default checked) while enforcing exact `temp_mode` matching on `canLoadOrder`, batching, and PDP en-route pickups (never mixes e.g. `Chilled` with `Frozen`).
  - **Independent Reefer Fuel Burn (Dyed Diesel)**: On `Loaded` Reefer legs, charges `drive_hours × burn_gph × reefer_diesel_price_usd_per_gal` (`0.8 gal/hr` for `Chilled`/`Frozen`, `0.2 gal/hr` for `Ambient`; default `$5.90/gal` tax-exempt dyed diesel), idempotently deducted from `total_estimated_profit_usd` and shown as a KPI card when > 0.
- **Reefer Capacity Specs (`utility_3000r_2022_53_rf.json`, `wabash_arcticlite_2022_53_rf.json`)**: Added `volume_cuft: 3720` and `max_pallets_48x40: 26` (`Estimated`) with automatic backfill on existing owned Reefers.
- **Settings (`data/default_settings.json`, `settingsView.js`)**: Added `reefer_rate_per_lb_mile: 0.00013`, `reefer_diesel_price_usd_per_gal: 5.90`, `reefer_ambient_fuel_burn_gph: 0.2`.
- **Schema `v13` Migration (`013_reefer_operations_and_temp_modes`)**.
- **Tests**: Added `testV350ReeferOperationsAndTempModes`. JS **`35/35 PASS`**, C11 **`15/15 PASS`**.

### Changed
- **Dispatch Worker Cache-Bust (`operationsView.js`)**: Bumped to `dispatch-worker.js?v=3.5.0`.

## [3.4.1] - 2026-12-25
### Changed
- **Dealer Reefer Spec Panels (`frontend/js/views/dealerView.js`)**: Collapsed Reefer Unit (TRU) specifications by default and placed **`View Reefer Unit Specifications`** side-by-side next to **`View Body Specifications`** in a clean flex row.
- **C11 Core Sync (`core/include/trucking_core.h`, `core/src/cost.c`, `core/src/allocation.c`, `core/src/dispatch.c`, `core/tests/test_core.c`)**:
  - Added `TS_TRAILER_REEFER`, `TS_TRAILER_TANKER`, `ts_trailer_subtype_t`, `ts_tank_clean_status_t`, and `TS_EQUIP_WASHING`.
  - Synced Side Skirt payload deduction (`-skirt_weight_lbs`) & `Empty`/`Loaded` MPG bonus (`effective_mpg = tractor_mpg * (1 + trailer_fuel_bonus_pct)`).
  - Synced Tanker subtype matching, `Dirty` washout rejection, gallon capacity, and `dedicated_only` non-consolidation rules.
  - Updated `ts_compare_plans` to **V3.0.0 economic-first ranking (Plan A)** (`total_profit` DESC → `late_order_count` ASC → `total_late_min` ASC → `day_cab_return_bobtail_miles` ASC).
  - Updated Day Cab default constants to **`450 mi` hard max / `150 mi` return threshold / `100 mi` short recovery (`$2/mi`, capped at `$150`)**, and added `ts_calc_liquid_pump_minutes`, `ts_calc_manual_reposition_recovery_cost_usd`, and `ts_is_dedicated_order`.
  - Verified with `gcc -std=c11 -O2 -Wall -Wextra -Werror`: **C11 `15/15 PASS`**, **JS `34/34 PASS`**.
  - *Note*: The multi-ordering DFS, Simulated Annealing local search, and 3-option plan selector remain in the JS mirror (`engineService.js`); C11 now matches the full data model, physics, constraints, comparator, and helper formulas.

## [3.4.0] - 2026-12-25
### Added
- **2022 Reefer Trailers (`data/vehicles/trailers/`, `data/vehicles/index.json` v1.5.0)**:
  - `2022 Utility 3000R (53 ft Reefer)` (`TRL-UTIL-3000R-2022-53-RF`): Bare box `13,700 lbs`, `65,000 lbs` GVWR, `4" / 2" / 3" / 3"` insulation, `$58,000` Base MSRP (`Est`).
  - `2022 Wabash ArcticLite (53 ft Reefer)` (`TRL-WAB-ARCTIC-2022-53-RF`): Bare box `14,000 lbs`, `68,000 lbs` GVWR, `4" / 2" / 3.5" / 3"` insulation, `$60,000` Base MSRP (`Est`).
- **Configurable Refrigeration Units / TRUs (`data/reefer_units/`)**:
  - `Thermo King Precedent S-600` (`TRU-TK-S600`): `1,872 lbs` + `76 lbs` 50 gal tank (`+1,948 lbs`), `60,000 / 32,000 / 20,000 BTU/hr`, `0.8 gal/hr` (`Est`), `$25,000` (`Est`).
  - `Carrier Transicold X4 7500` (`TRU-CAR-X4-7500`): `1,690 lbs` + `50 lbs` battery + `65 lbs` 50 gal tank (`+1,805 lbs`), `68,000 / 37,000 / 25,000 BTU/hr`, `0.8 gal/hr` (`Est`), `$25,000` (`Est`).
- **Dealer Reefer Unit Configurator (`dealerView.js`, `storeRepo.js`, `app.js`)**:
  - Factory-order style selector when acquiring a Reefer trailer (freely pick **Thermo King** or **Carrier** before delivery).
  - Compact dynamic summary shows only the selected TRU's specs and combined `Total Weight`, `Max Payload (GVWR)`, `Reefer Fuel Burn`, and `Total MSRP` (no CARB/compliance column).
- **Fleet Reefer TRU Badge & Metadata (`fleetView.js`)**: Shows compact **`TK S-600`** / **`Carrier X4 7500`** tag, fuel burn (`gal/hr`), and reserved `reefer_engine_hours: 0`.
- **Schema `v12` Migration (`012_reefer_trailers_and_tru_config`)**.
- **Tests**: Added `testV340ReeferTrailersAndTruConfig`. JS **`34/34 PASS`**.

### Changed
- **Top Navigation Order (`frontend/index.html`)**: Moved **`Dealer`** tab between **`Wash`** and **`Settings`** (`Operations | Fleet | Maintenance | Wash | Dealer | Settings`).
- **Startup Error Label (`app.js`)**: Updated fallback message from `V2` to `V3`.

## [3.3.1] - 2026-12-25
### Fixed
- **Stable Sub-Tab Toggle Alignment (`dealerView.js`, `fleetView.js`, `washView.js`)**: Separated the header title + toggle buttons into a fixed top flex row (`flex-shrink: 0; white-space: nowrap`) with the variable-length description placed underneath, eliminating button jumping/shifting when switching modes.
- **Maintenance Action Button Order (`maintenanceView.js`)**: Stacked action controls vertically in logical order — **`Inspect / Service`** → **`Install Skirt` / `Remove Skirt`** → **`Remove`** at the bottom — reducing accidental exits while servicing or retrofitting.

## [3.3.0] - 2026-12-25
### Added
- **Verified Side Skirt Parts Catalog (`data/parts/`)**:
  - `Wabash DuraPlate AeroSkirt (53 ft)` (`PRT-WAB-DPA-53`): `250 lbs`, `273" × 32.5"`, `5.6%` fuel savings (`SAE J1321 / SmartWay`), `$1,200` MSRP (`Est`).
  - `Wabash AeroSkirt CX (53 ft)` (`PRT-WAB-CX-53`): `180 lbs`, `273" × 32"`, `5.6%` (up to `6%` `SAE J1321 / SmartWay`), `$1,400` MSRP (`Est`).
  - `Transtex EDGE Skirt (18 ft / 48–53 ft)` (`PRT-TTX-EDGE-53`): `121 lbs`, `216" × 30"`, `5.0%` (`SmartWay`; `5.22%` MVT 48 ft test), `$750` (`MVT ref`).
- **Dealer `Vehicles` | `Parts & Accessories` Split (`dealerView.js`)**: Expandable specification dropdowns with primary sources and provenance badges, stock count pill, and **`Buy (+1 to Inventory)`**.
- **Fleet `Vehicles` | `Parts Inventory` Split & Green `Skirted` Badge (`fleetView.js`)**: Global company parts inventory view; installed trailers show a clean green **`Skirted`** badge (uninstalled trailers show no badge).
- **Maintenance Retrofit Controls (`maintenanceView.js`, `storeRepo.js`)**: Install/remove Side Skirts on eligible **`Dry Van / Reefer`** trailers inside Maintenance (blocks `Tanker`/`Tractor` and double-installs; removing returns the part to inventory; reserves `duration_min: 0` & `cost_usd: 0`).
- **Physics & Fuel Economy (`engineService.js`)**:
  - `effectiveMaxPayloadLbs` deducts `skirt_weight_lbs` against federal **`80,000 lbs` GCWR**.
  - `calculateTripCost` applies `effectiveMpg = tractor_mpg * (1 + trailer_fuel_bonus_pct)` on **`Empty` and `Loaded`** legs only (`Bobtail` unaffected).
- **Schema `v11` Migration (`011_parts_inventory_and_side_skirts`)**: Non-destructively initializes `parts_inventory: []`.
- **Tests**: Added `testV330PartsInventoryAndSideSkirts`. JS **`33/33 PASS`**.

### Changed
- **Dispatch Worker Cache-Bust (`operationsView.js`)**: Bumped to `dispatch-worker.js?v=3.3.0`.
- **App Bootstrap (`app.js`)**: Loads `data/parts/index.json` into `ctx.partsCatalog`.

## [3.2.0] - 2026-12-24
### Added
- **Unified `Wash` Tab (`frontend/js/views/washView.js`, `index.html`, `app.js`, `storeRepo.js`)**:
  - Single main tab with 2 sub-modes: **`Tank Washout (Interior)`** (Tanker-only) and **`Truck Wash (Exterior)`** (all Tractors & Trailers).
  - Reserves future simulation fields (`duration_min: 0`, `cost_usd: 0`, `status: 'Completed'`, `completed_at`, `wash_type`, `note`) in `wash_records`.
  - Mutual-exclusion lock with `Maintenance` (`status: 'Washing'` blocks archiving, Maintenance entry, and all dispatches; clears stale Operations previews).
- **Real California Washout Facility Geography (`data/terminals_ca.json`)**:
  - Added `has_truck_wash: true` to all 7 terminals.
  - Added `has_tank_washout: true` + `tank_washout_types: ['Food Grade']` on certified terminals **`LA`, `LB`, `FRS`, `OAK`** (`false` on **`SD`, `SF`, `SAC`**).
  - Tankers outside certified terminals are blocked from entering Tank Washout with a clear banner directing players to **Operations → Equipment Repositioning**.
- **Tanker `Clean` / `Dirty` Status & Single-Use-Per-Dispatch (`storeRepo.js`, `engineService.js`, `fleetView.js`)**:
  - New and migrated Tankers default to **`Clean`** (compact green `Clean` / red `Dirty` badge in Fleet and Wash; hidden on Dry Vans/Tractors).
  - Completing a `Loaded` Freight Dispatch marks the Tanker **`Dirty`** and stores `last_cargo_commodity`.
  - Freight Dispatch excludes `Dirty` Tankers and enforces **at most 1 Loaded leg per Tanker per dispatch run** (no auto-wash in Operations yet). `Dirty` Tankers remain movable via **Equipment Repositioning**.
- **Bundled from V3.1.2**: Includes the Dry Van **`Allow Consolidation (LTL / Multi-Stop)`** toggle (default checked; hidden for Tanker; writes `dedicated_only: true` and shows `Dedicated` badge).
- **Schema `v10` Migration (`010_wash_module_and_tank_clean_status`)**: Non-destructively backfills `wash_records: []` and `tank_clean_status: 'Clean'` on existing Tankers.
- **Tests**: Added `testV320WashModuleAndTankerOncePerDispatch` and updated synthetic V3.0/V3.1 Tanker fixture counts for the single-use rule. JS **`32/32 PASS`**.

### Changed
- **Dispatch Worker Cache-Bust (`operationsView.js`)**: Bumped to `dispatch-worker.js?v=3.2.0`.

## [3.1.2] - 2026-12-24
### Added
- **Dry Van Allow Consolidation Toggle (`operationsView.js`, `storeRepo.js`)**: Added an `Allow Consolidation (LTL / Multi-Stop)` checkbox (default **checked**) when creating Dry Van orders; hidden automatically when `Tanker` is selected. Unchecking persists `dedicated_only: true` and shows a `Dedicated` badge in the Open Orders table, reusing the existing `isDedicatedOrder` isolation across Multi-Stop, PDP, and joint search.
- **Tests**: Added `testV312DryVanDedicatedToggle` verifying a `dedicated_only: true` Dry Van order never consolidates with an LTL order on the same terminal. JS **`31/31 PASS`**.

### Changed
- **Dispatch Worker Cache-Bust (`operationsView.js`)**: Bumped to `dispatch-worker.js?v=3.1.2`.

## [3.1.1] - 2026-12-24
### Added
- **Multi-Option Plan Selector (`engineService.js`, `operationsView.js`)**:
  - `evaluateDispatchSequence` now tracks and returns up to **3 genuinely distinct deduplicated plan options** in `alternative_plans`: **`Max Profit`**, **`Min Lateness`**, and **`Min Deadhead`** (shortest empty/bobtail miles).
  - Operations dispatch panel renders clickable **Option Cards** above the KPI row showing Profit, Late count/time, Empty miles, and Hotel fee; clicking any card switches both schedule tables immediately, and **Commit & Save Plan** saves the selected option.
- **Tests**: Added `testV311MultiOptionPlans` verifying distinct `Max Profit` (`-$990.32`, `901m` late, `462.4 mi` empty) vs `Min Lateness` (`-$1,774.19`, `788m` late, `916.8 mi` empty). JS **`30/30 PASS`**.

### Changed
- **Dispatch Worker Cache-Bust (`operationsView.js`)**: Bumped to `dispatch-worker.js?v=3.1.1`.

## [3.1.0] - 2026-12-24
### Added
- **Large-Order Local Search Engine (`frontend/js/services/engineService.js`)**:
  - Upgraded the `> 4` batches branch inside `evaluateDispatchSequence` to a **time-budgeted Simulated Annealing (SA) Local Search** (`timeBudgetMs`, default `1500 ms`, hard cap `600` SA steps) with deterministic Mulberry32 PRNG and **Top-K (`K = 6`) nearest compatible `(tractor, trailer)` pair pruning**.
  - Neighborhood moves: **Swap** (`35%`), **Relocate** (`30%`), **Top-K Reassign** (`27%`), and **Mode Toggle (`preferTime`)** (`8%`).
  - Strictly preserves the `<= 4` batch exact DFS path, Day Cab `450 mi / 150 mi Bobtail / $150 hotel` rules, Tanker isolation, and V3.0.0 economic-first `compareDispatchPlans` ranking.
  - Reports `search_mode` (`exact-dfs` / `local-search-sa`), real `iterations`, `elapsed_ms`, and `stopped_by_user`.
- **Tests**: Added `testV310LargeOrderLocalSearch` (12-order mixed Dry Van + Food-Grade Tanker fleet): jumped profit from baseline **`-$886.58`** (`20` iter) to **`-$68.62`** (**`+$817.96`**, `620` iter) in **`230 ms`** with zero Tanker consolidation violations. Verified 20-order mixed fleet benchmark: **`$1,954.65` → `$2,269.22`** (**`+$314.57`**, `583` iter) in **`1,502 ms`**. JS **`29/29 PASS`**.

### Changed
- **Dispatch Worker (`frontend/js/workers/dispatch-worker.js`)**: Removed the redundant outer 80× pairwise swap loop that previously overwrote `best.iterations`; now calls `evaluateDispatchSequence` once with `timeBudgetMs: 1500`, `onProgress`, and `shouldStop`.
- **Operations View (`frontend/js/views/operationsView.js`)**: Bumped Worker URL to `dispatch-worker.js?v=3.1.0` and displays `elapsed_ms` next to `Iterations` in the schedule summary line.
- **PDP Dedicated-Order Guard (`engineService.js`)**: `buildPdpCandidate` now checks `isDedicatedOrder(order)` and `required_trailer_subtype` so dedicated/Tanker orders are never inserted into active shared routes.

## [3.0.0] - 2026-12-24
### Added
- **Joint Multi-Ordering Search Engine (`frontend/js/services/engineService.js`)**:
  - Upgraded `evaluateDispatchSequence` on top of the existing architecture while keeping **100%** of the Day Cab `450 mi / 150 mi Bobtail / $150 hotel` rules and baseline candidates intact as a strict floor.
  - Added multi-ordering batch generation: Original, **EDF** (Earliest Deadline First), **Longest-Route-First**, and **Dedicated-First**.
  - For small batch counts (`<= 4`), runs **bounded exact DFS** over `(batch order × tractor × trailer)` with Day Cab hard-max pruning (cap `400` joint candidates); for larger counts (`> 4`), evaluates all alternate orderings across cost/time modes.
  - Reports real evaluated candidate count in `best.iterations` (e.g., `97` vs old `4`).
- **Extensible Dedicated Trailer Registry (`DEDICATED_TRAILER_TYPES`, `isDedicatedOrder`)**: Clean hook for future trailer types (opt in via registry or `order.dedicated_only = true`); subtype and `volume_gal` checks added to `canTrailerFitBatch` and dedicated isolation enforced inside `buildBatches`.
- **Tests**: Added `testV300JointSearchAvoids505miRescue` verifying `97` joint candidates evaluated, zero `505 mi` rescue Bobtail (`maxBobtail = 22 mi`), and net profit **`-$990.32`** (up from legacy `-$1,794.02`, saving **`$803.70`**). Updated `testV2TimingAndDualSchedules`, `testV201ParallelTimeAwareUsesIdleTractor` (`late_penalty_usd_per_order: 1000`), and `testV250ReturnHomeBobtailAndLateCountPriority` for economic-first ranking. JS **`28/28 PASS`**.

### Changed
- **Economic-First Plan Ranking (`engineService.js`, `operationsView.js`)**: Reordered `compareDispatchPlans` to prioritize net profit after fixed late penalties instead of forcing expensive empty rescues: `total_estimated_profit_usd` DESC → `late_order_count` ASC → `total_late_min` ASC → `day_cab_return_bobtail_miles` ASC. Updated Deadline Alert banner wording accordingly.
- **UI Major Version Badge (`frontend/index.html`)**: Updated `<span class="version-pill">V2</span>` → **`V3`** and page title to `Trucking Simulator V3`.
- **Dispatch Worker Cache-Bust (`operationsView.js`)**: Bumped to `dispatch-worker.js?v=3.0.0`.

## [2.8.1] - 2026-12-24
### Fixed
- **Tanker Order `load_start_min` After Check-in/BOL (`engineService.js`)**: For **Tanker legs only** (since tankers cannot pre-load), `load_start_min` now starts *after* `Check-in/BOL` finishes (`readyMin + base_dock_minutes`), e.g. `LD-0069` shows `5h 09m` instead of `4h 54m`. Dry Van logic remains completely unchanged.
- **Bobtail → Empty Trailer `Drop & Hook` Time (`engineService.js`)**: When a tractor arrives `Bobtail` and couples onto an `Empty` trailer mid-plan (e.g., `T03` picking up `TK01FG` at `SAC`), `drop_hook_minutes` (`15m`) is now applied and displayed as `Drop & Hook 15m` instead of `Turnaround (0m)`.
- **Dispatch Summary Text (`operationsView.js`)**: Added `Liquid Pump: X GPM` to the schedule summary header.
- **Dispatch Worker Cache-Bust (`operationsView.js`)**: Bumped to `dispatch-worker.js?v=2.8.1`.
- **Tests**: Added `testV281TankerLoadStartAfterBolAndEmptyDropHook` (JS **`27/27 PASS`**).

## [2.8.0] - 2026-12-24
### Added
- **2022 Wabash Brenner 6500 gal Food-Grade Tanker (`data/vehicles/trailers/wabash_brenner_2022_6500_fg_tanker.json`, `index.json`)**:
  - `manufacturer`: `Wabash` (reflecting July 2022 One Wabash brand unification), `model_name`: `Brenner 6500 gal (3A Sanitary)`, `year`: `2022`.
  - 3-level badge: **`TRAILER · Tanker · Food Grade`** (`trailer_subtype: 'Food Grade'`).
  - Specs: `6,500 gal` single-compartment insulated stainless steel, `14,700 lbs` empty (`Est`), `65,000 lbs` GVWR, `50,300 lbs` max structural payload, `~43 ft`, `$90,000` MSRP (`Est`, TruckPaper 2027 Wabash 6,500 gal sanitary reference `$89,352`). Pallet row intentionally omitted.
- **Liquid Bulk Settings (`default_settings.json`, `settingsView.js`, `storeRepo.js`)**:
  - `liquid_pump_rate_gpm`: default **`100 GPM`** (e.g. `6,000 gal` = `60m` pump + `15m Check-in/BOL`).
  - `tanker_rate_per_lb_mile`: default **`$0.00014 / lb / mi`** (~40% above Dry Van, aligned with DAT 2026 Tanker benchmark).
- **Order Form Tanker Mode (`operationsView.js`)**: Selecting `Tanker` shows `Tanker Subtype` (`Food Grade`) and `Volume (US gal)`, hides `Volume (cu ft)` and `Pallet Count`, and switches the rate label to `tanker_rate_per_lb_mile`.
- **Dedicated Tanker Dispatch Rules (`engineService.js`)**:
  - Strict `trailer_type` + `trailer_subtype` isolation and `max_volume_gal` + federal `80,000 lbs` GCWR enforcement.
  - **No consolidation / Multi-Stop / PDP** (single-order dedicated legs only).
  - **No Pre-load** (always Live Load / Live Unload timed via `liquid_pump_rate_gpm` + `Check-in/BOL`).
- **Schema `v9` Migration (`storeRepo.js`)**: Adds `009_tanker_and_liquid_settings` and preserves `trailer_subtype` / `max_volume_gal` on acquisition.
- **Tests**: Added `testV280WabashBrennerTankerRules` (JS **`26/26 PASS`**).

### Changed
- **3-Level Trailer Badges (`dealerView.js`, `fleetView.js`, `maintenanceView.js`)**: Displays `TRAILER · Tanker · Food Grade` and omits pallet counts for Tankers.
- **Dispatch Worker Cache-Bust (`operationsView.js`)**: Bumped to `dispatch-worker.js?v=2.8.0`.

## [2.7.0] - 2026-12-24
### Added
- **5th Main Tab — Maintenance (`frontend/js/views/maintenanceView.js`, `index.html`, `app.js`, `storeRepo.js`)**:
  - Supports adding/removing **both Tractors and Trailers** at **any terminal** directly inside the Maintenance tab.
  - Units in Maintenance switch to **`Maintenance`** status in Fleet (amber badge), cannot be archived while in Maintenance, and are **excluded from all dispatches** (Freight Dispatch and Equipment Repositioning).
  - Adding a unit to Maintenance automatically clears any stale unsaved dispatch/reposition preview.
  - Clicking **Inspect / Service** completes instantaneously and writes a record to `maintenance_records` with reserved future interface fields (`duration_min: 0`, `cost_usd: 0`, `status: 'Completed'`, `completed_at`, `note`) and updates `last_service_at`. Removing restores `Available`.
- **Schema `v8` Migration (`storeRepo.js`)**: Adds `008_maintenance_module` (`maintenance_records: []`).
- **Tests**: Added `testV270BreakdownOrderAndMaintenanceModule` (JS **`25/25 PASS`**).

### Changed
- **Chronological `Check-in/BOL` Stop Breakdown (`engineService.js`)**:
  - Split `base_dock_minutes` (`Check-in/BOL`) from pallet load/unload time and trailer-wait time.
  - Lists phases strictly in chronological order with **`Check-in/BOL` first** (after any trailer `Wait`), e.g. `Wait 0h 30m + Check-in/BOL 15m + Load 20m`.
  - Deduplicates `Check-in/BOL` at intermediate stops when continuing straight from unload to load at the same terminal (`Check-in/BOL 15m + Unload 20m + Load 20m`).
- **Fleet Action Lock (`fleetView.js`, `storeRepo.js`)**: Disables archiving a unit while it is in `Maintenance`.
- **Dispatch Worker Cache-Bust (`operationsView.js`)**: Bumped to `dispatch-worker.js?v=2.7.0`.

## [2.6.0] - 2026-12-24
### Removed
- **Legacy `300 mi` Day Cab Limit (`day_cab_max_miles`)**: Removed from `default_settings.json`, `settingsView.js`, `storeRepo.js` (Schema `v7` deletes legacy field), and the internal single-batch matcher in `engineService.js` (now uses `day_cab_hard_max_miles = 450`).

### Added
- **Manual Repositioning Day Cab Driver Recovery (`engineService.js`, `operationsView.js`, `default_settings.json`, `settingsView.js`)**:
  - New editable settings: `day_cab_short_recovery_miles` (default **`100 mi`**) and `day_cab_short_recovery_rate_usd_per_mile` (default **`$2.00/mi`**).
  - Charged once per Day Cab ending away from its starting terminal: `<= 100 mi` charges `min(miles × rate, hotel_fee)` (capped at **`$150`**, avoiding price inversion on routes like `OAK ↔ SAC` `81.1 mi`); `> 100 mi` charges flat **`$150`** overnight hotel fee. Sleeper and closed loops remain **`$0`**.
  - Preview KPI summary now shows `Recovery` and `Hotel` separately when applicable.
- **Order-Centric Loading Start Timestamp (`engineService.js`, `operationsView.js`)**: Added `load_start_min` (begins at trailer availability when pre-loaded) and displayed it as the start time on the order's first leg while keeping all column headers unchanged.
- **Schema `v7` Migration (`storeRepo.js`)**: Adds `007_drop_300mi_and_short_recovery`.
- **Tests**: Added `testV260ManualRecoveryCapNo300AndLoadStart` (JS **`24/24 PASS`**).

### Changed
- **Aligned Settings Layout (`settingsView.js`, `styles.css`)**: Organized all settings into 4 clean 2-column groups (`Company & HQ`, `Fuel, Rates & Speed`, `Day Cab Policy`, `Timing & Late Penalty`).
- **Operations Top Layout (`operationsView.js`, `styles.css`)**: Placed the shared map on the **left** and Operations Mode toggle buttons on the **right**, with the active workspace rendered below (both modes share `#opsMap`).
- **Dispatch Worker Cache-Bust (`operationsView.js`)**: Bumped to `dispatch-worker.js?v=2.6.0`.

## [2.5.0] - 2026-12-24
### Changed
- **Day Cab Hard Max Range (`data/default_settings.json`, `storeRepo.js`, `settingsView.js`, `engineService.js`, `operationsView.js`)**: Raised default `day_cab_hard_max_miles` from **`420`** to **`450 mi`** (Schema `v6` non-destructively migrates legacy `420` → `450`).
- **4-Tier Dispatch Ranking Priority (`engineService.js`, `core/src/dispatch.c`)**: Reordered plan comparison to prioritize **`late_order_count` ASC** first (since late chargebacks are billed per late order), followed by `total_late_min` ASC → `total_estimated_profit_usd` DESC → `day_cab_return_bobtail_miles` ASC (JS tie-breaker).
- **Dispatch Worker Cache-Bust (`operationsView.js`)**: Bumped to `dispatch-worker.js?v=2.5.0`.

### Added
- **Non-HOS Day Cab Return-Home Policy (`default_settings.json`, `settingsView.js`, `engineService.js`, `operationsView.js`)**:
  - Added editable setting **`day_cab_return_home_threshold_miles`** (default **`150 mi`**).
  - Closed loop (`end === home`): `$0` hotel fee (within `450 mi`).
  - Away from home with return distance `<= 150 mi` (and total `<= 450 mi`): auto-appends a **paid `Bobtail` return-home leg** (`driver_cpm + fuel`), `$0` hotel.
  - Away from home with return distance `> 150 mi` (within `450 mi`): compares overnight `$150` hotel vs paid `Bobtail` return-home leg and selects the cheaper option.
  - Sleeper tractors remain unaffected (`$0` hotel, no return-home Bobtail).
- **UI Summary (`operationsView.js`)**: Displays `Return Bobtail: X mi` when a Day Cab return-home leg is appended.
- **Schema `v6` Migration (`storeRepo.js`)**: Adds `006_day_cab_return_home` migration.
- **Tests**: Added `testV250ReturnHomeBobtailAndLateCountPriority` (JS **`23/23 PASS`**) and `test_v250_compare_late_count_first` (C11 **`14/14 PASS`**, 0 warnings under `-Werror`).

## [2.4.0] - 2026-12-24
### Added
- **Two New California Port Terminals (`data/terminals_ca.json`, `data/mileage_ca_matrix.json`)**: Added **`Long Beach (LB)`** and **`Oakland (OAK)`**, expanding the verified bidirectional highway matrix from 5 terminals / 10 routes to **7 terminals / 21 routes** (zero Haversine fallback).
- **Two New 2017 Kenworth T680 Tractors (`data/vehicles/tractors/kenworth_t680_2017_dc.json`, `kenworth_t680_2017_sl.json`, `index.json`)**:
  - `2017 Kenworth T680 (Day Cab)` (`PACCAR MX-13` 455 HP / 1,650 lb-ft, Eaton Fuller Advantage 10-Speed AMT, `160 gal`, `6.9 MPG`, `17,100 lbs`, `$142,000` MSRP `Est`).
  - `2017 Kenworth T680 (76" Sleeper)` (`PACCAR MX-13` 455 HP / 1,650 lb-ft, Eaton Fuller Advantage 10-Speed AMT, `200 gal`, `6.4 MPG`, `19,800 lbs`, `$155,000` MSRP `Est`).
- **Two-Tier Day Cab Range & Overnight Hotel Fee (`default_settings.json`, `storeRepo.js`, `settingsView.js`, `engineService.js`, `operationsView.js`, `core/`)**:
  - `<= 300 mi` (`day_cab_max_miles`): normal Day Cab run, no hotel fee.
  - `300 < miles <= 420 mi` (`day_cab_hard_max_miles`): allowed with fixed overnight hotel fee **`$150`** (`day_cab_hotel_fee_usd`, cost-only / Option A, deducted from net profit and shown separately as `Hotel: -$150`).
  - `> 420 mi`: strictly blocked for Day Cab (Sleeper required).
  - Applies uniformly to both **Freight Dispatch** and **Equipment Repositioning**.
- **Schema `v5` Migration (`storeRepo.js`)**: Non-destructively backfills `day_cab_hard_max_miles` (`420`) and `day_cab_hotel_fee_usd` (`150`).
- **Tests**: Added `testV240TerminalsKenworthAndHotelTier` (JS **`22/22 PASS`**) and `test_v240_day_cab_two_tier_hotel_fee` (C11 **`13/13 PASS`**, 0 warnings under `-Werror`).

### Changed
- **Dispatch Worker Cache-Bust (`operationsView.js`)**: Bumped to `dispatch-worker.js?v=2.4.0`.

## [2.3.1] - 2026-12-24
### Changed
- **Equipment Repositioning Map & Co-Located Trailer Filter (`frontend/js/views/operationsView.js`)**: Added the California 5-terminal map (`initMap`) to Repositioning mode, filtered each leg's Trailer dropdown to trailers at the selected tractor's projected terminal (tracking sequential legs), and unified the delete button label to **`Delete`**.
- **Fleet Table Cleanup (`frontend/js/views/fleetView.js`)**: Removed redundant `Move via Operations` and `SIMULATED VIN` sub-labels from table cells.
- **README (`README.md`)**: Updated version to `V2.3.1` and removed the parenthetical UI badge note under the title.
- **Dispatch Worker Cache-Bust (`operationsView.js`)**: Bumped to `dispatch-worker.js?v=2.3.1`.

## [2.3.0] - 2026-12-24
### Added
- **Tractor Terminal Stop & Wait Schedule (`engineService.js`, `operationsView.js`)**: Added `buildTractorTerminalStops()` and a dedicated sub-table under `Tractor Movement Schedule` showing every terminal stop (Origin, Intermediate, Destination) with `Arrive -> Depart / Done`, `Total Wait`, and reason breakdown (`Load`, `Pre-load · Drop & Hook`, `Wait`, `Unload`).
- **Equipment Repositioning Mode (`operationsView.js`, `engineService.js`)**: Added a mode switcher in Operations (`Freight Dispatch` | `Equipment Repositioning`) allowing manual planning of one or more `Bobtail` / `Empty` legs with chained location validation, trailer-requires-tractor enforcement, Day Cab `300 mi` limit, per-leg **`Est. Cost`** preview (`Calculate Cost & Preview`), and save via `Complete & Save Dispatch`.
- **Tests**: Added `testV230StopLogAndManualReposition` (JS **`21/21 PASS`**).

### Changed
- **Tractor Movement Schedule Clarity (`operationsView.js`)**: Removed `Dest Wait / Dock` column from the main driving table so `Depart -> Arrive` displays actual departure (`start_min`) to gate arrival (`arrive_min`, before unloading/waiting) and `Duration` shows pure `Drive Time` (`drive_min`).
- **Locked Fleet Locations (`fleetView.js`)**: Removed free manual terminal relocation controls in Fleet; locations are now strictly updated via Freight Dispatch or Equipment Repositioning.
- **Dispatch Worker Cache-Bust (`operationsView.js`)**: Bumped to `dispatch-worker.js?v=2.3.0`.

## [2.2.0] - 2026-12-23
### Added
- **Fixed Late-Order Penalty (`data/default_settings.json`, `settingsView.js`, `engineService.js`, `operationsView.js`, `core/`)**: Added configurable `late_penalty_usd_per_order` (default **`$300 / order`**). Deducted from `Estimated Profit` and displayed separately as `Late Penalty: -$XXX`. Ranking preserves `total_late_min` -> `late_order_count` -> `-net_profit`.
- **Pallet-Based Dock Service & Pre-Loading (`engineService.js`, `settingsView.js`, `core/`)**: Added configurable `base_dock_minutes` (default **`15`**), `minutes_per_pallet` (default **`2`**), and activated `drop_hook_minutes` (default **`15`**).
  - Formula: `stop_dock_min = base_dock_minutes + pallets * minutes_per_pallet` (charged once per stop; `Empty` / `Bobtail` = `0m`).
  - **Pre-load / Drop & Hook**: When a trailer is ready at origin before the tractor arrives (`t = 0` or earlier) with no cargo onboard, loading starts immediately; if finished before the tractor arrives, the tractor pays only `drop_hook_minutes`.
  - **Order Completion**: Orders are now marked complete (and checked against deadlines) **after unloading finishes** (`end_min = arrive_min + unload_min`).
- **Recommended to Reject Panel (`engineService.js`, `operationsView.js`, `core/`)**: Flags orders whose deadline is shorter than the pure physical lower bound (`load_min + direct_drive_min + unload_min`) in a warning banner without auto-deleting them.
- **Tractor-Centric Table Column (`operationsView.js`)**: Added **`Dest Wait / Dock`** column showing arrival unloading/dock duration (and a `Pre-load` badge when pre-loaded). The Order-Centric table columns remain unchanged.
- **Schema `v4` Migration (`storeRepo.js`)**: Non-destructively backfills new settings defaults and syncs existing saved Day Cab tractors to `6.8 MPG`.
- **Tests**: Added `testV220DockPreloadPenaltyAndRejects` (JS `20/20 PASS`) and `test_v220_dock_preload_penalty_and_rejects` (C11 `12/12 PASS`, 0 warnings under `-Werror`).

### Changed
- **Day Cab Fuel Economy (`data/vehicles/tractors/freightliner_cascadia_2018_dc.json`)**: Updated `2018 Freightliner Cascadia (Day Cab)` MPG from `5.9` to **`6.8 MPG`** (`Estimated`) to reflect physical regional Day Cab efficiency relative to the 72" Sleeper (`6.3 MPG`).
- **Dispatch Worker Cache-Bust (`operationsView.js`)**: Bumped to `dispatch-worker.js?v=2.2.0`.

## [2.1.1] - 2026-12-23
### Fixed
- **Day Cab Max Range Input Validation (`frontend/js/views/settingsView.js`)**: Changed `day_cab_max_miles` input step from `step="10"` to `step="1"` so `300` (and any integer value) passes HTML5 validation when paired with `min="1"`.
- **Dispatch Web Worker Cache-Busting (`frontend/js/views/operationsView.js`)**: Appended `?v=2.1.1` to `js/workers/dispatch-worker.js` so browsers do not reuse stale cached engine modules after upgrades.

### Changed
- **Fleet Category Badge Consistency (`frontend/js/views/fleetView.js`)**: Uppercased category tags (`TRACTOR` / `TRAILER`) to match the Dealer view.
- **Day Cab Model Name Formatting (`data/vehicles/tractors/freightliner_cascadia_2018_dc.json`, `README.md`)**: Renamed `Cascadia Day Cab` to `Cascadia (Day Cab)` to match the parenthesized style of the other catalog models.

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
