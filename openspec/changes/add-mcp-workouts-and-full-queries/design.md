# Design

## Context

See [proposal.md](./proposal.md) for motivation. Activity Vault's MCP server (`src-tauri/src/mcp/`, backed by `vault-core::queries::agent::AgentVault`) currently exposes 9 read-only tools and reads `agent_access` from `profiles.json` on every call (ADR-008). Every remaining read query already exists in `vault-core::queries`, and structured workout/calendar storage already exists in `vault-core::calendar` (`profiles/<uuid>/training-calendar.json`, ADR-018, ADR-019).

Two constraints shape the implementation:

1. **Two OS processes share `training-calendar.json`:** the Tauri GUI app and `activity-vault --mcp` run independently and may write concurrently. Workspace lint `unsafe_code = "forbid"` prohibits raw `libc::flock`; `rustix = { version = "1", features = ["fs"] }` is already in `crates/vault-core/Cargo.toml`.
2. **500-line file cap (`AGENTS.md` section 4):** `src-tauri/src/mcp/tools.rs` (324 lines), `src-tauri/src/mcp/params.rs` (334 lines) and `crates/vault-core/src/queries/agent/mod.rs` (230 lines) would exceed 500 lines if 12 new tools were appended in place.

## Goals / Non-Goals

**Goals:**

- Keep read privacy (`off` / `stats` / `stats_routes`) and workout write permission (`agentWriteWorkouts`) independent and opt-in per profile.
- Expose all remaining `vault-core` read queries plus 4 workout/calendar write tools in a concise **21-tool** MCP surface with zero duplicated domain logic.
- Guarantee cross-process atomic safety on `training-calendar.json` with no new Cargo dependencies.
- Keep every source file under 500 lines (tests under 700 lines) and preserve every privacy and watch-safety invariant.

**Non-Goals:**

- Allowing MCP to write to `activities.db`, `archive/`, `profiles.json`, `hidden-imported-workouts.json` or any mounted Garmin watch (`GARMIN/NEWFILES`).
- Exposing `sex`, `birthYear`, watch USB commands, imports, rebuilds, iCloud sync, offline maps or updater controls over MCP.
- Adding iCloud sync for `training-calendar.json` (unchanged from ADR-018).

## Decisions

### D1: Orthogonal `agent_write_workouts` boolean on `Profile` (ADR-022)

Add `#[serde(default)] pub agent_write_workouts: bool` (JSON `agentWriteWorkouts`) to `Profile` in `crates/vault-core/src/profiles/model.rs`, defaulting to `false`.

- **Why:** A user may want `stats` (no GPS routes) + workout writes, or `stats_routes` + read-only. Keeping the flag orthogonal avoids a 5-variant `AgentAccess` enum and keeps `profiles.json` format version 1 backwards-compatible.
- **Guard rule:** `AgentVault::require_write(profile)` checks `agent_access != Off` first (missing or `off` returns `Error::ProfileNotAvailable`), then checks `agent_write_workouts == true` (otherwise returns `Error::WritesNotAllowed` with kind `writes_not_allowed` and message `"Workout and calendar writes are turned off for this profile. Turn them on in Settings > AI integration."`).
- **IPC:** Add dedicated command `set_agent_write_workouts(id: String, enabled: bool) -> Profile` rather than breaking the existing `set_agent_access(id, level)` signature.
- **UI:** Place an Astryx `Switch` inside the `{isEnabled && (...)}` block of `AgentAccessSection.tsx`, directly beneath the `RadioList`, so write permission is only visible while AI integration is enabled. Turning AI integration off sets `agent_access = Off`, which immediately blocks all MCP reads and writes even if `agent_write_workouts` remains stored.
- **Alternatives considered:** Expanding `AgentAccess` to 5 variants (rejected: couples GPS privacy to local workout writes and breaks existing clients/tests).

### D2: 21-tool MCP surface with bundled `get_fitness_library` and single `save_workout` upsert (ADR-022)

Keep the 9 existing tools (`list_profiles` gains `canWriteWorkouts: bool`), add 8 read tools and 4 write tools:

- **Read tools (8 new):**
  1. `get_heart_rate_summary` → `queries::get_heart_rate_summary`
  2. `list_abnormal_hr_events` → `queries::list_abnormal_hr_events`
  3. `get_steps_summary` → `queries::get_steps_summary` (`grouping` defaults to `auto`)
  4. `get_personal_records` → `queries::get_personal_records`
  5. `get_hydration_summary` → `queries::get_hydration_summary`
  6. `get_monthly_distance` → `queries::monthly_distance`
  7. `get_fitness_library` → bundles `list_gear`, `list_imported_workouts` (passing `hidden_workouts::load_hidden_keys`), `list_imported_training_plans` and `list_weekly_training_reports` behind an optional `include` array (`gear`, `imported_workouts`, `training_plans`, `weekly_reports`; defaults to all four).
  8. `get_training_calendar` → reads `calendar::load_calendar`, filters `entries` by optional `from` / `to` (`YYYY-MM-DD`, validating both dates), and when `include_activities: true` also calls `queries::list_calendar_activities` (requiring both `from` and `to`). Does **not** open `activities.db` when `include_activities` is false/omitted.
- **Write tools (4 new):**
  1. `save_workout` → `calendar::save_workout_template` (omit `id` to create; supply `id` to update in place while preserving `serialNumber` and calendar links).
  2. `delete_workout` → `calendar::delete_workout_template` (returns `{ deletedTemplateId, removedEntryCount }`).
  3. `schedule_workout` → moves/updates `entry_id` on `date`, schedules one `date`, or atomically batch-schedules `dates` (1..=60 dates) via a new `calendar::add_calendar_entries` helper. Rejects mixing `entry_id` with `dates` or setting both `date` and `dates`.
  4. `unschedule_workout` → removes `entry_id` or `entry_ids` (1..=60 IDs) atomically via a new `calendar::delete_calendar_entries` helper.
- **Why bundle `get_fitness_library` and use one `save_workout`:** Reduces `tools/list` JSON schema token overhead (the v2 workout `blocks` schema is large and would otherwise be duplicated across `create_workout` and `update_workout`, and the 4 Garmin library tables are often empty or read together).
- **MCP input schema ergonomics:** `mcp/params/calendar.rs` defines `JsonSchema`-annotated input structs mirroring `SavedWorkoutBlock` v2 with `#[serde(default)]` on optional `notes` fields and explicit doc comments documenting all bounds (1–15 ASCII name, max 20 FIT steps, valid sports, HR 40–240 bpm, pace 60–3600 s/km, cadence 1–300, zone 1–5) so LLM clients generate valid payloads on the first try.

### D3: Cross-process advisory lock and unique temp filenames on `training-calendar.json` (ADR-022)

In `crates/vault-core/src/calendar/store.rs`:

- Introduce `with_lock<T>(path: &Path, f: impl FnOnce() -> Result<T>) -> Result<T>` that creates parent directories, opens/creates sibling `training-calendar.lock`, acquires `rustix::fs::flock(&lock_file, FlockOperation::LockExclusive)`, runs `f`, and releases the lock on drop.
- Every mutating function in `calendar/mod.rs` (`save_workout_template`, `delete_workout_template`, `set_calendar_entry`, `add_calendar_entries`, `delete_calendar_entry`, `delete_calendar_entries`) runs its load → validate → mutate → save sequence inside `store::with_lock`.
- `store::save` writes to `training-calendar.<pid>.<uuid>.tmp` (removing the temp file on write error) before `sync_all()`, `fs::rename()`, and parent directory `sync_all()`.
- **Why:** Eliminates both concurrent `.tmp` filename clobbering and read-modify-write lost updates between the desktop app and `--mcp`, without adding any crate (`rustix` is already a dependency with the `fs` feature).
- **GUI refresh:** `App.tsx` already configures TanStack Query with default `refetchOnWindowFocus: true` and `staleTime: 0`, so switching from an AI client back to Activity Vault automatically refetches `get_training_calendar` on the Calendar page.

### D4: Privacy-safe audit logging for MCP writes

When a workout or calendar write succeeds through `AgentVault`, append one info entry via `vault_core::logging` under target `mcp` describing only the operation and count (for example `"saved workout template"`, `"deleted workout template (removed 3 entries)"`, `"scheduled 4 calendar entries"`, `"unscheduled 2 calendar entries"`). Never log profile IDs, profile names, workout names, notes, dates or file paths.

### D5: Module split to stay under the 500-line file limit

- `crates/vault-core/src/queries/agent/`:
  - `mod.rs`: `AgentVault`, `SharedProfile`, access checks (`open`, `require_read`, `require_write`), core activity & totals methods.
  - `health.rs`: heart rate, abnormal HR, steps, sleep, hydration, training fitness, personal records, monthly distance.
  - `library.rs`: `FitnessLibrary` struct and `fitness_library` method (loads hidden keys cleanly).
  - `calendar.rs`: `TrainingCalendarView`, `DeletedWorkoutOutcome`, `UnscheduledOutcome`, `training_calendar`, `save_workout`, `delete_workout`, `schedule_workout`, `unschedule_workout`.
  - `sql.rs`: existing read-only SQL runner.
- `src-tauri/src/mcp/params/`:
  - `mod.rs`: re-exports and shared `parse_range` / `ProfileInput`.
  - `activities.rs`: `ListActivitiesInput`, `ActivityInput`, `TotalsInput`, `MonthlyDistanceInput`, `SqlInput`, `LogsInput`.
  - `health.rs`: `SleepRangeInput`, `HeartRateInput`, `AbnormalHrInput`, `StepsInput`, `PersonalRecordsInput`, `HydrationInput`, `TrainingFitnessInput`, `FitnessLibraryInput`.
  - `calendar.rs`: `TrainingCalendarInput`, `SaveWorkoutInput` (+ v2 block/step/duration/target schemas), `DeleteWorkoutInput`, `ScheduleWorkoutInput`, `UnscheduleWorkoutInput`.
- `src-tauri/src/mcp/tools/`:
  - `mod.rs`: `VaultServer`, `ServerHandler`, combined `ToolRouter` (`read_router() + calendar_router()`), `INSTRUCTIONS`, `call` helper.
  - `read.rs`: read-only `#[tool_router]` impl block (`list_profiles` through `get_app_logs`, `get_heart_rate_summary` through `get_fitness_library`).
  - `calendar.rs`: calendar read/write `#[tool_router]` impl block (`get_training_calendar`, `save_workout`, `delete_workout`, `schedule_workout`, `unschedule_workout`).
  - Verify `rmcp` 3.12 `ToolRouter` merging (`#[tool_router(router = ...)]` + `ToolRouter::merge` or `+`) during implementation; fall back to thin delegating handlers if needed while staying under 500 lines per file.

## Risks / Trade-offs

- **Stale MCP server instructions after adding write tools** → Update `INSTRUCTIONS` in `src-tauri/src/mcp/tools/mod.rs` so agents know writes are opt-in per profile (`canWriteWorkouts` from `list_profiles`), SQL remains strictly read-only, and watches are never modified.
- **Lock file left in profile folder** → `training-calendar.lock` is an empty 0-byte advisory file ignored by iCloud sync (which only syncs `profiles.json`, `archive/` and `watch-backups/`) and deleted cleanly if the profile is moved to the Bin.
- **Agent creates a workout with a name > 15 chars or > 20 steps** → Document exact limits in JSON schema descriptions and enforce them identically in `vault-core::calendar`; invalid payloads fail cleanly without touching disk.
- **`get_training_calendar` with `include_activities: true` when `from`/`to` omitted** → Reject with `invalid_input` ("Give both `from` and `to` dates when `include_activities` is true.") so agents never accidentally pull an unbounded activity history into calendar payloads.

## Migration Plan

No data migration is required:

1. `profiles.json` stays `FORMAT_VERSION = 1`; `agentWriteWorkouts` defaults to `false` via `#[serde(default)]`.
2. `training-calendar.json` stays `FORMAT_VERSION = 2` (with existing v1 in-memory upgrade untouched).
3. Existing MCP clients see the new tools automatically on next server launch and remain 100% backwards-compatible on the original 9 tools.
