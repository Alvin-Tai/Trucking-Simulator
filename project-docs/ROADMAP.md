# ROADMAP.md

# Trucking Simulator — Development Roadmap


## Development Principles

- Build a reliable foundation before implementing complex features.
- Prioritize data integrity, modular architecture, and maintainability.
- Implement features incrementally and test each stage.
- Do not implement future features prematurely.
- Preserve extension points for planned systems.

## Phase 0 — Project Foundation

**Goal:** Establish the technical foundation before feature development.

Tasks:
- Review and finalize project architecture.
- Establish the project directory structure.
- Configure HTML, CSS, and JavaScript frontend.
- Configure C compilation and WebAssembly toolchain.
- Establish SQLite persistence and migration strategy.
- Define module interfaces and coding conventions.
- Set up basic automated testing.
- Create initial documentation.

**Completion criteria:**
- Application can launch locally.
- JavaScript can communicate with C/WASM.
- SQLite can store and retrieve test data.
- Basic tests run successfully.

## Phase 1 — Core Application

**Goal:** Build the first usable application.

Modules:
1. Settings
2. Dealer
3. Fleet
4. Operations

Tasks:
- Implement navigation and basic UI.
- Implement company settings.
- Implement vehicle catalog structure.
- Implement vehicle acquisition and fleet management.
- Implement simulated VIN generation.
- Implement initial California terminals.
- Implement terminal map display.

**Completion criteria:**
- Users can configure a company.
- Users can acquire and manage tractors and trailers.
- Equipment locations and statuses persist after restarting the application.

## Phase 2 — Cargo and Equipment Allocation

**Goal:** Establish reliable cargo and trailer allocation.

Tasks:
- Implement cargo orders.
- Implement cargo and trailer compatibility.
- Implement weight, volume, and capacity validation.
- Support multiple cargo orders on one trailer.
- Implement trailer inventory by terminal.
- Implement equipment location consistency.
- Prevent invalid loading and allocation.

**Completion criteria:**
- Invalid cargo assignments are rejected.
- Multiple compatible orders can share a trailer.
- Equipment cannot be allocated at the wrong terminal.

## Phase 3 — Dispatch and Profit Estimation

**Goal:** Implement the first complete transportation workflow.

Tasks:
- Implement road-distance service integration.
- Implement tractor and trailer dispatch.
- Implement multi-trip equipment reuse.
- Implement feasible dispatch generation.
- Implement heuristic optimization.
- Support manual dispatch adjustments.
- Implement revenue, driver cost, fuel cost, and estimated profit.
- Save dispatch calculation snapshots.

**Completion criteria:**
- A complete dispatch can be generated and executed.
- Equipment locations and statuses update correctly.
- Profit estimates remain unchanged when default settings are later modified.
- The application distinguishes feasible, best-found, and proven optimal solutions.

## Phase 4 — Reliability and User Experience

**Goal:** Improve stability and usability.

Tasks:
- Expand automated and regression tests.
- Improve error handling and recovery.
- Improve map and dispatch visualization.
- Implement data export, import, and backup.
- Improve performance of dispatch optimization.
- Verify browser storage compatibility.
- Prepare PWA support.

**Completion criteria:**
- Core workflows pass regression tests.
- User data can be backed up and restored.
- The application remains responsive during optimization.

## Phase 5 — Advanced Equipment and Operations

**Goal:** Expand operational capabilities.

Planned features:
- Equipment Configuration.
- Flexible Equipment Consist.
- Double Pup support.
- Empty Equipment Repositioning.
- Advanced trailer configurations.
- Reefer fuel consumption and temperature management.
- More terminals and transportation locations.

These features must preserve the original independent equipment model.

## Phase 6 — Advanced Industry Systems

**Goal:** Introduce more realistic trucking operations.

Planned features:
- Driver Management.
- Hours of Service (HOS).
- Maintenance Management.
- Insurance Management.
- Financial Management.
- LTL expansion.
- Hazardous Materials Management.
- Placard and regulatory compliance.
- Advanced routing and transportation constraints.

Regulatory and industry data must use traceable sources and applicable effective dates.

## Phase 7 — Platform Expansion

**Goal:** Prepare the application for broader use.

Planned features:
- PWA improvements.
- iPad compatibility.
- Offline capabilities where practical.
- AltStore-compatible packaging research.
- Performance and usability optimization.

## Scope Control

- Only implement the current approved phase.
- Future features may receive architectural extension points, but must not be implemented without approval.
- Before moving to a new phase, review completion criteria and test results.
- Any change affecting database structure, public interfaces, or multiple modules requires impact analysis and approval.

## Current Status

**Current phase:** Phase 0 — Project Foundation

**Status:** Planning and documentation.

**Document Status:** Draft — Pending Approval

**Implementation Status:** Not Authorized

Implementation must not begin until the project owner explicitly approves the project specification and architecture.

No application implementation has been approved yet.