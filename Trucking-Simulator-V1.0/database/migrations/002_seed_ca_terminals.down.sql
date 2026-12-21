-- Trucking Simulator V1.0 — Migration 002 (DOWN)
-- Removes only seeded matrix records safely without touching user equipment/orders.
DELETE FROM route_cache WHERE provider = 'Verified CA Matrix' AND source_type = 'preloaded_matrix';
