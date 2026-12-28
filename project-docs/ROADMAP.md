# Trucking Simulator — Development Roadmap

**Current Version:** **`V4.7.0`** (`Schema v20`, UI badge **`V4`**)

## Completed Phases & Milestones
- [x] **Phase 0–3 — Foundation, Core Modules, Allocation & Dispatch (`V1.0`–`V2.x`)**:
  - Layered HTML/CSS/ES Modules frontend, pure C11 core + JS mirror, Web Worker optimizer, verified CA highway matrix (`no straight-line fallback`), `Dealer` / `Fleet` / `Operations` / `Settings`, federal `80,000 lbs` GCWR, Multi-Stop LTL, PDP, Trailer Reservation Reuse, Empty Repositioning, Bobtail, Day Cab `450 / 150 / 100 mi` policy, dock/pump timing, hotel/recovery tiers, and immutable snapshots.
- [x] **Phase 4 — Reliability, Equipment Specialization & UX (`V3.0`–`V3.5`)**:
  - Economic-first joint search comparator, large-order SA local search, multi-option plans, `Dedicated` toggle, `Parts Inventory` & `Side Skirt` aero kits, **Tanker (`Food Grade`)** & mandatory washout closure, **Reefer** trailers with Carrier/Thermo King TRU units & 3-mode temperature fuel burn (`Ambient` / `Chilled` / `Frozen`).
- [x] **Phase 5 — Real-Time Simulation Clock, Inspections, Maintenance & Calendar (`V4.0`–`V4.7.0`)**:
  - `V4.0–V4.2`: Pure anchor Global Simulation Clock, `Active Dispatches (N)`, collapsible history, timed Food-Grade Tanker Washout.
  - `V4.3.0`: Unified timed Exterior Truck Wash (`Tractor 30m/$52`, `Trailer 25m/$35`).
  - `V4.4.0–V4.4.1`: Order Time Windows (`Today..+7d`), `Pre-Trip Check` (`15m`), pre-departure `Cancel Dispatch`, absolute clock timestamps across plan previews.
  - `V4.5.0`: Real TMS 4-group `Create Freight Order` form, `Post-Trip Check / DVIR` (`15m`, excluded from late status).
  - `V4.5.1`: General `dedupeBatchOrderings()` (`<= 4` batch permutations across all trailer types) + single `Check-in/BOL` per terminal stop.
  - `V4.6.0`: Real `odometer_miles`, Reefer `tru_engine_hours` (`100%` Chilled/Frozen, `25%` Ambient), timed `PM Service` (`Tractor 180m/$450`, `Trailer 120m/$250`), independent timed `TRU Service` (`120m/$350`), informational PM badges only.
  - **`V4.7.0`**: Fixed 365-day calendar clock (`Mon, Jan 1 · 00:00`, no year, Feb 28 days), unified **`Skip ▾`** menu (`+1h / +4h / +1d / +1w / +1mo / Next Event`), Fleet dedicated **`Odometer / TRU`** column, `Cargo Value` (`declared_value_usd`, default `$1,000`), inline `Load ID` editing in `Open Freight Orders`, and **C11 core sync (`16/16 PASS`)**.

## Planned Next Features (Discussed — Pending Approval)
1. **Load Board (Dynamic Order Pool)**:
   - California industry-matched load pool (`LA/LB` port freight, `FRS` agriculture/food-grade liquids, `SF/OAK/SD/SAC` retail/cold-chain) with `$/mi` (RPM) ±15–25% fluctuation, clock-based refresh/expiry, filters, and `Accept Load` feeding `Open Freight Orders` (keeping manual order creation).
2. **Pre-Trip / Post-Trip DVIR Defect Linkage (`V4.7` design paused)**:
   - Two-tier FMCSA severity: **`Minor`** (lights/wipers/mudflap — log & keep running with yellow badge) vs **`Major / OOS`** (brakes/tires/steering/TRU failure/Tanker valve leak — lock until repaired).
   - Defect probability linked to V4.6.0 PM status (`OK` → `PM Due Soon` → `PM Overdue`).
   - Manual `Remove` in `Maintenance` serves as *Mechanic Sign-off*; includes a `Settings` toggle / rate multiplier.
3. **Seasons & Months**:
   - Light seasonal derivation (`Winter` / `Spring` / `Summer` / `Fall`) built on the V4.7.0 365-day calendar + selectable starting/override month in `Settings`.
4. **Realism / Exception Management (`V5.0`)**:
   - Toggleable `Off / Realistic` mode in `Settings`: rush-hour traffic speed multiplier (`LA/LB/SF/OAK/SD`), weather/incidents, road closures (`I-5 Grapevine` winter snow/detour), and roadside breakdowns (`Roadside Service` vs `Rescue Bobtail`).
5. **Insurance & Claims**:
   - Build on `declared_value_usd` (e.g., standard `$100,000` cargo insurance coverage, excess value warnings, cold-chain spoilage / tanker contamination claims).

## Long-Term Expansion
- Double Pup / Converter Dolly consists
- Driver Management & Hours of Service (HOS)
- Full Financial / Accounting module (cash balance, loans, asset depreciation)
- Hazmat classifications, DOT placards & route restrictions
- Additional US hubs beyond California
- Local Emscripten `.wasm` binary build, optional `@sqlite.org/sqlite-wasm` OPFS backend, PWA / iPad packaging
