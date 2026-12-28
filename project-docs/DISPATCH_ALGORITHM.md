# Dispatch Algorithm — Trucking Simulator V1.0

Implemented in pure C11 (`core/src/{cost.c, allocation.c, dispatch.c}`) with a matching JS mirror (`frontend/js/services/engineService.js`) run inside a Web Worker (`frontend/js/workers/dispatch-worker.js`).

## Two-Stage Pipeline
1. **Trailer Allocation (`allocate_orders`)**
   - Strictly checks: trailer status (`Available`), origin terminal match, trailer type compatibility (`Dry Van`), remaining weight (`lbs`), remaining volume (`cu ft`), and remaining floor pallet positions (`48x40`).
   - Pass 1 consolidates orders onto an already-loaded trailer heading to the exact same destination.
   - Pass 2 assigns remaining orders to an empty compatible trailer at the origin.
   - If any order cannot be placed, allocation halts with an explicit error (no silent relocation from other terminals).
2. **Fleet Dispatch & Profit Optimization (`run_dispatch`)**
   - Groups allocations per trailer and assigns the nearest `Available` tractor using **verified road distances only**.
   - Calculates exact trip economics:
     - `Revenue = Weight × Loaded Road Distance × Rate`
     - `Driver Cost = (Empty Miles + Loaded Miles) × Driver CPM`
     - `Fuel Cost = ((Empty Miles + Loaded Miles) / Tractor MPG) × Diesel Price`
     - `Estimated Profit = Revenue − Driver Cost − Fuel Cost`
   - Generates an initial **Feasible** solution via Greedy matching, then executes pairwise-swap **Local Search** within the iteration budget.
   - Supports cooperative **Stop/Cancel** in the Web Worker while retaining the best feasible solution found.
   - Updates tractor and trailer locations to the destination terminal upon completion.

## Solution Status Rigor
- `Feasible`: valid plan satisfying all constraints.
- `Best Found`: improved heuristic solution within iteration/time budget (**NOT** claimed mathematically globally optimal).
- `Optimal`: reserved strictly for trivial single-order cases where no alternative ordering exists.
