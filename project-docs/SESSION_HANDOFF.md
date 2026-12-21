# SESSION_HANDOFF.md

# Trucking Simulator — Session Handoff

## 1. Project Identity

**Project Name:** Trucking Simulator

**GitHub Repository:** https://github.com/Alvin-Tai/Trucking-Simulator

**Local Project Path:** `/Users/alvin/Documents/myprojects/Trucking-Simulator`

**Project Type:** American Trucking Company Management and Dispatch Simulation

**Primary Goal:**

Build a realistic trucking company management and transportation dispatch simulation based on the United States trucking industry.

The project is intended to be developed incrementally, with long-term maintainability, realistic industry data, and future extensibility.

## 2. Project Philosophy

Every AI assistant working on this project must preserve these principles:

1. Do not lose sight of the original project goals.
2. Do not simplify important industry logic merely to make implementation easier.
3. Do not invent real-world vehicle specifications, regulations, or operational data.
4. Do not rewrite working modules without authorization.
5. Do not sacrifice data integrity for development convenience.
6. Do not implement future features prematurely.
7. Explain important technical decisions so the project owner can learn.
8. Prioritize correctness, maintainability, and incremental progress over development speed.

## 3. Team Responsibilities

### Project Owner
- Makes product and design decisions.
- Approves implementation plans.
- Runs the application locally.
- Reviews and accepts completed work.
- Manages GitHub.

### ChatGPT — Technical Lead and Mentor
- Maintains project direction.
- Reviews requirements and architecture.
- Breaks down development tasks.
- Writes implementation instructions for Gemini.
- Reviews Gemini's proposed designs and implementation reports.
- Helps diagnose bugs and coordinate revisions.
- Explains relevant programming concepts.

### Gemini — Implementation Engineer
- Inspects the existing project.
- Implements approved changes.
- Creates and modifies source files.
- Runs tests and fixes bugs.
- Updates documentation.
- Produces release packages when requested.

AI assistants must not independently change these responsibilities.

## 4. Current Technical Environment

Project owner uses:

- macOS Intel (`x86_64`)
- Visual Studio Code
- Git
- GitHub
- Node.js installed through nvm
- Apple Clang
- SQLite

Current technology direction:

- Frontend: HTML, CSS, JavaScript
- Core business logic: C
- Browser execution: WebAssembly
- Database: SQLite
- Mapping: Leaflet and OpenStreetMap
- Version control: Git and GitHub

Do not assume additional tools are installed without checking.

## 5. Confirmed Product Decisions

The following decisions have already been established.

### Equipment
- Tractors and trailers are independent equipment.
- Both can be manually repositioned in the initial version.
- New equipment starts at the LA headquarters terminal.
- Equipment has independent locations and statuses.
- Equipment should be archived rather than physically deleted when historical records depend on it.

### Cargo
- A trailer can carry multiple compatible cargo orders.
- Cargo must satisfy weight, volume, and equipment compatibility requirements.
- Cargo can only be loaded at its actual origin terminal.

### Dispatch
- Dispatch should support multiple trips.
- Equipment locations must remain consistent throughout dispatch.
- Generate a feasible solution quickly, then continue improving it.
- Users can stop optimization.
- Clearly distinguish:
  - Feasible Solution
  - Best Found Solution
  - Optimal Solution

### Initial Terminals
- Los Angeles (LA)
- San Francisco (SF)
- San Diego (SD)
- Sacramento (SAC)
- Fresno (FRS)

LA is the initial headquarters.

### Financial Estimates
Initial estimates include:
- Revenue
- Driver Cost
- Fuel Cost
- Estimated Profit

No full accounting or banking system is included in the initial version.

Historical dispatch calculations must preserve their original input snapshots.

### Future Extensions
Architectural extension points should accommodate:
- Flexible Equipment Consist
- Double Pup
- Empty Equipment Repositioning
- Driver Management and HOS
- Financial Management
- Maintenance and Insurance
- LTL expansion
- Hazardous Materials Management and Placards

These are not automatically approved for immediate implementation.

## 6. Current Development Status

**Current Phase:** Phase 0 — Project Foundation

**Current Activity:** Project planning and documentation.

**Application Implementation:** Not started.

**Database Schema:** Not finalized.

**Dispatch Algorithm:** Not finalized.

**Gemini Implementation:** Not started.

**GitHub:** Repository created and cloned. Initial project documentation has been committed and pushed to GitHub. Always inspect the actual repository and Git status before making further changes.

Do not assume any subsequent progress without inspecting the actual repository.

## 7. Required Documentation

Before implementation, inspect:

- `README.md`
- `project-docs/PROJECT_SPEC.md`
- `project-docs/ARCHITECTURE.md`
- `project-docs/AI_DEVELOPMENT_RULES.md`
- `project-docs/ROADMAP.md`
- `project-docs/SESSION_HANDOFF.md`
- `CHANGELOG.md`
- `project-docs/DATABASE_SCHEMA.md`
- `project-docs/DISPATCH_ALGORITHM.md`
- `project-docs/LEARNING_PROGRESS.md`

Some documents may initially contain only placeholders or planning notes.

Do not assume an unfinished document contains approved specifications.

## 8. Mandatory Startup Procedure

At the beginning of every new AI session:

1. Read the project documentation.
2. Inspect the actual project directory and Git status.
3. Identify the current version and latest accepted changes.
4. Check whether documentation agrees with the actual implementation.
5. Identify unfinished tasks and known issues.
6. Confirm the current development phase.
7. Summarize the current state before proposing new work.
8. Ask for clarification if important decisions are missing or contradictory.

Never start implementation based solely on an old conversation summary.

## 9. Mandatory Session Closing Procedure

Before ending a development session:

1. Summarize completed work.
2. List modified and newly created files.
3. Record tests actually performed and their results.
4. Record known bugs and unfinished tasks.
5. Update relevant documentation.
6. Update CHANGELOG when an accepted change is completed.
7. Update this SESSION_HANDOFF.md.
8. State the recommended next step.
9. Report Git status and commit information accurately.

Do not claim work has been saved, committed, pushed, or tested unless it actually has.

## 10. Conflict Resolution

If instructions, documentation, existing code, or previous decisions conflict:

- Do not silently choose one.
- Explain the conflict.
- Identify which files and modules are affected.
- Present a recommended resolution.
- Obtain project owner approval before changing established behavior.

The project owner's explicit decisions take precedence over AI assumptions.

## 11. Next Steps

Current recommended sequence:

1. Complete and review initial project documentation.
2. Review and update existing project documentation.
3. Create DATABASE_SCHEMA.md and DISPATCH_ALGORITHM.md as planning documents.
4. Review and unify the project directory structure.
5. Review Gemini's proposals and obtain approval before implementation.
6. Ask Gemini to inspect the project and propose a Phase 0 implementation plan.
7. Review Gemini's architecture and database proposals.
8. Obtain approval before implementation begins.

**Important:** The next AI session should continue from the actual repository state, not automatically assume that these steps have already been completed.