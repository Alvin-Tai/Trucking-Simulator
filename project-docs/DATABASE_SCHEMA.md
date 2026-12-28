# Database Schema — Trucking Simulator V1.0

See executable SQL migrations in `database/migrations/001_initial_schema.up.sql` and `002_seed_ca_terminals.up.sql`.

## Key Entities
- `schema_migrations`: tracks applied migration version, name, checksum, timestamp.
- `terminals`: Lower 48 hub coordinates; V1.0 seeds `LA` (HQ), `SF`, `SD`, `SAC`, `FRS`.
- `company_settings`: singleton company profile (`USDOT`, optional `KYU`, HQ, diesel price, driver CPM, default rate).
- `route_cache`: bidirectional verified highway distances (`preloaded_matrix`, `api`, or `manual`). No straight-line fallback.
- `equipment_models`: Dealer specs catalog with provenance (`source_url`, `collected_at`, `unit_system`, `confidence`).
- `equipment_units`: physical fleet units with unique `unit_number`, `SIM-` prefixed `simulated_vin`, independent `current_terminal_id`, lifecycle `status` (including `Archived` — no physical deletion), and `purchase_snapshot_json`.
- `consists` & `consist_members`: temporary equipment combinations (future-proofed for `1 tractor + 2 pup trailers + 1 dolly`).
- `equipment_location_history`: audit trail of acquisitions, manual overrides, dispatches, and future repositions.
- `freight_orders`: open/allocated/dispatched/completed orders with weight, volume, pallet count, road distance, rate, revenue.
- `trailer_allocations`: many-to-one multi-order consolidation manifest.
- `dispatch_plans` & `dispatch_trips`: dispatch solver status (`Feasible` / `Best Found` / `Optimal`) and executed leg sequence.
- `trip_cost_snapshots`: immutable economic parameters captured at dispatch time (`rate_used`, `diesel_price_used`, `driver_cpm_used`, `mpg_used`).
- `event_logs`: structured diagnostics.

## Migration & Integrity Rules
- `PRAGMA foreign_keys = ON` enforced.
- `CHECK` constraints enforce non-negative economic/capacity values, valid status enums, and `SIM-` VIN prefix.
- Migrations run versioned UP scripts; DOWN scripts protect user equipment tables from accidental loss.
