# Trucking Simulator — System Architecture

**Version:** 0.1.0  
**Status:** Draft — Pending Approval  
**Related Document:** PROJECT_SPEC.md

---

## 1. Architecture Goals

The system must be:

- Modular and maintainable.
- Suitable for long-term incremental development.
- Compatible with future iPad deployment.
- Safe for user-generated data.
- Capable of integrating C/WebAssembly with a browser frontend.
- Extensible without rewriting existing modules.

The architecture must prioritize clear module boundaries and stable interfaces over unnecessary complexity.

## 2. High-Level Architecture

Use a layered architecture:

```text
Presentation Layer
HTML / CSS / JavaScript
        |
        v
Application Layer
Module coordination and workflows
        |
        +----------------------+
        |                      |
        v                      v
Business Logic Layer      Data Access Layer
C / WebAssembly            JavaScript + SQLite
        |                      |
        v                      v
Dispatch Algorithms       SQLite Database
Vehicle Validation        Reference Data
Cargo Allocation          User Data
Profit Calculations
        |
        v
External Services
Road Routing / Map Tiles
```

Responsibilities:

- Frontend: display information and handle user interaction.
- Application layer: coordinate workflows and module communication.
- C/WebAssembly: execute computationally intensive business logic.
- Data access layer: manage SQLite queries, transactions and migrations.
- External service layer: provide road routing and map resources.

Do not mix UI code, database operations, and dispatch algorithms into one module.

## 3. Suggested Project Structure

The exact structure may be adjusted after architecture review.

```text
Trucking-Simulator/
│
├── index.html
├── package.json
├── README.md
├── CHANGELOG.md
├── .gitignore
│
├── frontend/
│   ├── app/
│   │   ├── main.js
│   │   ├── router.js
│   │   └── app-state.js
│   │
│   ├── dealer/
│   ├── fleet/
│   ├── settings/
│   ├── operations/
│   │   ├── loads/
│   │   ├── allocation/
│   │   ├── dispatch/
│   │   └── optimization/
│   │
│   ├── shared/
│   └── styles/
│
├── core/
│   ├── include/
│   ├── src/
│   │   ├── vehicle/
│   │   ├── cargo/
│   │   ├── allocation/
│   │   ├── dispatch/
│   │   └── profit/
│   └── CMakeLists.txt
│
├── wasm/
│   ├── build/
│   └── interface/
│
├── database/
│   ├── schema/
│   ├── migrations/
│   ├── seeds/
│   └── repositories/
│
├── data/
│   ├── vehicles/
│   ├── terminals/
│   └── sources/
│
├── services/
│   ├── routing/
│   └── mapping/
│
├── assets/
│   └── maps/
│
├── tests/
│   ├── unit/
│   ├── integration/
│   └── acceptance/
│
├── project-docs/
│
├── backups/
└── user-data/
```

Generated build files must be separated from source code.

Do not commit temporary build artifacts, personal data, database backups, or secrets.

## 4. Module Boundaries

### 4.1 Dealer

Responsibilities:

- Vehicle catalog.
- Manufacturer specifications.
- Vehicle configuration options.
- Data source tracking.
- Vehicle specification validation.

Dealer manages reference models and configurations, not individual fleet operations.

### 4.2 Fleet

Responsibilities:

- Individual equipment records.
- Unit numbers and simulated VINs.
- Equipment location and status.
- Equipment history.
- Equipment configuration snapshots.

Fleet must not directly implement dispatch optimization.

### 4.3 Settings

Responsibilities:

- Company profile.
- Headquarters.
- Currency and measurement preferences.
- Default operating parameters.

Settings must not directly modify historical dispatch records.

### 4.4 Operations

Responsibilities:

- Terminal management.
- Freight orders.
- Trailer inventory.
- Cargo allocation.
- Fleet dispatch.
- Dispatch optimization.
- Trip result calculation.

Operations coordinates the relevant services and business logic.

### 4.5 Shared Services

Shared services should provide reusable functionality:

- Equipment validation.
- Location validation.
- Cargo compatibility.
- Unit conversion.
- Road distance lookup.
- Cost estimation.
- Database access.

Avoid circular dependencies between modules.

## 5. C and WebAssembly Integration

C should contain the computationally intensive business logic.

Recommended responsibilities:

- Cargo capacity validation.
- Trailer allocation.
- Equipment compatibility.
- Dispatch feasibility.
- Dispatch optimization.
- Profit calculation.

JavaScript should handle:

- User interface.
- Database access.
- Application workflows.
- Map interaction.
- External service requests.

### Interface Design

Define stable C interfaces using headers in `core/include/`.

Use explicit input and output structures.

Avoid exposing internal C pointers directly to frontend code.

Provide a JavaScript adapter responsible for:

- Input validation.
- Data conversion.
- Calling WebAssembly functions.
- Reading results.
- Handling errors.

The interface must support clear memory ownership and avoid memory leaks.

Do not couple the C core directly to the browser DOM or SQLite implementation.

### Optimization Execution

Run expensive optimization jobs in a Web Worker.

The worker should communicate with the frontend through structured messages.

Support:

- Optimization start.
- Progress updates.
- Feasible solution notification.
- Improved solution notification.
- User cancellation.
- Final result notification.

A cancelled optimization must preserve the best valid solution already found.

## 6. Database Architecture

SQLite is the persistent storage layer.

Use a repository pattern to isolate SQL queries from frontend modules.

Recommended logical entities:

- CompanySettings
- Terminals
- EquipmentModels
- EquipmentConfigurations
- EquipmentUnits
- EquipmentLocationHistory
- FreightOrders
- Trailers
- CargoManifests
- Consists
- DispatchPlans
- Trips
- DispatchResults
- CostSnapshots
- DataSources
- SchemaMigrations

The final relational schema must be defined separately in DATABASE_SCHEMA.md.

### Data Integrity

Use:

- Primary keys.
- Foreign keys.
- Unique constraints.
- Transactions.
- Appropriate indexes.
- Database migrations.

Dispatch operations that update multiple equipment records must use transactions.

Never leave equipment locations or cargo manifests partially updated after a failed operation.

### Browser Storage

The initial product is a browser-based application.

The implementation must select and document a SQLite browser persistence strategy.

Evaluate SQLite WebAssembly with OPFS where supported, including browser compatibility and fallback behavior.

Do not assume that an in-memory SQLite database provides persistent storage.

Provide database backup and export functionality.

## 7. Equipment and Consist Architecture

Equipment units must remain independent database records.

A Consist represents a temporary association between equipment units.

Example:

```text
Consist
  ├── Tractor
  ├── Pup Trailer A
  ├── Pup Trailer B
  └── Converter Dolly
```

Initial dispatch supports one Tractor and one Trailer.

The architecture must not assume that a Consist always contains exactly two equipment units.

Validate:

- Equipment availability.
- Equipment locations.
- Compatibility.
- Cargo assignment.
- Equipment-specific capacity.
- Applicable configuration restrictions.

Future Double Pup support must not require replacing the basic Equipment entity.

## 8. Routing and Mapping Architecture

Use Leaflet for map rendering.

Use OpenStreetMap-compatible map tile services.

Separate map rendering from road routing.

Define a Routing Service interface that can support different routing providers.

The routing service must return:

- Road distance.
- Route geometry where available.
- Provider information.
- Retrieval timestamp.
- Relevant errors or limitations.

Cache routing results where appropriate.

Never silently substitute straight-line distance when road routing fails.

If no valid road distance is available, block dependent revenue and dispatch calculations or clearly mark the result as incomplete.

Do not rely on a public demonstration routing server as a guaranteed production service.

## 9. Data and Configuration Separation

Maintain a strict distinction between:

1. Application source code.
2. Reference datasets.
3. User-generated simulation data.
4. User configuration.
5. Database migrations.
6. Backup files.

Reference data updates must not overwrite user-owned equipment or historical dispatch snapshots.

All externally sourced vehicle data must retain provenance.

Use consistent units internally and explicit conversion at input/output boundaries.

Recommended internal units:

- Distance: miles.
- Weight: pounds.
- Volume: cubic feet.
- Fuel: US gallons.
- Currency: USD.

## 10. Error Handling and Logging

Use structured error handling.

Errors should identify:

- Failed operation.
- Relevant equipment or order ID.
- Reason for failure.
- Whether data was changed.
- Suggested recovery action where possible.

Do not silently ignore database, routing, or optimization errors.

Keep technical logs separate from user-facing notifications.

Never log passwords, API keys, or sensitive personal data.

## 11. Testing Architecture

Use multiple testing levels:

### Unit Tests

Test individual business functions:

- Cargo compatibility.
- Weight and volume restrictions.
- Equipment location validation.
- Revenue calculations.
- Cost calculations.
- Dispatch feasibility.

### Integration Tests

Test interactions between:

- Frontend and application layer.
- JavaScript and WebAssembly.
- Repositories and SQLite.
- Allocation and dispatch.
- Routing and revenue calculations.

### Acceptance Tests

Test complete user workflows:

1. Add equipment.
2. Create freight orders.
3. Allocate compatible trailers.
4. Generate a dispatch plan.
5. Execute trips.
6. Verify equipment positions.
7. Verify cargo unloading.
8. Verify estimated profit.
9. Restart the application and verify persistence.

Test database migrations using copies of existing databases.

## 12. Deployment and Portability

Initial release:

- Browser-based application.
- Runs locally on macOS.
- Can be started using documented commands.
- Complete source code included in the ZIP package.

Future targets:

- Progressive Web App.
- iPad-compatible interface.
- Potential native packaging and sideloading.

Do not make initial architecture dependent on desktop-only APIs.

Keep storage and routing interfaces replaceable to support future deployment targets.

## 13. Architectural Change Control

Before changing a shared interface, database schema, or module boundary:

1. Identify affected modules.
2. Explain compatibility risks.
3. Propose the change.
4. Obtain project owner approval.
5. Implement incrementally.
6. Run relevant regression tests.
7. Update documentation.

Do not rewrite unrelated modules merely to simplify implementation.

---

**Architecture status:** Draft — Pending Project Owner Approval.

This document must be reviewed together with PROJECT_SPEC.md before implementation begins.
