# ADR-022: Opt-in MCP workout writes, 21-tool query surface and cross-process calendar locking

- **Date:** 2026-12-12
- **Status:** Accepted
- **Deciders:** Project owner

## Context

[ADR-008](./008-stdio-mcp-mode.md) introduced Activity Vault's local stdio `--mcp` server as strictly read-only with 9 tools over `activities.db` and app logs. Since then, the app gained:

- per-day merged heart-rate and steps summaries, abnormal heart-rate alerts, dynamic personal records, hydration summaries, gear, imported workouts/training plans and weekly training reports (ADR-014, ADR-017, ADR-021), and
- a profile-scoped training calendar and structured v2 workout store in `profiles/<uuid>/training-calendar.json` outside SQLite (ADR-018, ADR-019).

Because `training-calendar.json` lives outside SQLite and several app views combine multiple tables or filter hidden keys in Rust, an AI agent connected through MCP cannot read most newer app views, cannot see saved workouts or scheduled calendar entries, and cannot draft or schedule workouts for the owner to review and sync to a watch.

Allowing MCP to write `training-calendar.json` introduces two new constraints:

1. **Permission boundary:** write capability must remain opt-in per profile and must not weaken the read-only guarantees on `activities.db`, `archive/`, `profiles.json` or mounted Garmin watches (Principle 4, ADR-011).
2. **Cross-process concurrency:** the Tauri desktop app and `activity-vault --mcp` run as separate OS processes and could otherwise race on `training-calendar.json` or collide on a fixed `training-calendar.json.tmp` path.

## Decision

1. **Orthogonal per-profile write flag (`agentWriteWorkouts`):**
   - Add `agent_write_workouts: bool` (`#[serde(default)]`, default `false`) to `Profile` in `profiles.json` (no format version bump).
   - Keep `agent_access` (`off`, `stats`, `stats_routes`) unchanged so read privacy (GPS routes) and workout write access stay independent. Turning AI integration off (`agentAccess: "off"`) blocks all read and write MCP calls regardless of `agentWriteWorkouts`.
   - Expose a per-profile toggle in **Settings > AI integration** (`AgentAccessSection`), backed by `set_agent_write_workouts`, and include `canWriteWorkouts` in MCP `list_profiles` (never exposing `sex` or `birthYear`, ADR-020).
   - Refuse write tools with `Error::WritesNotAllowed` (`writes_not_allowed`) whenever `agentWriteWorkouts` is `false`.

2. **21-tool MCP surface (no duplicated business logic):**
   - Keep the 9 existing tools unchanged (`list_profiles` adds `canWriteWorkouts`).
   - Add 8 read-only tools wrapping `vault-core::queries` and `vault-core::calendar::load_calendar`: `get_heart_rate_summary`, `list_abnormal_hr_events`, `get_steps_summary`, `get_personal_records`, `get_hydration_summary`, `get_monthly_distance`, `get_fitness_library` (bundling gear, imported workouts excluding hidden keys, imported training plans and weekly reports behind an optional `include` list) and `get_training_calendar` (with optional `from`/`to` filter and optional `include_activities`).
   - Add 4 gated write tools wrapping `vault-core::calendar`: `save_workout` (single upsert matching `SaveWorkoutTemplateInput` v2), `delete_workout`, `schedule_workout` (single date, move by `entry_id`, or atomic batch of up to 60 dates) and `unschedule_workout` (one or up to 60 entry IDs atomically).
   - Every successful MCP write emits a privacy-safe audit entry to the app log under target `mcp` (operation and count only; no names, notes, dates, IDs or paths).
   - `activities.db` stays opened with `PRAGMA query_only = ON` and the allowlist authorizer; `archive/`, `profiles.json`, `hidden-imported-workouts.json` and Garmin watches remain untouched by MCP.

3. **Cross-process advisory locking and unique temp files on `training-calendar.json`:**
   - Wrap every mutating read-modify-write in `vault-core::calendar` with an exclusive advisory lock on sibling `training-calendar.lock` via safe `rustix::fs::flock` (`rustix` is already in `crates/vault-core/Cargo.toml`, satisfying `unsafe_code = "forbid"`).
   - Write saves to a unique sibling temporary filename (`training-calendar.<pid>.<uuid>.tmp`) with `sync_all()`, atomic rename, and parent directory `sync_all()`, cleaning up the temp file on failure.

## Consequences

### Positive

- Agents can read the same health, personal record, fitness library and calendar data the owner sees in the app, and can draft and schedule structured workouts ready for review and manual watch sync.
- Read privacy (`stats` vs `stats_routes`) and local workout writes (`agentWriteWorkouts`) stay cleanly separated, and existing profiles remain strictly read-only until opted in.
- Bundling the 4 fitness-library lists into `get_fitness_library` and using one `save_workout` upsert keeps the MCP tool schema compact (21 tools total).
- Zero new Cargo dependencies; cross-process calendar writes cannot clobber temp files or lose concurrent updates.

### Negative

- Two processes can now write `training-calendar.json`, leaving a 0-byte `training-calendar.lock` sibling file inside profile folders that have saved a workout.
- MCP tool code in `src-tauri/src/mcp/` and `crates/vault-core/src/queries/agent/` must be split into submodules to stay under the 500-line file cap.

### Neutral

- ADR-008's read-only SQLite architecture (`query_only`, allowlist authorizer, short-lived connection per call) stays in force without change; this ADR extends MCP only for `training-calendar.json` writes and additional read tools.
- The desktop Calendar page already uses TanStack Query's default focus refetch, so workouts created via MCP appear automatically when returning to Activity Vault.

## Alternatives Considered

| Option                                                          | Rejected because                                                                                                     |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Add `stats_write` / `stats_routes_write` to `AgentAccess`**   | Couples GPS route privacy to local workout writes and breaks existing enum consumers and tests.                      |
| **Separate `create_workout` + `update_workout` + 4 list tools** | Duplicates the large v2 `blocks` JSON schema and adds 5 extra tool definitions to every MCP client's prompt context. |
| **Allow MCP to sync workouts directly to a Garmin watch**       | Breaks Principle 4 (watch writes happen only through explicit user clicks in the GUI, ADR-011, ADR-018).             |
| **Store workouts in SQLite instead of JSON**                    | Breaks ADR-018: saved workouts and schedules must survive rebuilding `activities.db` from `archive/`.                |
| **Add a new file-locking crate (`fs2` / `fd-lock`)**            | Unnecessary dependency; `rustix` with `features = ["fs"]` is already in `vault-core` and provides safe `flock`.      |
| **Do nothing**                                                  | Agents cannot inspect most newer app data or create/schedule workouts for the owner to review.                       |

## References

- [Research and approved stack](../research.md)
- [OpenSpec change `add-mcp-workouts-and-full-queries` design](../../openspec/changes/add-mcp-workouts-and-full-queries/design.md)
- [ADR-008: Read-only MCP server in a stdio `--mcp` mode](./008-stdio-mcp-mode.md)
- [ADR-011: Watch writes go only through GARMIN/NEWFILES](./011-watch-writes-only-through-newfiles.md)
- [ADR-018: FIT_TYPE_7 schedule writes via GARMIN/NEWFILES and profile calendar storage](./018-fit-type-7-schedule-writes-via-newfiles.md)
- [ADR-019: Workout format v2 with a free list of typed steps and repeats](./019-workout-format-v2-free-step-list.md)
- [ADR-021: Deleted imported workouts are hidden by key, not removed from the archive](./021-hide-deleted-imported-workouts.md)
- [MCP API](../api/mcp.md)
