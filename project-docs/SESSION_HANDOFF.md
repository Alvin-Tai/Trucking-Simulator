# Session Handoff — Trucking Simulator

**Last Updated:** 2026-12-23  
**Current Project Version:** **V1.2.0**  
**Repository:** `https://github.com/Alvin-Tai/Trucking-Simulator` (branch: `main`)  
**Local User Path:** `/Users/alvin/Documents/myprojects/Trucking-Simulator/Trucking-Simulator-V1.0`  
**Target Environment:** macOS Intel `x86_64` (`git 2.39.5`, `Apple clang 17.0.0`, `sqlite3 3.45.3`, `Node.js` via `nvm`, VS Code; Homebrew skipped on Intel)

> **Instructions for the Next AI Window:**  
> Read `project-docs/AI_DEVELOPMENT_RULES.md` and this file first. Treat actual local files and Git history as the source of truth. Follow the **incremental patch-only workflow** below — NEVER overwrite the entire project unless explicitly asked.

---

## 1. Team & Role Split

- **Project Owner (Alvin):** First-year Computer Science student. Makes all product decisions; prefers concise, beginner-friendly Chinese explanations.
- **ChatGPT:** Technical architect, coordinator, and reviewer.
- **Gemini:** Implementation engineer (code, tests, debugging, patch ZIP packaging, documentation updates).

## 2. Mandatory Working Mode (Replicate Exactly)

1. **Discuss first when requested:** When the owner says they are still discussing requirements, remember ideas without modifying code until given the explicit go-ahead.
2. **Incremental patch-only delivery (`*-patch.zip`):**
   - Modify **only** files strictly related to the requested change.
   - Never touch `user-data/` or unrelated files (and never delete repo artifacts unless explicitly authorized).
   - Always update `README.md` and `CHANGELOG.md` for functional changes.
   - Deliver **only** modified/new files in `Trucking-Simulator-Vx.y.z-patch.zip` preserving exact relative paths.
   - Always provide apply steps: `unzip -o ~/Downloads/<patch.zip> -d .`, confirm `bash start.command` is running, and hard-refresh browser with **`Cmd + Shift + R`**.
3. **Always include a single-line `git commit -m "..."`** covering the update (do NOT commit/push directly).
4. **Semantic Versioning (`MAJOR.MINOR.PATCH`):** Related optimizations in one batch can share a `MINOR` version; small fixes/refinements use `PATCH`.
5. **Honesty & rigor:**
   - Never claim unrun tests passed; report exact commands and actual counts.
   - Never label heuristic dispatch results as globally mathematically optimal (`Feasible` / `Best Found`; `Optimal` only for trivial single-order cases).
   - Never silently substitute straight-line distance for verified highway miles.
   - Never fabricate vehicle specifications; mark every field `Verified`, `Estimated`, or `User Defined`.

## 3. Completed Milestones (Up to V1.2.0)

| Version | Date | Key Changes |
| --- | --- | --- |
| `V1.0.0` | 2026-12-21 | Standalone project: Settings, Dealer, Fleet, Operations, C11 core, SQLite migrations (`001`/`002`), verified CA 5-terminal highway matrix, offline Lower 48 GeoJSON map, JSON backup/restore. |
| `V1.0.1` | 2026-12-21 | Added **Delete** button for Open freight orders; moved editable **Unit #** (`Save #`) from Dealer to Fleet. |
| `V1.0.2` | 2026-12-22 | Split tractor `Bobtail` deadhead into explicit standalone trip rows; fixed negative currency format (`-$491.75`). |
| `V1.1.0` | 2026-12-22 | **Multi-Stop LTL** consolidation, **PDP** en-route pickup & drop-then-pickup, trailer reuse (`Reserved`), empty reposition (`Empty`), explicit `Pick:`/`Drop:`/`Multi-Stop`/`PDP` badges, removed `(Every X → Y Move = 1 Leg)` from **Dispatched Trips** heading. |
| `V1.1.1` | 2026-12-22 | **Joint `(Tractor, Trailer)` selection** in `buildPdpCandidate` (minimizes `Bobtail + Empty + Loaded` combined distance; prefers idle tractors). |
| `V1.1.2` | 2026-12-23 | Dealer specs wrapped in collapsible `<details>` (`View Specifications`, collapsed by default; badges stay outside); removed Utility `model_note`; added **`2018 Wabash DuraPlate (53 ft Dry Van)`** aligned 1-to-1 with Utility specs schema. |
| `V1.2.0` | 2026-12-23 | **Federal `80,000 lbs` GCWR gross weight limit** enforced on every load, batch, and PDP leg (`curb_weight + empty_weight + cargo <= min(80000, gcwr)` AND `cargo <= max_payload_lbs`); non-destructive backfill in `storeRepo.js`; **full C11 core parity** synced across `core/include/trucking_core.h`, `core/src/allocation.c`, `core/src/dispatch.c`, and `core/tests/test_core.c`. |

## 4. Verified Baseline Data

- **5 California Terminals (HQ: `LA`):** `LA`, `SF`, `SD`, `SAC`, `FRS`.
- **Bidirectional Highway Distance Matrix (miles, collected 2026-12-21):**
  - `LA–SF`: `383.5` | `LA–SD`: `120.8` | `LA–SAC`: `380.0` | `LA–FRS`: `220.2`
  - `SF–SD`: `504.1` | `SF–SAC`: `93.3` | `SF–FRS`: `184.2`
  - `SD–SAC`: `505.0` | `SD–FRS`: `339.9` | `SAC–FRS`: `169.6`
- **Default Economic Settings (`User Defined / Editable`):** Diesel `$3.80/gal`, Driver CPM `$0.65/mi`, Rate `$0.00010/lb/mi`.
- **Dealer Catalog (`data/dealer_catalog.json`):**
  1. `2018 Freightliner Cascadia Day Cab` (`TRAC-FL-CAS-2018-DC`): DD13 450 HP, DT12, 6x4, 160 gal, `5.9 MPG` (`Est`), `16,800 lbs` curb (`Est`), `80,000 lbs` GCWR, `$135,000` MSRP (`Est`).
  2. `2020 Utility Trailer 4000D-X Composite (53 ft Dry Van)` (`TRL-UTIL-4000DX-53-DV`): `12,380 lbs` empty (`Est`), `65,000 lbs` GVWR (`Ver`), `52,620 lbs` struct payload (`Est`), **`50,820 lbs` legal w/ Cascadia**, `4,066 cu ft` (`Ver`), `26` plt (`Est`), `$42,000` MSRP (`Est`, new estimate).
  3. `2018 Wabash DuraPlate (53 ft Dry Van)` (`TRL-WAB-DURA-2018-53-DV`): `13,600 lbs` empty (`Est`), `68,000 lbs` GVWR (`Ver`), `54,400 lbs` struct payload (`Est`), **`49,600 lbs` legal w/ Cascadia**, `4,050 cu ft` (`Est`), `26` plt (`Est`), `$18,990` (`Est`, late-2026 used market median asking price).

## 5. Latest Verified Test Results (V1.2.0)

- **C11 Core:** `gcc -std=c11 -Wall -Wextra -Werror -O2 -Icore/include core/src/cost.c core/src/allocation.c core/src/dispatch.c core/tests/test_core.c -lm -o /tmp/test_core && /tmp/test_core` → **8 / 8 PASS** (0 warnings).
- **JS Suite:** `node tests/test_js_suite.mjs` → **15 / 15 PASS**.
- **SQLite Migration:** `python3 tests/test_sqlite_migration.py` → **PASS** (`001`/`002` UP/DOWN, FK, `CHECK`, user data preservation).

## 6. Known Minor Issues (Not Yet Fixed)

1. **Dealer price basis mismatch:** Utility's `msrp_usd` (`42000`) is a *new* estimate, while Wabash's `msrp_usd` (`18990`) is a *2026 used* median asking price. Should be aligned (both new MSRP, or split into `msrp_usd` + `used_market_price_usd`).
2. **Dealer table badge clipping:** In 2-column `.grid-auto` layout, long yellow `Estimated (...)` badges wrap narrowly and clip on the right edge inside the expanded spec table.
3. **WASM binary not compiled:** Emscripten (`emcc`) is not installed in the sandbox; frontend runs `js-mirror` via `wasmAdapter.js` while `core/` C11 is kept in full parity ready for compilation when `emcc` is available locally.

## 7. Agreed Backlog / Future Optimization Ideas (Do NOT Implement Until Approved)

1. **Profitable Order Selection / Prize-Collecting VRP:** Allow skipping unprofitable orders whose marginal detour cost exceeds revenue (e.g., tiny `20 lb` `LD-0028` earned `~$0.19` but added `$116.21` detour).
2. **Time Windows & Driver HOS:** Adding pickup/delivery deadlines and DOT Hours of Service will naturally trigger multi-truck parallel dispatch instead of sending 1 truck sequentially.
3. **Multi-Unit Parallel Split Comparison & Local Search (2-opt / Swap):** Reduce sensitivity to order input order and compare 1-truck vs. multi-truck parallel routes explicitly.
4. **Drop & Hook / Relay:** Trailer handoff between tractors at hubs (requires time/ETA modeling).
5. **Double Pup Trailers (2 × 28 ft + converter dolly):** Requires expanding consist model beyond 1 tractor + 1 trailer, with updated MPG/weight/regulatory constraints.

## 8. Common Gotchas

- **Chrome serving old UI after patching:** Confirm `bash start.command` is actually running on port `8000`, then press **`Cmd + Shift + R`** in Chrome to bypass disk cache.
- **macOS Gatekeeper blocking `start.command`:** Run `bash start.command`, or clear quarantine once via `xattr -d com.apple.quarantine start.command && chmod +x start.command`.
- **GitHub URL browsing:** Direct static fetches may be blocked; use the interactive browser tool when reading the repo.
