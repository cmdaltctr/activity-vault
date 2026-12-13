# Technical Decision Records (TDRs)

TDRs record findings: workarounds, bugs, watch or FIT quirks, and build or signing problems.
They answer "why is X broken, and how do we handle it?".
For decisions about direction (stack, storage, data model, privacy, distribution), see the [ADR index](../adr/README.md).

## TDR or ADR?

| TDR                                             | ADR                                   |
| ----------------------------------------------- | ------------------------------------- |
| How to make one tool or device behave correctly | Which stack or structure to use       |
| Watch, FIT, macOS or WebKit quirks              | Framework and language choices        |
| Debugging findings with a root cause            | Data model, storage and privacy rules |
| Build, signing and release problems             | Distribution and update model         |

## Index

| ID                                                                | Title                                                                               | Status                                                                     | Date       |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ---------- |
| [001](./001-fat-chflags-warning-on-copy.md)                       | `cp -p` from the FAT watch volume prints harmless `chflags` warnings                | Accepted                                                                   | 2026-12-05 |
| [002](./002-astryx-needs-inline-style-csp.md)                     | Astryx needs `style-src 'unsafe-inline'` in the CSP                                 | Accepted                                                                   | 2026-12-05 |
| [003](./003-typescript-6-and-tauri-mocks-in-tests.md)             | TypeScript held at 6.0, and tests may import Tauri mocks                            | Accepted                                                                   | 2026-12-05 |
| [004](./004-local-build-needs-updater-key.md)                     | A local `tauri build` needs the updater key                                         | Accepted                                                                   | 2026-12-05 |
| [005](./005-fitsdk-encoder-and-decoder-quirks.md)                 | `@garmin/fitsdk` encoder and decoder quirks                                         | Accepted                                                                   | 2026-12-05 |
| [006](./006-query-only-does-not-stop-vacuum-into.md)              | `query_only` does not stop `VACUUM INTO`                                            | Accepted                                                                   | 2026-12-06 |
| [007](./007-fenix-3-hr-newfiles-and-backup-verification.md)       | Fenix 3 HR backup timing and `NEWFILES` transfer rules                              | Accepted                                                                   | 2026-12-06 |
| [008](./008-watch-poll-connecting-and-tcc-restart.md)             | Watch poll Connecting state and macOS TCC restart fallback                          | Accepted                                                                   | 2026-12-06 |
| [009](./009-fenix-5s-verification.md)                             | Fenix 5S hardware import, snapshot, restore and transfer verification               | Accepted                                                                   | 2026-12-06 |
| [010](./010-steps-chart-y-axis-and-sidenav-collapse-placement.md) | Steps chart Y-axis ceiling, top SideNav collapse button and TanStack Query settling | Accepted                                                                   | 2026-12-07 |
| [011](./011-fenix-training-calendar-fit-type-7.md)                | Training Calendar (`FIT_TYPE_7`), Fenix 3 HR verification, and UI quirks            | Accepted                                                                   | 2026-12-07 |
| [012](./012-macos-relaunch-without-duplicate-dock-icon.md)        | macOS relaunch without a duplicate Dock icon                                        | Superseded by [014](./014-macos-relaunch-wait-launchservices-and-retry.md) | 2026-12-07 |
| [013](./013-relaxed-table-widths-and-excel-column-resize.md)      | Relaxed table widths and independent Excel-style column resizing                    | Accepted                                                                   | 2026-12-08 |
| [014](./014-macos-relaunch-wait-launchservices-and-retry.md)      | Wait for LaunchServices teardown and retry macOS relaunch after update              | Accepted                                                                   | 2026-12-08 |
| [015](./015-date-input-typed-date-and-open-calendar.md)           | Typed dates and the open calendar in the Start date and End date fields             | Accepted                                                                   | 2026-12-11 |
| [016](./016-garmin-connect-json-real-export-check.md)             | Garmin Connect JSON parsers checked against a real export                           | Accepted                                                                   | 2026-12-11 |
| [017](./017-fit-workout-step-encoding.md)                         | FIT workout step encoding for Garmin Connect style steps                            | Accepted                                                                   | 2026-12-11 |
| [018](./018-npm-only-installs.md)                                 | Installs run through npm only                                                       | Accepted                                                                   | 2026-12-11 |
| [019](./019-valhalla-routing-and-planned-course-watch-check.md)   | FOSSGIS Valhalla routing limits and planned-course watch check                      | Proposed                                                                   | 2026-12-12 |

## How to add a TDR

1. Copy [`TEMPLATE.md`](./TEMPLATE.md) to `NNN-short-title.md`. Use the next free three-digit number. Check other branches for the same number.
2. Fill in every section. Use only synthetic values: no serials, names, positions or home paths.
3. Add one row to the index above. Do not rewrite other rows.
4. Write the TDR in the same PR as the code (`AGENTS.md` section 9).

## Status values

- **Proposed:** written, not yet agreed.
- **Accepted:** agreed and in force.
- **Superseded:** replaced by a later TDR. Link it.
- **Deprecated:** no longer relevant.

Never rewrite an accepted TDR. Write a new one that supersedes it.
