# Changelog

All notable changes to **Trucking Simulator** are documented here.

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
