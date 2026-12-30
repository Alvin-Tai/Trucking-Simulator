# LEARNING PROGRESS

## Project Owner's Learning Profile
The project owner (Alvin) is a first-year Computer Science student.

### Current Background
- C language: Basic knowledge.
- Pointers, linked lists, file operations: Building confidence.
- VS Code, Git and GitHub: Regular hands-on use during incremental patch releases.
- JavaScript (ES Modules, Web Workers), WebAssembly, SQLite: Encountered in practice through Trucking Simulator.

## Learning Principles
AI assistants should:
1. Explain technical concepts concisely when relevant to the current change.
2. Use clear language and practical examples from this repository.
3. Explain important design decisions and trade-offs (e.g., why pure anchor clocks avoid drift, why single BOL per stop prevents phantom waits).
4. Avoid overwhelming the owner or assigning unrelated homework.
5. Never mark a topic as mastered merely because code was generated.

## Concepts Encountered in Development
| Topic | Where Seen in Trucking Simulator | Status |
|---|---|---|
| Git incremental patch workflow (`unzip -o`, `git commit`) | V4.0–V6.2.12 patch releases | In progress (active practice) |
| Pure anchor-based simulation clock & calendar math | `clockService.js` (fixed 365-day calendar, next-month clamp) | Introduced |
| Non-destructive schema migrations (`v1` → `v21`) | `storeRepo.js` & `database/migrations/` | Introduced |
| Heuristic vs exact optimization (`Feasible` / `Best Found` / `Optimal`) | `engineService.js` & `dispatch-worker.js` (`<= 4` batch permutations) | Introduced |
| C11 strict compilation & JS mirror parity | `core/` (`-Wall -Wextra -Werror`) & `wasmAdapter.js` | Introduced |
| SQLite constraints (`FK`, `CHECK`, `UP/DOWN` migrations) | `tests/test_sqlite_migration.py` | Introduced |
| Road graph snap distance & `edge_id` chunking | `operationsView.js` (`10 mi` snap cap) & `ca_render.json` | Introduced |

## Update Rules
- Update this document only when meaningful concepts are genuinely encountered or demonstrated.
- Keep assessments honest and practical.
