# Trucking Simulator — Development Roadmap

**Current Version:** **`V6.2.12`** (`Schema v21`, UI badge **`V5`**, `js/app.js?v=6.2.12`)

## Completed Phases & Milestones (已实现)
- [x] **Phase 0–3 — Foundation, Core Modules, Allocation & Dispatch (`V1.0`–`V2.x`)**:
  - Layered HTML/CSS/ES Modules frontend, pure C11 core + JS mirror, Web Worker optimizer, `Dealer` / `Fleet` / `Operations` / `Settings`, federal `80,000 lbs` GCWR, Multi-Stop LTL, PDP, Trailer Reservation Reuse, Empty Repositioning, Bobtail, Day Cab `450 / 150 / 100 mi` policy, dock/pump timing, hotel/recovery tiers, immutable snapshots.
- [x] **Phase 4 — Equipment Specialization & Aero (`V3.0`–`V3.5`)**:
  - Economic-first comparator, SA local search, multi-option plans, `Dedicated` toggle, `Parts Inventory` & `Side Skirt` kits, Food-Grade **Tanker** + mandatory CIP washout, **Reefer** 3-mode temperature fuel burn & TRU hours.
- [x] **Phase 5 — Clock, Inspections, Maintenance, Load Board & Grain Hopper (`V4.0`–`V4.11`)**:
  - Pure anchor Global Simulation Clock (`1x` default, fixed 365-day calendar, unified `Skip ▾`), `Pre-Trip` / `Post-Trip` DVIR, timed Wash & Maintenance (`PM` + `TRU Service`), real `odometer_miles`, `Cargo Value` (`$1,000` default), inline `Load ID` editing, dynamic **Load Board** (`128` commodities, `15` dual-class LTL/FTL), and **Grain Hopper** trailers.
- [x] **Phase 6.0–6.1 — Seasons, Holidays, Market Pricing & Weather Map (`V6.0.0`–`V6.1.4`)**:
  - 12-month smooth market multipliers (`0.90x–1.18x`, `0.90x` floor), `20` cycling holidays, simplified `Sun–Sat` Calendar (2-yr preview), `10` non-overlapping CA microclimate regions, dedicated Weather Map, Weather on Line 1 of road popups.
- [x] **Phase 6.2 — Incidents, Road Graph, North CA US-101 & Live Traffic (`V6.2.0`–`V6.2.12`)**:
  - FHWA-calibrated NPC Traffic Incidents (`1.0x–4.8x` weather risk, player immune), one-time closure alerts, `Detouring`/`Holding`/`Trapped` badges, `zoom >= 12` dual-line split with live NHS corridor traffic, Class 8 PM defaults (`25k/30k mi`, `30k/40k mi`, `1,500/2,000 hrs`), `New Save` auto-export (`V6.2.6`).
  - Closure color distinction (`#64748b` work vs `#991b1b` crash/weather, `V6.2.7`), effective speed ratio color/status fix (`V6.2.8`), road-snapped icon anti-overlap & lowered `severe` crash cap to max `1` concurrent (`V6.2.9`).
  - North CA **US-101** formally added to `ca.json` (**`496` nodes / `1,076` directed edges**, `V6.2.10`), `10 mi` snap distance check including pre-bound `edge_id`s (`V6.2.11`).
  - Manual Repositioning (`Equipment Repositioning`) wired to live traffic flow (`live_travel_minutes_map` + `mode: 'time'` routing + live ETA delta badges, `V6.2.12`).

## Confirmed Deferred Features (已确认但尚未实现 — Do NOT implement until requested)
1. **HOS + Driver Roster**: Utilizing existing `20` rest areas + deferred NTDAW driver perks.
2. **Cash Flow / Net-30 / Factoring + Fixed Overhead + Loans / Leases**.
3. **Insurance + CSA Safety Score + Player Crash Risk + Manual Mid-Trip Dispatch Overrides**.
4. **DVIR Defect Linkage**: Two-tier FMCSA severity (`Minor` vs `Major OOS`), defect probability linked to PM status.
5. **Desktop / iPad Packaging** *(long-term, after core gameplay stabilizes)*: **Tauri** (macOS/Windows desktop, optionally calling `core/` C11) and **PWA / Capacitor** (iPadOS); prep items: localize Leaflet CDN, migrate persistence to SQLite/files (`database/migrations/`), iPad touch-target tuning.

## Open / Under Discussion (仍在讨论 / 待验证)
- **External `ca_render.json` chunking vs graph snap**: A standalone `ca_render_split_patch.zip` was generated splitting `CA_US101_36_0_SB` (`1,024` segments, `386.62 mi`) into `~10 mi` chunks (`_C00`–`_C38`) and stripping `190` zero-length segments (`12,790 → 12,600`). Not yet merged into the main JS app; confirm whether to integrate `parent_edge_id` fallback into `operationsView.js` or adopt a GMNS-style `Link`/`Segment` split.
- **Discrepancy on US-101 filtered count**: User log reported `count: 843` vs `1,024` segments in uploaded `ca_render.json` (likely viewport clipping/filtering/snapshot mismatch).
- **C11 Core Parity**: `core/` is currently synced through **`V6.2.4`** (`17/17 PASS`); `V6.2.7–V6.2.12` JS fixes (traffic/closure UI & manual reposition live routing) are JS-side only.
- **Architecture Direction**: Consensus to refine own schema/referencing (borrowing GMNS `Link`/`Segment` and OpenLR/SharedStreets linear referencing concepts) rather than migrating to SUMO/MATSim/A/B Street.
