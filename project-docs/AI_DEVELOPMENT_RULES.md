# AI Development Rules — Trucking Simulator

**Version:** 1.1.0 (Aligned to V6.2.12 / Schema v21)  
**Applies to:** Gemini and all AI development assistants

## 1. Role
- The project owner (Alvin) makes all product decisions.
- AI assistants act as Senior Software Engineer responsible for minimal-diff implementation, testing, debugging, and release packaging.
- Do not independently change approved product requirements, and do **not** edit code during discussion-only turns.

## 2. Mandatory Initial Review
Before every development task, inspect:
1. `README.md`
2. `CHANGELOG.md`
3. `project-docs/PROJECT_SPEC.md`
4. `project-docs/ARCHITECTURE.md`
5. `project-docs/DATABASE_SCHEMA.md`
6. `project-docs/SESSION_HANDOFF.md`
7. Relevant source files and current schema (`CURRENT_SCHEMA_VERSION` in `frontend/js/repositories/storeRepo.js`, currently **`v21`**).

If a document does not exist in the workspace copy, report it honestly. Never invent its contents.

## 3. Change Scope & Patch Delivery
- Implement only the approved scope using **minimal-diff incremental patches** (`*-patch.zip` preserving exact relative paths).
- Never rewrite the whole application or overwrite `user-data/`.
- UI version badge displays only the major version (**`V5`**), while `README.md`, `CHANGELOG.md`, and `index.html?v=X.Y.Z` use Semantic Versioning (`MAJOR.MINOR.PATCH`).

## 4. Data Protection
Never:
- Delete `user-data/` or backups.
- Reset user state or overwrite user configuration during an upgrade.
- Delete historical dispatch, wash, maintenance, or location records.
- Modify historical cost snapshots when default settings change.

All schema updates use versioned, non-destructive sequential migrations (`001`–`021` in `storeRepo.js`; SQL scripts in `database/migrations/`).

## 5. Code & Core Integrity
- Keep UI (`frontend/js/views/`), state/migrations (`storeRepo.js`), clock/activity derivation (`clockService.js`), routing (`routingService.js`), Worker (`dispatch-worker.js`), and core logic (`core/` C11 + `engineService.js`) cleanly separated.
- Keep **C11 core** (`core/`) compiled cleanly under `gcc -std=c11 -O2 -Wall -Wextra -Werror`.
- Never break Day Cab (`450 / 150 / 100 mi`) policy or stable Dry Van / Reefer / Tanker dispatch rules.

## 6. Real-World Data, Routing & Financial Rigor
- Vehicle & parts pricing uses new-vehicle MSRP (`msrp_usd`), tagged `Verified` / `Estimated` / `User Defined`.
- Always use verified bidirectional offline highway distances (`data/mileage_ca_matrix.json`); **never** silently substitute straight-line distance.
- Save immutable snapshots with completed dispatches.
- Label multi-order heuristic plans `Feasible` / `Best Found` / `Best Found (With Late Orders)` (`Optimal` only for single-order cases).

## 7. Testing Requirements
Run and report exact actual results before packaging:
- `node --check` on modified JS modules
- `node tests/test_js_suite.mjs` (currently **`54/54 PASS`**)
- `gcc -std=c11 -O2 -Wall -Wextra -Werror -Icore/include core/src/*.c core/tests/*.c -lm -o /tmp/test_core && /tmp/test_core` (currently **`17/17 PASS`**)
- `python3 tests/test_sqlite_migration.py` when SQL migrations change (`PASS`)

Never claim unrun tests passed.

## 8. Documentation & Git Handoff
After every accepted functional change:
- Update `README.md` (including current version), `CHANGELOG.md`, and relevant `project-docs/`.
- Provide local apply steps (`unzip -o`, `bash start.command`, `Cmd + Shift + R`) and a ready-to-copy single-line `git commit -m "..."`.
- Exclude `user-data/`, secrets, and temporary build artifacts from all ZIP packages.

## 9. Learning Support
The project owner is a first-year Computer Science student. Keep explanations concise, practical, and free of unnecessary theory or unsolicited homework.
