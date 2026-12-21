#!/usr/bin/env python3
"""
Validates SQLite migrations (001 & 002), foreign keys, CHECK constraints,
snapshot preservation, and UP/DOWN integrity using Python stdlib sqlite3.
"""
import os
import sqlite3
import tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
M001_UP = os.path.join(ROOT, "database", "migrations", "001_initial_schema.up.sql")
M001_DOWN = os.path.join(ROOT, "database", "migrations", "001_initial_schema.down.sql")
M002_UP = os.path.join(ROOT, "database", "migrations", "002_seed_ca_terminals.up.sql")
M002_DOWN = os.path.join(ROOT, "database", "migrations", "002_seed_ca_terminals.down.sql")


def read_sql(path):
    with open(path, "r", encoding="utf-8") as f:
        return f.read()


def main():
    with tempfile.TemporaryDirectory() as tmp:
        db_path = os.path.join(tmp, "test_trucking.sqlite")
        conn = sqlite3.connect(db_path)
        conn.execute("PRAGMA foreign_keys = ON;")

        # Migration 001 UP
        conn.executescript(read_sql(M001_UP))
        # Migration 002 UP
        conn.executescript(read_sql(M002_UP))

        # Check integrity
        integrity = conn.execute("PRAGMA integrity_check;").fetchone()[0]
        assert integrity == "ok", f"Integrity check failed: {integrity}"

        # Verify 5 CA terminals & 20 directed route rows (10 bidirectional pairs)
        term_count = conn.execute("SELECT COUNT(*) FROM terminals;").fetchone()[0]
        route_count = conn.execute("SELECT COUNT(*) FROM route_cache;").fetchone()[0]
        assert term_count == 5, f"Expected 5 terminals, got {term_count}"
        assert route_count == 20, f"Expected 20 directed route rows, got {route_count}"

        # Verify negative diesel price blocked by CHECK constraint
        try:
            conn.execute("UPDATE company_settings SET diesel_price_usd = -1.0 WHERE id = 1;")
            raise AssertionError("CHECK constraint failed to block negative diesel price")
        except sqlite3.IntegrityError:
            pass

        # Verify non-SIM VIN blocked by CHECK constraint
        conn.execute(
            "INSERT INTO equipment_models (model_code, category, manufacturer, model_name, year, specs_json, source_url, collected_at, unit_system, confidence) "
            "VALUES ('T1', 'tractor', 'Freightliner', 'Cascadia', 2018, '{}', 'https://example.com', '2026-12-21', 'US', 'Verified')"
        )
        try:
            conn.execute(
                "INSERT INTO equipment_units (model_id, unit_number, simulated_vin, current_terminal_id, status, purchase_snapshot_json) "
                "VALUES (1, 'TRK-BAD', 'REALVIN123', 1, 'Available', '{}')"
            )
            raise AssertionError("CHECK constraint failed to enforce SIM- prefix on simulated_vin")
        except sqlite3.IntegrityError:
            pass

        # Valid insert should succeed
        conn.execute(
            "INSERT INTO equipment_units (model_id, unit_number, simulated_vin, current_terminal_id, status, purchase_snapshot_json) "
            "VALUES (1, 'TRK-001', 'SIM-TRK-0001-ABC123', 1, 'Available', '{}')"
        )

        # Verify 002 DOWN does not delete user equipment units
        conn.executescript(read_sql(M002_DOWN))
        unit_count = conn.execute("SELECT COUNT(*) FROM equipment_units;").fetchone()[0]
        assert unit_count == 1, f"User equipment lost during migration 002 down! got {unit_count}"

        # Re-apply 002 UP idempotently
        conn.executescript(read_sql(M002_UP))
        route_count_2 = conn.execute("SELECT COUNT(*) FROM route_cache;").fetchone()[0]
        assert route_count_2 == 20, f"Expected 20 routes after re-applying 002 UP, got {route_count_2}"

        # Verify 001 DOWN cleans up cleanly
        conn.executescript(read_sql(M001_DOWN))
        tables = conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%';").fetchall()
        assert len(tables) == 0, f"Expected 0 tables after 001 DOWN, found {tables}"

        conn.close()
        print("[PASS] SQLite migration 001/002 UP/DOWN, FK, CHECK constraints, and user data preservation passed.")


if __name__ == "__main__":
    main()
