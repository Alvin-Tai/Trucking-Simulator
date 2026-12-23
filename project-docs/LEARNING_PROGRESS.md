# Learning Progress — Trucking Simulator

**Project Owner:** Alvin (First-year Computer Science student)  
**Last Updated:** 2026-12-23  

## Background
- Basic C familiarity (pointers/linked lists/file I/O still developing); comfortable with VS Code; learning Git/GitHub, JavaScript, WebAssembly, and SQLite through hands-on project work.
- Teaching rule: explain concepts practically in Chinese when introduced; do not assign mandatory homework unless requested.

## Learning Log

| Topic | What Was Covered in This Project | Status |
| --- | --- | --- |
| **Git & Semantic Versioning** | Incremental patch workflow, single-line `git commit -m "..."`, `MAJOR.MINOR.PATCH` (`1.0.x` → `1.1.x` → `1.2.0`), why GitHub language % reflects file bytes (not module importance). | In Progress |
| **Automated Testing** | What unit/integration tests are for, why 3 test suites span 2+ files, reading `[PASS]` outputs (`8/8` C11, `15/15` JS, SQLite migration). | In Progress |
| **Browser Runtime & Debugging** | Diagnosing stale Chrome disk cache vs. stopped local server (`bash start.command` + `Cmd + Shift + R`), macOS Gatekeeper quarantine (`xattr`). | Practiced |
| **C11 / WebAssembly Separation** | Role of `core/` pure C11 calculation engine vs. JS UI vs. SQLite storage; why `js-mirror` exists before compiling `.wasm` with `emcc`. | In Progress |
| **Trucking Domain & Dispatch Algorithms** | LTL vs. Double Pup trailers, explicit `Bobtail`/`Empty`/`Loaded` legs, trailer reuse (`Reserved`), Multi-Stop LTL, mid-route PDP (precedence + drop-first capacity), joint `(tractor, trailer)` selection, why lacking time windows/HOS favors 1 truck, **Federal `80,000 lbs` GCWR** vs. trailer GVWR. | In Progress |
| **SQLite & Data Protection** | Versioned UP/DOWN migrations, foreign keys, `CHECK` constraints, immutable snapshots, non-destructive schema backfill. | Planned (Hands-on) |
