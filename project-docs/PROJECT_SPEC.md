# Project Specification — Trucking Simulator

**Version:** 1.2.0  
**Status:** Active (Implemented through V1.2.0)  
**Owner:** Alvin  

## 1. Overview
Trucking Simulator is a realistic US trucking company management and dispatch simulator covering **Settings**, **Dealer**, **Fleet**, and **Operations**, starting with **5 California hubs** (`LA` HQ, `SF`, `SD`, `SAC`, `FRS`) backed by verified bidirectional highway distances.

## 2. Verified Fleet Catalog (`data/dealer_catalog.json`)
| Model | Category | Key Specs | Legal Payload w/ Cascadia (`80k` GCWR) |
| --- | --- | --- | --- |
| `2018 Freightliner Cascadia Day Cab` | Tractor | DD13 450 HP, DT12, 6x4, `160 gal`, `5.9 MPG` (`Est`), `16,800 lbs` curb (`Est`), `80,000 lbs` GCWR | — |
| `2020 Utility Trailer 4000D-X Composite` | Dry Van 53' | `12,380 lbs` empty (`Est`), `65,000 lbs` GVWR (`Ver`), `4,066 cu ft` (`Ver`), `26` plt (`Est`) | **`50,820 lbs`** (struct `52,620 lbs`) |
| `2018 Wabash DuraPlate` | Dry Van 53' | `13,600 lbs` empty (`Est`), `68,000 lbs` GVWR (`Ver`), `4,050 cu ft` (`Est`), `26` plt (`Est`) | **`49,600 lbs`** (struct `54,400 lbs`) |

## 3. Core Functional Requirements (All Active in V1.2.0)
- **Settings:** Editable HQ, diesel price (`$/gal`), driver pay (`$/mi`), and freight rate (`$/lb/mi`); immutable historical snapshots preserve past profits.
- **Dealer:** Collapsible spec dropdown (`View Specifications`, collapsed by default), category/confidence badges visible outside, `Acquire to HQ` places unit at HQ with `SIM-` VIN.
- **Fleet:** Inline editable `Unit #` (`Save #`), independent terminal tracking & manual moves with audit history, archive instead of physical delete.
- **Operations:** Add/delete Open orders (completed orders protected), async Web Worker dispatch, explicit per-move trip rows (`Bobtail`, `Empty`, `Loaded` with `Pick:`/`Drop:`/`Multi-Stop`/`PDP`/`Reserved`), real-time highway map with offline Lower 48 fallback.
- **Hard Constraints:** Trailer status, terminal, type, payload, volume, pallet positions, **Federal `80,000 lbs` GCWR**, pickup-before-dropoff precedence, and verified highway miles only (no straight-line fallback).
- **Dual-Engine Parity:** Pure C11 (`core/`) and JS mirror (`frontend/js/services/engineService.js`) implement the exact same rules and dispatch algorithms.

## 4. Non-Functional & Release Standards
- Follow `project-docs/AI_DEVELOPMENT_RULES.md` (incremental `*-patch.zip` updates, strict data protection, honest test reporting, single-line `git commit -m "..."`).
- Heuristic multi-order results labeled `Feasible` / `Best Found`; `Optimal` reserved strictly for single-order cases.
