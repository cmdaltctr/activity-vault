# Proposal

## Why

Activity Vault's MCP server currently exposes 9 read-only tools and cannot read `training-calendar.json` (which lives outside SQLite) or create and schedule workouts. Users who consult an AI agent about their training cannot ask it to inspect their heart rate, steps, personal records, hydration, fitness library or training calendar, nor have it draft and schedule structured workouts for review and manual watch sync.

## What Changes

- Add an opt-in per-profile permission flag `agentWriteWorkouts` (`false` by default) in `profiles.json`, controlled by a new toggle inside **Settings > AI integration** (`AgentAccessSection`) and a new IPC command `set_agent_write_workouts`.
- Extend `list_profiles` in MCP to include `canWriteWorkouts` while keeping `sex` and `birthYear` private and `activities.db` / `archive/` / Garmin watches strictly untouched.
- Add 8 read-only MCP tools (available at `stats` and `stats_routes`) covering the remaining `vault-core` query endpoints:
  - `get_heart_rate_summary`
  - `list_abnormal_hr_events`
  - `get_steps_summary`
  - `get_personal_records`
  - `get_hydration_summary`
  - `get_monthly_distance`
  - `get_fitness_library` (bundles gear, imported workouts, imported training plans and weekly training reports via an optional `include` filter)
  - `get_training_calendar` (reads `training-calendar.json` with optional `from`/`to` filter and optional `include_activities`)
- Add 4 opt-in write MCP tools (gated by `agentWriteWorkouts: true`) for workouts and calendar scheduling:
  - `save_workout` (create or update a `SavedWorkoutTemplate` in v2 format)
  - `delete_workout` (delete a saved template and its calendar entries)
  - `schedule_workout` (schedule a template on one date, move an existing entry, or batch-schedule multiple dates atomically)
  - `unschedule_workout` (remove one or more scheduled calendar entries)
- Harden `vault-core::calendar::store` for cross-process safety between the GUI app and `--mcp` using an advisory file lock (`training-calendar.lock` via `rustix::fs::flock`) and unique sibling temp filenames before atomic rename.
- Record **ADR-022** covering opt-in MCP workout writes, the 21-tool surface and cross-process calendar locking, and update `docs/api/mcp.md` and `docs/api/ipc.md`.

## Capabilities

### New Capabilities

_(None — all requirements extend existing capabilities.)_

### Modified Capabilities

- `agent-access`: Add the opt-in per-profile workout/calendar write toggle (`agentWriteWorkouts`), 8 read-only query tools, and 4 gated workout/calendar write tools (21 tools total), while keeping SQLite, archives, profile metadata and Garmin watches strictly read-only/untouched.
- `training-calendar`: Add cross-process advisory file locking and unique atomic temp filenames for `training-calendar.json`, plus atomic batch schedule/unschedule operations in `vault-core`.

## Impact

- **Rust (`crates/vault-core`)**: `profiles/model.rs`, `profiles/mod.rs`, `error.rs`, `calendar/{mod,store}.rs`, `queries/agent/` (split across submodules to stay under 500 lines), `logging.rs` (privacy-safe audit log entries under target `mcp`).
- **Rust (`src-tauri`)**: `commands/profiles.rs`, `app.rs`, `mcp/params/` and `mcp/tools/` (split across submodules to stay under 500 lines).
- **TypeScript (`src/`)**: generated bindings (`src/ipc/bindings/Profile.ts`), `src/ipc/profiles.ts`, `src/features/settings/{hooks/use-agent-access.ts,components/AgentAccessSection.tsx}`.
- **Docs**: `docs/adr/022-opt-in-mcp-workout-writes-and-full-query-surface.md`, `docs/adr/README.md`, `docs/api/mcp.md`, `docs/api/ipc.md`.
- **Dependencies**: None added (`rustix` with `fs` feature is already in `crates/vault-core/Cargo.toml`).
