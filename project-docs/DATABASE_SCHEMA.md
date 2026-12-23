# Database Schema & Persistence — Trucking Simulator

**Version:** 1.2.0  
**Primary Migrations:** `database/migrations/001_initial_schema.{up,down}.sql`, `002_seed_ca_terminals.{up,down}.sql`  
**Runtime Store (V1.x Browser):** `frontend/js/repositories/storeRepo.js` (`localStorage` + JSON Backup/Restore)

---

## 1. Core Design Principles

- **Strict Data Protection:** Never delete `user-data/`, reset the database on update, or overwrite user settings/equipment/history.
- **Immutable Financial Snapshots:** Every completed dispatch stores the exact `rate_used`, `driver_cpm_used`, `diesel_price_used`, and `mpg_used` used at completion; changing defaults never alters historical profit.
- **Versioned & Reversible Migrations:** Every SQLite schema change ships with matching `.up.sql` and `.down.sql` scripts and `PRAGMA foreign_keys = ON`.
- **Future Consist Compatibility:** Equipment units track location independently; `consists` + `consist_members` support future multi-trailer (Double Pup + converter dolly) configurations.

## 2. SQLite Tables (`001_initial_schema.up.sql`)

| Table | Purpose | Key Constraints |
| --- | --- | --- |
| `schema_migrations` | Applied migration log (`version`, `name`, `checksum`, `applied_at`) | `version` PK |
| `terminals` | Hub locations (`LA`, `SF`, `SD`, `SAC`, `FRS`) | `code` UNIQUE, `lat`/`lng` CHECK, `is_hq` IN (0,1) |
| `company_settings` | Single-row economic defaults (`id = 1`) | `hq_terminal_id` FK → `terminals`, non-negative CHECKs |
| `route_cache` | Verified highway distances (`preloaded_matrix`, `api`, `manual`) | Composite PK `(origin, destination, profile)` |
| `equipment_models` | Catalog vehicle templates (`tractor`, `trailer`, `converter_dolly`) | `model_code` UNIQUE, `specs_json`, provenance fields |
| `equipment_units` | Owned fleet units (`SIM-` VIN, independent terminal, `status`, `purchase_snapshot_json`) | `unit_number` UNIQUE, `simulated_vin LIKE 'SIM-%'` |
| `consists` | Temporary coupled equipment groups | `status` IN (`Active`, `Disbanded`) |
| `consist_members` | Units inside a consist (`tractor`, `primary_trailer`, `dolly`, `pup_trailer`) | Composite PK `(consist_id, equipment_unit_id)` |
| `equipment_location_history` | Full audit trail of terminal moves (`acquired_hq`, `manual_override`, `dispatch`, `reposition`) | FKs to `equipment_units`, `terminals`, `consists` |
| `freight_orders` | Open/completed cargo orders (`weight_lbs`, `volume_cuft`, `pallet_count`, origin/dest) | `load_id` UNIQUE, positive weight/volume CHECKs |

## 3. V1.2.0 Runtime Store Additions (`storeRepo.js`)

For browser runtime persistence (`localStorage`), **V1.2.0** stores real vehicle weight fields directly on each equipment unit so the federal `80,000 lbs` GCWR rule is enforced accurately:

- **Tractor:** `curb_weight_lbs` (e.g., `16800`), `gcwr_lbs` (e.g., `80000`)
- **Trailer:** `empty_weight_lbs` (e.g., `12380` Utility / `13600` Wabash), `max_payload_lbs`, `max_volume_cuft`, `max_pallets`

**Non-Destructive Backfill (`migrateIfNeeded`):** When loading older saved stores missing these fields, `storeRepo.js` populates them from `unit.purchase_snapshot` (falling back to `dealer_catalog.json` by `model_code`) without altering historical dispatches, equipment IDs, or user settings.

## 4. Verification

```bash
python3 tests/test_sqlite_migration.py
```
Verifies `001` and `002` UP/DOWN migrations, foreign keys, `CHECK` constraints, `PRAGMA integrity_check == ok`, and user data preservation.
