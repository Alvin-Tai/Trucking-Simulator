# Trucking Simulator — Project Specification

**Version:** 0.1.0  
**Status:** Draft — Pending Approval  
**Project:** Trucking Company Management & Dispatch Simulator

---

## 1. Project Overview

Build a web-based trucking company management and logistics dispatch simulation system based on the real United States trucking industry.

The system should simulate managing a trucking company, purchasing equipment, managing a fleet, accepting freight orders, allocating trailers, dispatching trucks, and estimating operating profits.

The initial geographical scope is the contiguous United States (Lower 48 states), with California terminals implemented first.

The software must be modular, expandable, maintainable, and suitable for future iPad deployment.

## 2. Technology Stack

| Component | Technology |
|---|---|
| Frontend | HTML, CSS, JavaScript |
| Core logic | C |
| Browser execution | WebAssembly (Emscripten) |
| Database | SQLite |
| Mapping | Leaflet + OpenStreetMap |
| Version control | Git + GitHub |
| Development environment | macOS + VS Code |

Keep frontend, core logic, data, and database layers independent.

## 3. Main Modules

### 3.1 Dealer

Provide two equipment categories:

- Tractor
- Trailer

Vehicle information must be based on real manufacturer specifications.

Tractor data should include:

- Manufacturer, model, model year
- Engine and horsepower
- Torque
- Transmission
- Axle configuration
- Fuel tank capacity
- Estimated or verified MPG
- Curb weight
- MSRP

Trailer data should include:

- Manufacturer, model, year
- Trailer type
- Empty weight and payload capacity
- Dimensions
- Volume
- Standard pallet capacity where applicable
- MSRP

Initial trailer types:

- Dry Van
- Reefer
- Flatbed
- Tanker
- Hopper

Future types may include Lowboy, Step Deck, and Dump Trailer.

Cargo compatibility must consider trailer type, weight, volume, and other applicable capacity restrictions.

All vehicle specifications must record:

- Source URL
- Collection date
- Model year and configuration
- Measurement units
- Data confidence: Verified / Estimated / User Defined

Never fabricate manufacturer specifications.

Future expansion: customizable equipment configurations, including engines, transmissions, axle ratios, aerodynamic accessories, tires, fuel tanks, trailer skirts, and reefer units.

Purchased equipment must retain its own configuration snapshot. Updating the Dealer catalog must not silently change existing equipment.

### 3.2 Fleet

Manage individual equipment units independently.

Each equipment unit should have:

- Unique internal ID
- User-defined Unit Number
- Simulated VIN
- Manufacturer and model
- Equipment configuration
- Current terminal
- Current status

VINs must be explicitly identified as simulated and must not represent real vehicle identities.

Initial statuses include:

- Available
- Assigned
- In Transit
- Loading
- Unloading
- Maintenance

Tractors and trailers must have independent locations and statuses.

Newly acquired equipment defaults to company headquarters: Los Angeles (LA).

Initial version: allow users to manually reposition tractors and trailers independently without dispatch costs.

Record every location change.

Future version: formal empty equipment repositioning will be implemented in Operations. Once enabled, direct Fleet location editing must be restricted to authorized correction functions.

Equipment should be archived rather than physically deleted when historical records exist.

### 3.3 Settings

Company information:

- Username
- Company Name
- USDOT
- Optional KYU

Reserve configurable settings for:

- Headquarters
- Currency
- Measurement system
- Diesel price
- Driver cost per mile
- Default freight rate

USDOT and KYU are company information and must not directly affect dispatch calculations.

### 3.4 Operations

Operations is the main logistics and dispatch module.

#### Map

Use Leaflet and OpenStreetMap.

Display the Lower 48 US states with real state boundaries and state names.

Initial California terminals:

| Terminal | Code |
|---|---|
| Los Angeles | LA |
| San Francisco | SF |
| San Diego | SD |
| Sacramento | SAC |
| Fresno | FRS |

LA is the initial headquarters.

Changing headquarters must not automatically relocate existing equipment.

Initial freight transportation is restricted to configured terminals.

Use real road distances rather than straight-line distances.

#### Freight Orders

Each load contains:

- Load ID
- Commodity
- Weight (lbs)
- Origin terminal
- Destination terminal
- Revenue

Initial revenue formula:

Revenue = Weight × Road Distance × Rate per lb per mile

#### Trailer Allocation

Trailer allocation must happen before tractor dispatch.

A trailer may carry multiple freight orders simultaneously.

Each trailer requires an independent cargo manifest.

Validate:

- Trailer compatibility
- Total cargo weight
- Total cargo volume
- Applicable capacity limits
- Correct origin terminal

Cargo may only be loaded onto trailers physically present at its origin terminal.

Never allocate equipment across incompatible locations.

#### Fleet Dispatch

A dispatch plan must support multiple trips and equipment reuse.

After completing a trip:

- Tractor location changes to destination.
- Trailer location changes to destination.
- Equipment statuses update.
- Trailer cargo is unloaded.
- Equipment becomes available for subsequent assignments where appropriate.

Tractors and trailers must always maintain consistent physical locations.

Initial version does not simulate real travel time or Hours of Service (HOS).

#### Automatic Optimization

Use a staged optimization process:

1. Quickly generate a feasible dispatch solution.
2. Display the feasible solution.
3. Continue searching for improvements.
4. Allow the user to stop optimization.
5. Display the best solution found so far.

Distinguish clearly between:

- Feasible Solution
- Best Found Solution
- Optimal Solution

Never call a heuristic result globally optimal without mathematical proof.

Initial algorithm direction:

- Greedy algorithm
- Heuristics
- Local Search

Future possibilities include Genetic Algorithms and mathematical optimization solvers.

Run computationally intensive optimization in a Web Worker using the C/WebAssembly core to avoid blocking the UI.

Provide manual assignment and dispatch editing.

### 3.5 Cost Estimation

Initial version is NOT a complete financial management system.

Do not implement:

- Bank balances
- Loans
- Vehicle purchase accounting
- Maintenance accounting
- Insurance accounting
- Cumulative company balance sheets

Display estimated trip economics only.

Revenue:

`Revenue = Weight × Road Distance × Rate`

Driver Cost:

`Driver Cost = Actual Miles × Driver CPM`

Fuel Cost:

`Fuel Cost = Distance / MPG × Diesel Price`

Estimated Profit:

`Estimated Profit = Revenue - Driver Cost - Fuel Cost`

Driver cost should include both loaded and empty miles.

Save snapshots of:

- Freight rate
- Diesel price
- Driver CPM
- Vehicle MPG

Historical dispatch estimates must not change when default settings are modified.

Future expansion: independent Financial Module.

## 4. Equipment Architecture and Future Compatibility

The system must support an extensible Equipment Configuration / Consist architecture.

Equipment units remain independent objects.

A Consist represents a temporary connection between equipment units.

Initial implementation supports:

- One Tractor
- One Trailer

However, the underlying architecture must allow future combinations such as:

- One Tractor
- Two Pup Trailers
- One Converter Dolly

This is necessary for future LTL Double Pup operations.

Do not implement full Double Pup dispatch in the initial release.

## 5. Future Features — Not Initial Release

Reserve appropriate architectural boundaries for:

- LTL freight management
- Double Pup combinations
- Driver management
- HOS compliance
- Maintenance
- Insurance
- Financial management
- Empty equipment repositioning
- Hazardous Materials Management
- Placard management
- More US terminals
- Realistic travel times

Hazmat must eventually consider DOT classifications, UN/NA numbers, packing groups, applicable placarding regulations, equipment requirements, driver endorsements, and relevant routing restrictions.

Do not implement Hazmat in the initial release.

## 6. Database and User Data Protection

Use SQLite.

Database design must support schema migrations.

Never reset or recreate an existing user database during normal software updates.

Separate:

- Application code
- Reference data
- User-generated data
- Database migrations
- Backups

Keep personal simulation data in a dedicated `user-data/` directory.

Provide data import, export, and backup capabilities.

Never overwrite user data without explicit authorization.

## 7. Development and Delivery Requirements

The first release must be delivered as a complete ZIP archive:

`Trucking-Simulator-v1.0.0.zip`

The ZIP must contain:

- Complete project directory
- Source code
- Required configuration files
- Database initialization and migrations
- Tests
- README.md
- Project documentation
- CHANGELOG.md

Subsequent releases must be based on the existing project, not regenerated from scratch.

Prefer incremental changes.

Every release must include:

- Updated README.md
- Updated CHANGELOG.md
- Relevant technical documentation
- List of modified files
- Test results
- Known issues
- Upgrade instructions
- Rollback instructions

Never claim tests passed unless they were actually executed.

Do not push directly to the GitHub main branch without user approval.

## 8. Data Integrity and Research

Use official manufacturer specifications whenever possible.

For industry-related information, prioritize:

- Manufacturer documentation
- Official technical specifications
- Government sources
- Recognized industry reports

Every researched dataset must include traceable sources.

Clearly distinguish verified data, estimates, and user-defined values.

Do not invent technical specifications, fuel efficiency improvements, or industry-standard financial values.

## 9. Initial Release Priorities

The initial release should prioritize:

1. Project architecture and database foundation.
2. Settings and company information.
3. Dealer vehicle catalog.
4. Fleet equipment management.
5. Terminal and map functionality.
6. Freight order creation.
7. Trailer allocation.
8. Fleet dispatch.
9. Dispatch optimization.
10. Cost estimation.
11. Data backup and export.
12. Documentation and release packaging.

The implementation order may be adjusted after architecture review.

## 10. Acceptance Criteria

The initial release is accepted only when:

- All four primary modules are usable.
- Equipment locations and statuses remain consistent.
- Trailer cargo compatibility and capacity checks work.
- Multiple loads can share a trailer.
- Dispatch supports multiple trips.
- Road distance is used for freight calculations.
- Financial estimates use saved parameter snapshots.
- Database migrations preserve existing data.
- User data is protected.
- Tests have been executed and documented.
- The complete project ZIP can be extracted and run on the target Mac environment.
- README.md contains working setup and usage instructions.

---

**Document status:** Draft. No implementation is authorized until the project owner approves the specification.
