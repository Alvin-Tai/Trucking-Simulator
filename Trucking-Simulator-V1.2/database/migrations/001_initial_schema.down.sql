-- Trucking Simulator V1.0 — Migration 001 (DOWN)
PRAGMA foreign_keys = OFF;

DROP TABLE IF EXISTS event_logs;
DROP TABLE IF EXISTS trip_cost_snapshots;
DROP TABLE IF EXISTS dispatch_trips;
DROP TABLE IF EXISTS dispatch_plans;
DROP TABLE IF EXISTS trailer_allocations;
DROP TABLE IF EXISTS freight_orders;
DROP TABLE IF EXISTS equipment_location_history;
DROP TABLE IF EXISTS consist_members;
DROP TABLE IF EXISTS consists;
DROP TABLE IF EXISTS equipment_units;
DROP TABLE IF EXISTS equipment_models;
DROP TABLE IF EXISTS route_cache;
DROP TABLE IF EXISTS company_settings;
DROP TABLE IF EXISTS terminals;
DROP TABLE IF EXISTS schema_migrations;

PRAGMA foreign_keys = ON;
