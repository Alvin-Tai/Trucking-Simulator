# Session Handoff — Trucking Simulator V7.4.2

- **Current Version**: **`V7.4.2`** (`Schema v22`, `js/app.js?v=7.4.1`, UI header badge displays major version **`V7`** only).
- **Road Graph (`data/roads/states/ca.json`)**: **`496` nodes / `1,076` directed edges** (`8` CA terminals, `20` rest areas, `10` tractors, `8` trailers, `128` commodities, `20` holidays, `16` CA microclimate regions).
- **Verified Tests (2026-12-30)**: JS integration **`54/54 PASS`**, C11 core (`core/`, synced through `V6.2.4`) **`17/17 PASS`** (zero warnings under `-std=c11 -O2 -Wall -Wextra -Werror`), SQLite migration **`PASS`**.
- **Environment Target**: macOS Intel (`x86_64`) + VS Code + Python 3 / Node.js 18+ (`bash start.command` or `npm start`).

## Non-Negotiable Workflow & Constraints
- **Incremental Patches Only**: User maintains the base project locally; deliver ONLY modified/new files (`*-patch.zip` preserving relative paths). Never overwrite `user-data/`.
- **Docs & Git Every Release**: Always update **`README.md`**, **`CHANGELOG.md`**, and relevant **`project-docs/`** on functional changes, and provide local apply steps (`unzip -o`, `bash start.command`, `Cmd + Shift + R`) + ready-to-copy single-line **`git commit -m "..."`**.
- **UI & Pricing Rules**: UI badge shows major version only (`V5`). Vehicles/parts use new-vehicle MSRP (`msrp_usd`) with `Verified`/`Estimated`/`User Defined` labels. Keep existing Tanker `Clean`/`Dirty` badges. Do **not** bring up Dealer "Estimated badge clipping".
- **No Unrequested Edits**: Do not modify code during discussion-only turns; do not implement deferred roadmap items until explicitly approved.

## Recently Completed (`V6.2.7`–`V6.4.0`)
- **`V6.4.0`**: Expanded CA weather microclimates from `10` to `16` regions (preserving all 10 legacy IDs, adding 6 pass/sub-basin zones); replaced hand-coded `if/else` in `getRegionForCoord()` with single-source ray-casting Point-in-Polygon; added deterministic North/Central/South synoptic front coupling (`getSynopticFrontFactor`, incl. storm fronts, ridges, and SoCal Santa Ana winds); extended blizzard closure eligibility to `I-5`/`CA-58`/`I-15` passes.
- **`V6.3.0`**: Recalibrated `WEATHER_DEFS` `speedMult` to California `55 mph` truck baseline; extracted shared `getEffectiveEdgeSpeedInfo()` so legend counts, popups, and map colors match 1:1; added smooth peak curve (`getPeakCurveFactor`), metro-core vector tidal flow (`getTidalBias`), and 2-hop upstream queue spillback (`buildUpstreamSpillbackMap`); fixed `README.md` version and `1,076` edge count.
- **`V6.2.7`–`V6.2.9`**: Fixed `incident_closed`/`weather_closed` road coloring (`#64748b` work vs `#991b1b` crash/weather), effective speed ratio status/color (`<55%` red / `<85%` yellow), road-snapped icon anti-overlap, lowered `severe` crash cap (`1.5%` / `3.5%` bad wx, max `1` concurrent full closure).
- **`V6.2.10`–`V6.2.11`**: Added North CA **US-101** (`+23` nodes / `+46` edges) to `ca.json`; enforced `10 mi` snap distance cap in `getMergedRenderChains()` even when `edge_id` already exists in `ca.json`.
- **`V6.2.12`**: Wired **Manual Repositioning (`Equipment Repositioning`)** to live traffic flow (`live_travel_minutes_map` + `roadGraph.getDistance(..., { mode: 'time' })` + `Route Preview` & `Makespan (Live)` traffic delta badges).

## Confirmed Deferred Roadmap (Do NOT Implement Until Approved)
1. **HOS + Driver Roster** (20 rest areas + NTDAW driver perks).
2. **Cash Flow / Net-30 / Factoring + Fixed Overhead + Loans / Leases**.
3. **Insurance + CSA Safety Score + Player Crash Risk + Manual Mid-Trip Dispatch Overrides**.
4. **DVIR Defect Linkage** (`Minor` vs `Major OOS`, PM-scaled probability).
5. **Desktop / iPad Packaging** (future: Tauri desktop, PWA/Capacitor iPadOS; localize Leaflet CDN, SQLite persistence, touch targets).

## Open Issues / Under Discussion
- **`ca_render.json` US-101 consolidation**: Uploaded `ca_render.json` (`usdot_nhs_render_v595`) has `1,024` segments (`386.62 mi`, `19` zero-length) under a single `CA_US101_36_0_SB` (total `190` zero-length across `12,790` segments). A standalone `ca_render_split_patch.zip` (`12,600` segments, `518 → 589` IDs) was generated, but not yet wired into `operationsView.js` (`parent_edge_id` fallback). User console previously showed `count: 843` vs `1,024` in file (unresolved filter/snapshot diff).
- **Local Verification**: Confirm `V6.2.12` and North CA US-101 rendering on user's local macOS Intel instance after applying patches.
- **Doc Drift Note**: `README.md` line 7 still mentions `1030` edges instead of `1076` (left untouched to avoid modifying unrelated files during doc-only handoff).
