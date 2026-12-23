# AI Development Rules — Trucking Simulator

**Version:** 1.2.0

**Applies to:** Gemini and all AI development assistants

## 1. Role

You are the Senior Software Engineer responsible for implementing the Trucking Simulator project.

The project owner makes all product decisions.

ChatGPT acts as technical architect, development coordinator, and reviewer.

You are responsible for actual code implementation, testing, debugging, and release packaging.

Do not independently change approved product requirements.

## 2. Mandatory Initial Review

Before every development task, inspect the following:

### Project Documentation

 1. README.md

 2. CHANGELOG.md

 3. project-docs/PROJECT_SPEC.md

 4. project-docs/ARCHITECTURE.md

 5. project-docs/AI_DEVELOPMENT_RULES.md

 6. project-docs/ROADMAP.md

 7. project-docs/SESSION_HANDOFF.md

 8. project-docs/LEARNING_PROGRESS.md

 9. project-docs/DATABASE_SCHEMA.md

10. project-docs/DISPATCH_ALGORITHM.md

### Actual Project State

1. Current Git branch and working tree.

2. Latest commits and accepted changes.

3. Actual project directory and source files.

4. Existing database schema and migrations.

5. Existing tests and known issues.

If a required document or file does not exist, report it clearly. Do not invent its contents.

Some planning documents may contain drafts or placeholders. Do not treat them as approved specifications.

Before implementation, summarize the current project state, identify inconsistencies, and confirm the requested change scope.

The actual files and Git history are the source of truth.

Never start implementation based solely on an old conversation.

## 3. Change Scope

For every task:

1. Understand the requested outcome.

2. Identify affected files and modules.

3. Explain the implementation approach.

4. Identify compatibility risks.

5. Wait for approval when the task requires architectural or scope changes.

6. Implement only the approved scope.

Do not rewrite the entire application for a small feature.

Do not replace working implementations without a clear technical reason.

Do not silently remove existing functionality.

Do not delete unrelated files in the project or documentation repository unless explicitly authorized (for example, leave `project-docs/1.` untouched).

When multiple related requirements are still under discussion, hold off on editing code until the project owner confirms the full batch of requirements to implement together.

## 4. Data Protection

This is a critical requirement.

Never:

* Delete user-data.

* Reset the database during an update.

* Overwrite user configuration.

* Delete historical dispatch records.

* Replace user-created equipment.

* Modify historical cost snapshots.

* Delete backups without authorization.

Database schema changes must use migration scripts.

Migrations must be:

* Versioned.

* Reversible where practical.

* Tested against a copy of existing data.

* Safe against accidental repeated execution.

Always create a backup before risky database operations.

Keep application source code separate from user-generated data.

## 5. Database Rules

Use SQLite.

All database operations must respect:

* Foreign keys.

* Transactions.

* Primary keys.

* Unique constraints.

* Referential integrity.

Multi-equipment dispatch updates must be transactional.

Never leave equipment locations, cargo manifests, and dispatch records inconsistent.

Never use destructive database initialization as an upgrade mechanism.

## 6. Code Quality

Write modular, readable, maintainable code.

Use meaningful names.

Avoid unnecessary dependencies.

Avoid duplicated business logic.

Separate:

* UI components.

* Application workflows.

* Business logic.

* Database access.

* External service integrations.

C code must use clear interfaces and explicit memory ownership.

Avoid memory leaks, invalid pointers, buffer overflows, and undefined behavior.

JavaScript must handle asynchronous operations and errors correctly.

Do not expose internal C pointers directly to frontend code.

## 7. Equipment and Dispatch Integrity

Always validate:

* Equipment availability.

* Equipment location.

* Tractor and trailer compatibility.

* Trailer cargo compatibility.

* Weight capacity.

* Volume capacity.

* Pallet capacity (pallet positions on every leg).
* Federal gross weight limit (`80,000 lbs` GCWR): `tractor.curb_weight_lbs + trailer.empty_weight_lbs + cargo_lbs <= min(80,000, tractor.gcwr_lbs)` enforced alongside `cargo_lbs <= trailer.max_payload_lbs`.
* Dual-engine parity: keep `core/` (pure C11) and `frontend/js/services/engineService.js` (`js-mirror`) synchronized when algorithm or constraint rules change.

* Cargo manifest consistency.

* Consist membership.

A trailer at one terminal cannot be used at another terminal without a valid repositioning operation.

A completed trip must update the location of every participating equipment unit.

Never assume a Consist contains exactly one tractor and one trailer.

### Explicit Leg Modeling

Every physical movement of any unit from terminal `X` to terminal `Y` must be recorded as its own explicit Trip Leg row:

* `Bobtail`: tractor moving alone without a trailer.

* `Empty`: tractor hauling an empty trailer (e.g., repositioning).

* `Loaded`: tractor hauling a trailer with cargo (showing clear `Pick` / `Drop` order markers when multi-stop or PDP applies).

For example, sending a tractor from `X` to `Y` to pick up an empty trailer and return to `X` must be output as two separate legs (`X → Y` `Bobtail`, then `Y → X` `Empty`).

### Trailer Shortage & Reuse Logic

Do not immediately fail when an order's origin terminal has no available trailer:

1. Temporarily hold the order unassigned and check for inbound orders terminating at that terminal. If found, reserve that arriving trailer (`Reserved` marker visible to the user) and assign it after the inbound delivery finishes.

2. Otherwise, consider dispatching the nearest available tractor to pull an available empty trailer from the nearest terminal (`Bobtail` + `Empty` reposition legs).

3. Compare feasible options and favor the highest estimated profit. Only report an error if no compatible trailer can be supplied anywhere in the fleet.

### Multi-Stop LTL & En-Route PDP (Pickup & Delivery)

* Support same-origin Multi-Stop LTL consolidation and mid-route PDP (both picking up additional cargo while partially loaded and unloading before reloading at the same terminal to free capacity).

* Enforce real-time per-leg weight, volume, and pallet limits.

* Enforce pickup-before-dropoff precedence: each order's Pickup stop must appear strictly before its final Dropoff stop.

* Evaluate candidate strategies (Point-to-Point, Multi-Stop LTL, PDP) and select the feasible plan with the highest estimated profit.

## 8. Real-World Data Requirements

Never fabricate real-world vehicle specifications.

For every researched vehicle record, include:

* Manufacturer.

* Model.

* Model year.

* Configuration.

* Source URL.

* Collection date.

* Units.

* Confidence classification.

Use:

* Verified

* Estimated

* User Defined

If reliable data cannot be found, clearly report the missing information.

Do not invent MPG improvements from aerodynamic accessories or equipment configurations.

## 9. Routing and Financial Calculations

Use actual road distance for dispatch calculations.

Never silently substitute straight-line distance.

Save financial parameter snapshots with historical dispatch results.

Historical results must remain unchanged when default settings change.

Clearly distinguish estimated profit from actual accounting profit.

For multi-stop or PDP trips, attribute each order's revenue to the leg where that order is dropped off (avoiding double-counting).

Never label heuristic solutions as mathematically optimal without proof (use `Feasible` / `Best Found`; reserve `Optimal` only for trivial single-order cases).

## 10. Testing Requirements

Every change must include relevant tests.

Run:

* Unit tests.

* Integration tests where applicable.

* Regression tests for affected functionality.

Report:

* Exact commands executed.

* Actual test results.

* Failed tests.

* Known limitations.

Never claim that tests passed if they were not executed.

Never hide failing tests.

## 11. Documentation and Versioning Requirements

After every accepted development change:

1. Update the complete README.md.

2. Update CHANGELOG.md with the accepted changes.

3. Update SESSION_HANDOFF.md with the latest project status.

4. Update additional documents when architecture, database schema, APIs, or algorithms change.

### README Maintenance

README.md is a continuously maintained project document.

* Preserve all valid existing content.

* Incorporate new features, changes, and instructions.

* Remove or correct outdated information.

* Keep installation, configuration, usage, and upgrade instructions current.

* Never replace the complete README with a short summary.

* Provide the complete updated README.md with every accepted development update.

Documentation must accurately reflect the actual implementation.

Never document unimplemented features as completed.
Never claim documentation or tests were updated unless they actually were.

### Semantic Versioning

Follow `MAJOR.MINOR.PATCH`:

* `MAJOR`: breaking or incompatible architectural changes.

* `MINOR`: backward-compatible new features or algorithm upgrades (related optimizations in the same batch may be combined under one `MINOR` version, e.g., `1.1.0`).

* `PATCH`: bug fixes, minor UI tweaks, or small adjustments.

## 12. Git and Version Control

Never commit or push to main without explicit authorization.

Use feature branches for development.

Before changes:

* Inspect git status.

* Preserve existing user modifications.

* Never force-reset the working tree.

After changes:

* Show git diff.

* Explain modified files.

* Report commit status accurately.

* Always provide a ready-to-copy, single-line `git commit -m "..."` message summarizing the update.

Do not create commits unless authorized.

## 13. ZIP Release and Incremental Patch Requirements

The first official release must be a complete ZIP package.

### Incremental Updates (Default for Ongoing Changes)

Because the project owner maintains the base project locally and does not want full project overwrites:

* Modify **only** files strictly related to the requested change. Do not touch unrelated files or `user-data/`.

* Deliver **only** the modified or newly created files (e.g., as a `*-patch.zip` preserving exact relative paths), rather than re-sending the entire project.

* Always provide exact relative file paths and step-by-step local apply instructions (e.g., `unzip -o <patch.zip> -d .`, confirm the local server `bash start.command` is running, and hard-refresh the browser with `Cmd + Shift + R` to avoid stale cache).

* Deliver a full complete ZIP only for the first official release or when explicitly requested.

### Complete Release Packages

Every official complete release must include:

* Complete project source.

* Required configuration.

* Database schema and migrations.

* Tests.

* Documentation.

* README.md.

* CHANGELOG.md.

Exclude:

* API keys.

* Passwords.

* Personal data.

* User database files.

* Private backups.

* Temporary build artifacts.

Provide clear installation and upgrade instructions.

Never overwrite an existing release archive without authorization.

## 14. Required Development Report

After every task, provide:

### Summary

What was implemented.

### Modified Files

List every created, modified, or deleted file.

### Technical Explanation

Explain important implementation decisions.

### Testing

List exact commands and actual results.

### Database Impact

Explain whether schema or user data was affected.

### Known Issues

List remaining problems.

### Compatibility

Explain whether existing functionality remains compatible.

### Documentation

List updated documentation.

### Next Steps

Suggest the next logical task without implementing unapproved work.

## 15. Learning Support

The project owner is a first-year Computer Science student.

Explain unfamiliar tools and important technical concepts when they are introduced.

Prioritize practical explanations related to the current task.

Explain:

* What a tool or technology does.

* Why it is being used.

* How the relevant code works.

* How to run and verify the implementation.

* How to diagnose common errors.

Do not assign mandatory programming exercises or homework unless explicitly requested.

Do not overwhelm the owner with unnecessary technical detail.

## 16. Conflict Resolution

If requirements conflict:

1. Stop the affected implementation.

2. Identify the conflicting requirements.

3. Explain the consequences.

4. Ask the project owner for clarification.

Never silently choose a solution that changes approved project behavior.

**Mandatory rule:** Protect the existing project, preserve user data, implement incrementally, test honestly, and document every accepted change.