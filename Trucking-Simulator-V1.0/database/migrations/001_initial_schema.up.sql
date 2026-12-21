-- Trucking Simulator V1.0 — Migration 001 (UP)
-- Creates all core tables with foreign keys, CHECK constraints, and Consist future-proofing.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version     INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  checksum    TEXT NOT NULL,
  applied_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS terminals (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  city        TEXT NOT NULL,
  state       TEXT NOT NULL,
  lat         REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng         REAL NOT NULL CHECK (lng BETWEEN -180 AND 180),
  is_hq       INTEGER NOT NULL DEFAULT 0 CHECK (is_hq IN (0, 1)),
  is_active   INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
);

CREATE TABLE IF NOT EXISTS company_settings (
  id                      INTEGER PRIMARY KEY CHECK (id = 1),
  username                TEXT NOT NULL,
  company_name            TEXT NOT NULL,
  usdot                   TEXT NOT NULL DEFAULT '',
  kyu                     TEXT NOT NULL DEFAULT '',
  hq_terminal_id          INTEGER NOT NULL REFERENCES terminals(id),
  diesel_price_usd        REAL NOT NULL CHECK (diesel_price_usd >= 0),
  driver_cpm_usd          REAL NOT NULL CHECK (driver_cpm_usd >= 0),
  default_rate_per_lb_mi  REAL NOT NULL CHECK (default_rate_per_lb_mi >= 0),
  unit_system             TEXT NOT NULL DEFAULT 'US Customary',
  currency                TEXT NOT NULL DEFAULT 'USD',
  updated_at              TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS route_cache (
  origin_terminal_id      INTEGER NOT NULL REFERENCES terminals(id),
  destination_terminal_id INTEGER NOT NULL REFERENCES terminals(id),
  profile                 TEXT NOT NULL DEFAULT 'highway_driving',
  distance_miles          REAL NOT NULL CHECK (distance_miles >= 0),
  provider                TEXT NOT NULL,
  source_type             TEXT NOT NULL CHECK (source_type IN ('preloaded_matrix', 'api', 'manual')),
  source_url              TEXT NOT NULL DEFAULT '',
  verified_at             TEXT NOT NULL,
  PRIMARY KEY (origin_terminal_id, destination_terminal_id, profile)
);

CREATE TABLE IF NOT EXISTS equipment_models (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  model_code              TEXT NOT NULL UNIQUE,
  category                TEXT NOT NULL CHECK (category IN ('tractor', 'trailer', 'converter_dolly')),
  manufacturer            TEXT NOT NULL,
  model_name              TEXT NOT NULL,
  year                    INTEGER NOT NULL CHECK (year >= 1980),
  trailer_type            TEXT,
  specs_json              TEXT NOT NULL,
  source_url              TEXT NOT NULL,
  collected_at            TEXT NOT NULL,
  unit_system             TEXT NOT NULL,
  confidence              TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS equipment_units (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  model_id                INTEGER NOT NULL REFERENCES equipment_models(id),
  unit_number             TEXT NOT NULL UNIQUE,
  simulated_vin           TEXT NOT NULL UNIQUE CHECK (simulated_vin LIKE 'SIM-%'),
  is_simulated_vin        INTEGER NOT NULL DEFAULT 1 CHECK (is_simulated_vin = 1),
  current_terminal_id     INTEGER NOT NULL REFERENCES terminals(id),
  status                  TEXT NOT NULL CHECK (status IN (
                            'Available', 'Assigned', 'In Transit',
                            'Loading', 'Unloading', 'Maintenance', 'Archived'
                          )),
  purchase_snapshot_json  TEXT NOT NULL,
  acquired_at             TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at             TEXT
);

-- Temporary equipment consists (future Double Pup: 1 tractor + 2 pup trailers + 1 dolly)
CREATE TABLE IF NOT EXISTS consists (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Disbanded')),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  disbanded_at TEXT
);

CREATE TABLE IF NOT EXISTS consist_members (
  consist_id        INTEGER NOT NULL REFERENCES consists(id),
  equipment_unit_id INTEGER NOT NULL REFERENCES equipment_units(id),
  role              TEXT NOT NULL CHECK (role IN ('tractor', 'primary_trailer', 'dolly', 'pup_trailer')),
  sequence_order    INTEGER NOT NULL CHECK (sequence_order >= 0),
  PRIMARY KEY (consist_id, equipment_unit_id)
);

CREATE TABLE IF NOT EXISTS equipment_location_history (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  equipment_unit_id INTEGER NOT NULL REFERENCES equipment_units(id),
  consist_id        INTEGER REFERENCES consists(id),
  from_terminal_id  INTEGER REFERENCES terminals(id),
  to_terminal_id    INTEGER NOT NULL REFERENCES terminals(id),
  reason            TEXT NOT NULL CHECK (reason IN ('acquired_hq', 'manual_override', 'dispatch', 'reposition')),
  notes             TEXT NOT NULL DEFAULT '',
  changed_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS freight_orders (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  load_id                 TEXT NOT NULL UNIQUE,
  commodity               TEXT NOT NULL,
  required_trailer_type   TEXT NOT NULL,
  weight_lbs              REAL NOT NULL CHECK (weight_lbs > 0),
  volume_cuft             REAL NOT NULL CHECK (volume_cuft > 0),
  pallet_count            INTEGER NOT NULL DEFAULT 0 CHECK (pallet_count >= 0),
  origin_terminal_id      INTEGER NOT NULL REFERENCES terminals(id),
  destination_terminal_id INTEGER NOT NULL REFERENCES terminals(id),
  road_distance_miles     REAL NOT NULL CHECK (road_distance_miles > 0),
  rate_per_lb_mile        REAL NOT NULL CHECK (rate_per_lb_mile >= 0),
  revenue_usd             REAL NOT NULL CHECK (revenue_usd >= 0),
  status                  TEXT NOT NULL CHECK (status IN ('Open', 'Allocated', 'Dispatched', 'Completed', 'Cancelled')),
  created_at              TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (origin_terminal_id <> destination_terminal_id)
);

CREATE TABLE IF NOT EXISTS trailer_allocations (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id              INTEGER NOT NULL REFERENCES freight_orders(id),
  trailer_unit_id       INTEGER NOT NULL REFERENCES equipment_units(id),
  allocated_weight_lbs  REAL NOT NULL CHECK (allocated_weight_lbs > 0),
  allocated_volume_cuft REAL NOT NULL CHECK (allocated_volume_cuft > 0),
  allocated_pallets     INTEGER NOT NULL DEFAULT 0 CHECK (allocated_pallets >= 0),
  status                TEXT NOT NULL DEFAULT 'Allocated' CHECK (status IN ('Allocated', 'Unloaded', 'Cancelled')),
  allocated_at          TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (order_id, trailer_unit_id)
);

CREATE TABLE IF NOT EXISTS dispatch_plans (
  id                        INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_code                 TEXT NOT NULL UNIQUE,
  solver_status             TEXT NOT NULL CHECK (solver_status IN ('Feasible', 'Best Found', 'Optimal')),
  algorithm_name            TEXT NOT NULL,
  iterations_run            INTEGER NOT NULL DEFAULT 0 CHECK (iterations_run >= 0),
  stopped_by_user           INTEGER NOT NULL DEFAULT 0 CHECK (stopped_by_user IN (0, 1)),
  total_revenue_usd         REAL NOT NULL DEFAULT 0,
  total_driver_cost_usd     REAL NOT NULL DEFAULT 0,
  total_fuel_cost_usd       REAL NOT NULL DEFAULT 0,
  total_estimated_profit_usd REAL NOT NULL DEFAULT 0,
  status                    TEXT NOT NULL DEFAULT 'Planned' CHECK (status IN ('Planned', 'Completed', 'Cancelled')),
  created_at                TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at              TEXT
);

CREATE TABLE IF NOT EXISTS dispatch_trips (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id                 INTEGER NOT NULL REFERENCES dispatch_plans(id),
  consist_id              INTEGER REFERENCES consists(id),
  tractor_unit_id         INTEGER NOT NULL REFERENCES equipment_units(id),
  trailer_unit_id         INTEGER REFERENCES equipment_units(id),
  origin_terminal_id      INTEGER NOT NULL REFERENCES terminals(id),
  destination_terminal_id INTEGER NOT NULL REFERENCES terminals(id),
  sequence_no             INTEGER NOT NULL CHECK (sequence_no >= 1),
  distance_miles          REAL NOT NULL CHECK (distance_miles >= 0),
  distance_source         TEXT NOT NULL,
  is_empty_reposition     INTEGER NOT NULL DEFAULT 0 CHECK (is_empty_reposition IN (0, 1))
);

-- Immutable economic parameter snapshots per trip (never overwritten by future Settings edits)
CREATE TABLE IF NOT EXISTS trip_cost_snapshots (
  trip_id               INTEGER PRIMARY KEY REFERENCES dispatch_trips(id),
  rate_used             REAL NOT NULL CHECK (rate_used >= 0),
  diesel_price_used     REAL NOT NULL CHECK (diesel_price_used >= 0),
  driver_cpm_used       REAL NOT NULL CHECK (driver_cpm_used >= 0),
  mpg_used              REAL NOT NULL CHECK (mpg_used > 0),
  weight_lbs_used       REAL NOT NULL CHECK (weight_lbs_used >= 0),
  distance_miles_used   REAL NOT NULL CHECK (distance_miles_used >= 0),
  revenue_usd           REAL NOT NULL,
  driver_cost_usd       REAL NOT NULL,
  fuel_cost_usd         REAL NOT NULL,
  estimated_profit_usd  REAL NOT NULL,
  captured_at           TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS event_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  level         TEXT NOT NULL CHECK (level IN ('INFO', 'WARN', 'ERROR')),
  module        TEXT NOT NULL,
  message       TEXT NOT NULL,
  payload_json  TEXT NOT NULL DEFAULT '{}',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_equipment_terminal ON equipment_units(current_terminal_id);
CREATE INDEX IF NOT EXISTS idx_equipment_status ON equipment_units(status);
CREATE INDEX IF NOT EXISTS idx_orders_status ON freight_orders(status);
CREATE INDEX IF NOT EXISTS idx_loc_history_unit ON equipment_location_history(equipment_unit_id);
CREATE INDEX IF NOT EXISTS idx_trips_plan ON dispatch_trips(plan_id);
