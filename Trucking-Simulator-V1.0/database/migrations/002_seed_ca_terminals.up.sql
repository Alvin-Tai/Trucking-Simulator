-- Trucking Simulator V1.0 — Migration 002 (UP)
-- Seeds California 5 initial terminals, verified bidirectional road mileage matrix, and default company settings.

INSERT OR IGNORE INTO terminals (code, name, city, state, lat, lng, is_hq, is_active) VALUES
  ('LA',  'Los Angeles Terminal',   'Los Angeles',   'CA', 34.0522, -118.2437, 1, 1),
  ('SF',  'San Francisco Terminal', 'San Francisco', 'CA', 37.7749, -122.4194, 0, 1),
  ('SD',  'San Diego Terminal',     'San Diego',     'CA', 32.7157, -117.1611, 0, 1),
  ('SAC', 'Sacramento Terminal',    'Sacramento',    'CA', 38.5816, -121.4944, 0, 1),
  ('FRS', 'Fresno Terminal',        'Fresno',        'CA', 36.7378, -119.7871, 0, 1);

INSERT OR IGNORE INTO company_settings (
  id, username, company_name, usdot, kyu, hq_terminal_id,
  diesel_price_usd, driver_cpm_usd, default_rate_per_lb_mi
)
SELECT 1, 'Alvin', 'Golden State Freight LLC', 'USDOT-SIM-000001', '', id, 3.80, 0.65, 0.00010
FROM terminals WHERE code = 'LA';

-- Bidirectional verified highway distances (miles, collected 2026-12-21)
INSERT OR IGNORE INTO route_cache (origin_terminal_id, destination_terminal_id, profile, distance_miles, provider, source_type, source_url, verified_at)
SELECT a.id, b.id, 'highway_driving', m.dist, 'Verified CA Matrix', 'preloaded_matrix', m.url, '2026-12-21'
FROM (
  SELECT 'LA' AS orig, 'SF' AS dest, 383.5 AS dist, 'https://www.rome2rio.com/s/Los-Angeles/San-Francisco' AS url
  UNION ALL SELECT 'LA', 'SD',  120.8, 'https://www.rome2rio.com/s/Los-Angeles/San-Diego'
  UNION ALL SELECT 'LA', 'SAC', 380.0, 'https://www.rome2rio.com/s/Los-Angeles/Sacramento-CA'
  UNION ALL SELECT 'LA', 'FRS', 220.2, 'https://www.rome2rio.com/s/Los-Angeles/Fresno'
  UNION ALL SELECT 'SF', 'SD',  504.1, 'https://www.rome2rio.com/s/San-Francisco/San-Diego'
  UNION ALL SELECT 'SF', 'SAC',  93.3, 'https://www.rome2rio.com/s/San-Francisco/Sacramento-CA'
  UNION ALL SELECT 'SF', 'FRS', 184.2, 'https://www.rome2rio.com/s/San-Francisco/Fresno'
  UNION ALL SELECT 'SD', 'SAC', 505.0, 'https://www.drivebestway.com/mileage-chart-with-distances-between-cities/us-california/'
  UNION ALL SELECT 'SD', 'FRS', 339.9, 'https://www.rome2rio.com/s/San-Diego/Fresno-CA'
  UNION ALL SELECT 'SAC','FRS', 169.6, 'https://www.rome2rio.com/s/Fresno-CA/Sacramento'
) m
JOIN terminals a ON a.code = m.orig
JOIN terminals b ON b.code = m.dest;

INSERT OR IGNORE INTO route_cache (origin_terminal_id, destination_terminal_id, profile, distance_miles, provider, source_type, source_url, verified_at)
SELECT b.id, a.id, 'highway_driving', m.dist, 'Verified CA Matrix', 'preloaded_matrix', m.url, '2026-12-21'
FROM (
  SELECT 'LA' AS orig, 'SF' AS dest, 383.5 AS dist, 'https://www.rome2rio.com/s/Los-Angeles/San-Francisco' AS url
  UNION ALL SELECT 'LA', 'SD',  120.8, 'https://www.rome2rio.com/s/Los-Angeles/San-Diego'
  UNION ALL SELECT 'LA', 'SAC', 380.0, 'https://www.rome2rio.com/s/Los-Angeles/Sacramento-CA'
  UNION ALL SELECT 'LA', 'FRS', 220.2, 'https://www.rome2rio.com/s/Los-Angeles/Fresno'
  UNION ALL SELECT 'SF', 'SD',  504.1, 'https://www.rome2rio.com/s/San-Francisco/San-Diego'
  UNION ALL SELECT 'SF', 'SAC',  93.3, 'https://www.rome2rio.com/s/San-Francisco/Sacramento-CA'
  UNION ALL SELECT 'SF', 'FRS', 184.2, 'https://www.rome2rio.com/s/San-Francisco/Fresno'
  UNION ALL SELECT 'SD', 'SAC', 505.0, 'https://www.drivebestway.com/mileage-chart-with-distances-between-cities/us-california/'
  UNION ALL SELECT 'SD', 'FRS', 339.9, 'https://www.rome2rio.com/s/San-Diego/Fresno-CA'
  UNION ALL SELECT 'SAC','FRS', 169.6, 'https://www.rome2rio.com/s/Fresno-CA/Sacramento'
) m
JOIN terminals a ON a.code = m.orig
JOIN terminals b ON b.code = m.dest;
