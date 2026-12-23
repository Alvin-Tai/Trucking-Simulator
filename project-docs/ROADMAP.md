# Roadmap — Trucking Simulator

**Current Version:** **V1.2.0** (updated 2026-12-23)

## Completed Phases

- [x] **Phase 0 — Project Foundation:** Repo setup, AI development rules, macOS Intel toolchain, verified California 5-terminal highway matrix, initial vehicle catalog research.
- [x] **Phase 1 — Core Application (`V1.0.0`–`V1.0.1`, `V1.1.2`):** Settings, Dealer (collapsible specs + `2018 Wabash DuraPlate`), Fleet (inline editable `Unit #`, independent locations, archive), Operations (delete Open orders), offline Lower 48 GeoJSON map, JSON backup/restore.
- [x] **Phase 2 — Cargo & Equipment Allocation (`V1.0.0`–`V1.2.0`):** Compatibility, weight, volume, pallet checks, and **Federal `80,000 lbs` GCWR** combined gross weight enforcement (`curb_weight + empty_weight + cargo <= min(80000, gcwr)`).
- [x] **Phase 3 — Dispatch & Profit Estimation (`V1.0.2`–`V1.2.0`):**
  - Explicit per-move trip legs (`Bobtail`, `Empty`, `Loaded`) with negative currency formatting fix.
  - Multi-Stop LTL consolidation, Trailer Reuse (`Reserved`), Empty Repositioning (`Empty`).
  - Mid-route PDP (en-route pickup & same-stop unload-before-load).
  - Joint `(Tractor, Trailer)` pair selection.
  - Full **C11 (`core/`) ↔ JS (`engineService.js`) parity** verified (`8/8` C11 tests, `15/15` JS tests, SQLite migration passing).

## Planned / Pending Phases

- [ ] **Phase 4 — Reliability, UI Polish & WASM Build:**
  - Align Dealer `msrp_usd` vs. `used_market_price_usd` price basis between Utility (new est.) and Wabash (used est.).
  - Fix Dealer 2-column expanded spec table badge clipping/wrapping.
  - Compile `core/` C11 to `.wasm` via Emscripten (`emcc`) on local machine to replace `js-mirror` runtime.
- [ ] **Phase 5 — Profit & Route Quality Enhancements (Backlog):**
  - Profitable Order Selection / Prize-Collecting VRP (skip orders where detour cost > revenue).
  - Multi-unit parallel split candidates & 2-opt / swap local search.
  - Time Windows & Driver Hours of Service (HOS) constraints.
- [ ] **Phase 6 — Advanced Equipment & Operations:**
  - Drop & Hook / Relay trailer handoffs at hubs.
  - Double Pup Trailers (`1` tractor + `2 × 28 ft` pups + converter dolly) using `consists` / `consist_members`.
  - Additional trailer types (Reefer, Flatbed), maintenance, insurance, and accounting ledgers.
- [ ] **Phase 7 — Platform Expansion:**
  - Progressive Web App (PWA), iPad/tablet responsive polish, and offline caching improvements.
