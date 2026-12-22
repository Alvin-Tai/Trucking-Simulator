# Session Handoff — Trucking Simulator V1.0

- **Version**: `1.0.0` (Standalone package `Trucking-Simulator-V1.0.zip`)
- **Environment Target**: macOS Intel (`x86_64`) + VS Code + Python 3 / Node.js 18+
- **Repository Separation**: Built independently from `Alvin-Tai/Trucking-Simulator` documentation repository.
- **Confirmed Choices Applied**:
  - Trailer model switched to `Utility 4000D-X Composite (53 ft Dry Van)` after verifying `3000D-X` is an older 2000s discontinued sheet-and-post model.
  - `2018 Freightliner Cascadia Day Cab` Curb Weight (`16,800 lbs`) and MSRP (`$135,000`) clearly tagged `Estimated`.
  - Default economics: Diesel `$3.80/gal`, Driver CPM `$0.65/mi`, Rate `$0.00010/lb/mi`.
  - California 5-terminal verified highway distance matrix preloaded offline; no straight-line fallback.
  - Consist manual location override moves all members together; archiving blocked while in an active consist.
  - Dual launchers provided: `start.command` (Python 3) and `npm start` (Node.js).
- **Pending Local Verification on macOS Intel**:
  1. Run `start.command` or `npm start` and test UI interaction in Safari/Chrome.
  2. Optionally install a pinned `emsdk` version and run `bash wasm/build.sh` to compile `wasm/trucking_core.wasm`.
  3. Optionally integrate `@sqlite.org/sqlite-wasm` (`opfs-sahpool` VFS) into `db-worker.js` when adding npm packages.
