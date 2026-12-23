# Dispatch Algorithm Specification — Trucking Simulator

**Version:** 1.2.0  
**Status:** Implemented & Parity-Verified (`frontend/js/services/engineService.js` ↔ `core/src/dispatch.c`)

---

## 1. Objective & Solver Honesty

- **Primary Objective:** Maximize **Total Estimated Profit (USD)** across all open orders using verified highway distances:
  ```text
  Total Profit = Σ Revenue − Σ Driver Cost − Σ Fuel Cost
  Driver Cost  = Total Actual Miles × driver_cpm
  Fuel Cost    = (Total Actual Miles / tractor_mpg) × diesel_price
  ```
- **Solver Status Labels:**
  - `Optimal`: Used **only** for trivial single-order dispatch.
  - `Best Found`: Heuristic multi-order solution selecting the highest-profit candidate among evaluated strategies.
  - `Feasible`: Valid constraint-satisfying solution found before further improvement.
  - Never claim global mathematical optimality for multi-order heuristic plans.

## 2. Hard Constraints (Enforced on Every Leg & Stop)

1. **Equipment Availability & Type Compatibility:** Only `Available` units; trailer `trailer_type` must match order `required_trailer_type`.
2. **Real Highway Distance Only:** Missing matrix entries throw/return an error (`-20` in C11). Straight-line fallback is strictly prohibited.
3. **Trailer Capacity Limits:** Real-time onboard `weight_lbs <= trailer.max_payload_lbs`, `volume_cuft <= trailer.max_volume_cuft`, `pallets <= trailer.max_pallets`.
4. **US Interstate Federal Gross Weight Limit (`80,000 lbs` GCWR):**
   ```text
   effective_max_payload = min(
     trailer.max_payload_lbs,
     min(80000, tractor.gcwr_lbs) − tractor.curb_weight_lbs − trailer.empty_weight_lbs
   )
   ```
   - With a `16,800 lb` 2018 Freightliner Cascadia Day Cab (`80,000 lb` GCWR):
     - `2020 Utility 4000D-X Composite` (`12,380 lb` empty, `65,000 lb` GVWR): max legal cargo = **`50,820 lbs`**.
     - `2018 Wabash DuraPlate` (`13,600 lb` empty, `68,000 lb` GVWR): max legal cargo = **`49,600 lbs`**.
5. **Pickup-Before-Dropoff Precedence:** Each order's Pickup stop must appear strictly before its final Dropoff stop.
6. **Same-Stop Unload-Before-Load:** At each PDP stop, all `Drops` are unloaded first to free weight/volume/pallet capacity before loading `Pickups`.

## 3. Explicit Per-Move Leg Modeling

Every physical movement of any unit from terminal `X` to terminal `Y` is output as its own explicit trip row:

| Leg Type | Meaning | Revenue |
| --- | --- | --- |
| `Bobtail` | Tractor moving alone (no trailer) | `$0.00` |
| `Empty` | Tractor hauling an empty trailer (e.g., repositioning) | `$0.00` |
| `Loaded` | Tractor hauling cargo (`Pick:` / `Drop:` order markers shown) | Sum of dropped orders' revenues |

Revenue for each order is attributed strictly to its **Drop** leg (zero double-counting).

## 4. Three Evaluated Candidate Strategies

`evaluateDispatchSequence` (JS) and `ts_run_dispatch` (C11) evaluate all three feasible candidates and return the highest-profit result:

1. **Point-to-Point + Trailer Reuse / Empty Reposition:** Groups same-origin, same-destination orders into batches; supports reusing an inbound trailer (`Reserved after <LOAD>`) or repositioning an empty compatible trailer (`Bobtail` + `Empty`).
2. **Multi-Stop LTL + Trailer Reuse / Empty Reposition:** Consolidates same-origin, different-destination orders onto a single trailer when capacity allows; optimizes drop sequence via exact permutation (≤ 4–5 stops) or nearest-neighbor heuristic.
3. **Mid-Route PDP (Pickup & Delivery) + Joint Selection:**
   - Uses greedy insertion (testing both inserting a new stop and merging into an existing stop at the same terminal).
   - Supports **en-route pickups while partially loaded** (`LA → FRS (Pick) → SF`) and **drop-then-pickup at the same terminal** (`LA → FRS (Drop A, Pick B) → SF`).
   - **Joint `(Tractor, Trailer)` Selection (V1.1.1+):** When opening a new route, evaluates every feasible `(tractor, trailer)` pair using:
     ```text
     score = Bobtail(tractor → trailer) + Empty(trailer → origin) + Loaded(origin → destination)
     ```
     Prefers idle tractors before reusing assigned tractors, and skips any pair violating the `80,000 lb` GCWR limit.

## 5. Known Limitations & Planned Extensions

- **No time windows / HOS yet:** Without deadlines or driver Hours of Service, time is free, so the solver naturally favors serializing work onto fewer trucks when feasible.
- **All open orders are mandatory:** Unprofitable orders (detour cost > revenue) are still routed until Prize-Collecting / optional order selection is added.
- **No Drop & Hook / Relay or Double Pup consists yet.**
- **Greedy insertion order sensitivity:** Future 2-opt / swap / ALNS local search can further reduce route length on larger batches.
