# Database Schema — Trucking Simulator V6.2.12

SQLite migrations live in `database/migrations/001_initial_schema.up.sql` and `002_seed_ca_terminals.up.sql` (verified via `tests/test_sqlite_migration.py`). Runtime browser storage uses `localStorage` (`trucking_simulator_v1_state`) at **Schema `v21`** with non-destructive sequential migrations (`001`–`020`) and one-click JSON export/import backup.

## Key Runtime Entities (`Schema v21`)
- **`schema_version` / `migrations`**: Tracks sequential migrations through **`020_declared_value_and_calendar_clock`**.
- **`sim_clock`**: Pure anchor-based Global Simulation Clock (`anchor_sim_min`, `anchor_real_ts`, `sim_time_min`, `is_paused`, `time_scale`). Fixed 365-day calendar (`no year`, February fixed at `28` days), displayed as `Mon, Jan 1 · 00:00`.
- **`settings`**: Singleton company & economic parameters (`USDOT`, optional `KYU`, `hq_terminal_code` default `LA`, `diesel_price_usd_per_gal` default `$6.50`, `reefer_diesel_price_usd_per_gal` `$5.90`, `reefer_ambient_fuel_burn_gph` `0.2`, `driver_cpm_usd` `$0.65`, Dry Van / Tanker / Reefer rates, `avg_speed_mph` `45`, Day Cab policy `450 / 150 / 100 mi` & `$150` hotel / `$2.00/mi` recovery, dock timing `base_dock_minutes: 15`, `minutes_per_pallet: 2`, `drop_hook_minutes: 15`, `liquid_pump_rate_gpm: 100`, `pre_trip_minutes: 15`, `post_trip_minutes: 15`, wash durations/costs, and V4.6.0 PM / TRU service thresholds/durations/costs).
- **`equipment_units`**: Physical fleet units (independent location & lifecycle status: `Available`, `In Transit`, `Maintenance`, `Washing`, `Archived`):
  - Shared: `unit_number`, `SIM-` prefixed `simulated_vin`, `current_terminal`, `purchase_snapshot`, **`odometer_miles`**, **`last_pm_miles`**, `active_wash`, `active_maintenance`, `maintenance_completed`, `exterior_wash_completed`.
  - Tractors: `cab_type` (`Day Cab` / `Sleeper`), `mpg`, `curb_weight_lbs`, `gcwr_lbs`, reserved `available_at_min`, `hos_drive_used_min`, `rest_until_min`.
  - Trailers: `trailer_type` (`Dry Van` / `Reefer` / `Tanker`), optional `trailer_subtype` (`Food Grade`), `empty_weight_lbs`, `max_payload_lbs`, `max_volume_cuft`, `max_pallets`, `has_side_skirt`, `skirt_weight_lbs`, `skirt_fuel_bonus_pct`.
  - Tanker extras: `max_volume_gal`, `tank_clean_status` (`Clean` / `Dirty`), `last_cargo_commodity`, `last_washed_at`.
  - Reefer extras: `reefer_unit_brand`, `reefer_unit_model`, `reefer_unit_label`, `reefer_fuel_tank_gal`, `reefer_fuel_burn_gph`, **`tru_engine_hours`**, **`last_tru_pm_hours`**, `tru_service_completed`, `last_tru_service_at`.
- **`parts_inventory`**: Global company stock for aero parts (`Side Skirt`, qty, specs snapshot).
- **`freight_orders`**: Auto-generated unique `load_id` (`LD-xxxx`, inline-editable while `Open`, locked once dispatched), `commodity`, `required_trailer_type`, `required_trailer_subtype`, `temp_mode` (`Ambient` / `Chilled` / `Frozen`), `dedicated_only`, `weight_lbs`, `volume_cuft`, `pallet_count`, `volume_gal`, **`declared_value_usd`** (default **`$1,000`**), `origin_terminal`, `destination_terminal`, `road_distance_miles`, `rate_per_lb_mile`, `revenue_usd`, `earliest_pickup_min` / `pickup_at_min`, `delivery_due_min` / `deadline_abs_min`, `due_in_hours`, `status` (`Open` / `In Progress` / `Completed`).
- **`active_dispatches`**: Live `In Progress` plans anchored to `sim_time_min` with per-trip `pre_trip_start_min` / `pre_trip_end_min`, `load_start_min`, `start_min`, `arrive_min`, `end_min`, `post_trip_start_min` / `post_trip_end_min`.
- **`dispatch_history`**: Immutable completed plan snapshots (`solver_status`, legs, revenue, driver cost, fuel cost, late count/minutes, estimated profit).
- **`location_history`**, **`maintenance_records`**, **`wash_records`**: Audit logs preserving meter readings (`odometer_at_service`, `tru_hours_at_service`), durations, and costs.

## Offline Reference Data (`data/`)
- `terminals_ca.json`: California **7-terminal** hub network (`LA` HQ, `SF`, `SD`, `SAC`, `FRS`, `LB`, `OAK`), with `has_tank_washout` flags.
- `mileage_ca_matrix.json`: **21** bidirectional verified highway routes (no straight-line fallback).
- `vehicles/`, `parts/`, `reefer_units/`: Modular JSON catalogs with new-vehicle MSRP (`msrp_usd`) and provenance tags (`Verified` / `Estimated` / `User Defined`).

## SQLite Migration & Integrity Rules
- `PRAGMA foreign_keys = ON` enforced.
- `CHECK` constraints enforce non-negative economic/capacity values, valid status enums, and `SIM-` VIN prefix.
- Migrations run versioned UP scripts; DOWN scripts protect user equipment tables from accidental loss.
