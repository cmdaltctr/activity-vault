# TDR-016: Garmin Connect JSON parsers checked against a real export

- **Date:** 2026-12-11
- **Status:** Accepted
- **Deciders:** Project owner
- **Tags:** import, garmin-connect, json, privacy

## Context

The JSON parsers (ADR-017) were built from synthetic fixtures in `fixtures/json/`. On 2026-12-11 the owner's real Garmin Connect export was checked with the local-only test `crates/vault-core/tests/real_json_export.rs` (set `ACTIVITY_VAULT_REAL_EXPORT_DIR`). The check read key names and types only, printed counts only and copied nothing.

### Root cause

What the real export showed:

- File names match the 10 patterns. Prefix patterns carry the account ID after the pattern (`TrainingHistory_<id>_<date>_<id>.json`); suffix patterns carry dates and the ID or email before it.
- Every allowlisted file sits next to a macOS AppleDouble copy (`._<name>`). The scanner already skips `._*` and `__MACOSX` before the allowlist check.
- Sleep has no REM seconds and no sleep scores. 73 of 453 nights have no stage seconds.
- `fitnessAge` is a string, `calibratedData` is a number (0 or 1), and `maxMetCategory` is a string. The field readers accept both forms.
- `*_gear.json` and `*_trainingPlan.json` hold empty lists in this export.
- `*_weekly_training_report.json` holds the report **settings** (section types and sort orders), not weekly figures.

Result: 10 families, 24 files, about 1,700 records parsed, 0 files damaged. The only account ID in the files is not found in any table or file name.

## Decision

- Keep the parsers unchanged: every family with data parses and every column is filled except REM.
- A file with an empty list, or the weekly report settings file, is recorded as `not_activity` and not archived. This is the expected result.
- Keep the weekly report parser for its documented shape, and mark it unverified. The Gear and Weekly Reports tabs are always shown (owner decision); each shows a plain empty state when it has no rows.
- Pin the AppleDouble skip for JSON with `folder_ignores_apple_double_copies_of_allowlisted_json`.

## Consequences

### Positive

- The parsers are verified against real data for 7 of the 10 patterns.
- The privacy rules (no account ID, no email) hold on real data.

### Negative

- Gear, training plans and weekly report figures are still unverified against real data with content. Recheck when an export holds them.
