# Tasks

## 1. Profile Permission & Error Model (`vault-core` + IPC + Settings UI)

- [x] 1.1 Add `agent_write_workouts: bool` (`#[serde(default)]`) to `Profile` in `crates/vault-core/src/profiles/model.rs`, `ProfileStore::set_agent_write_workouts` in `crates/vault-core/src/profiles/mod.rs`, and `Error::WritesNotAllowed` (`writes_not_allowed`) in `crates/vault-core/src/error.rs`. Verify with unit tests covering default `false`, backwards-compatible loading of legacy `profiles.json`, toggling persistence, and error wording (`cargo test -p vault-core profiles error`).
- [x] 1.2 Add the `set_agent_write_workouts` Tauri command in `src-tauri/src/commands/profiles.rs`, register it in `src-tauri/src/app.rs`, regenerate TypeScript bindings (`npm run gen:types`), add the typed wrapper in `src/ipc/profiles.ts`, and update `docs/api/ipc.md`. Verify with Rust IPC tests (`cargo test -p activity-vault commands::ipc_tests`) and Vitest (`npx vitest run src/ipc/profiles.test.ts`).
- [x] 1.3 Add the opt-in "Allow AI tools to manage workouts and calendar" Astryx `Switch` to `src/features/settings/components/AgentAccessSection.tsx` and `src/features/settings/hooks/use-agent-access.ts` (shown only while AI integration is enabled). Verify with `npx vitest run src/features/settings/hooks/use-agent-access.test.tsx src/features/settings/components/AgentAccessSection.test.tsx` and `npx astryx doctor --built src/features/settings`.

## 2. Cross-Process Calendar Locking & Batch Operations (`vault-core::calendar`)

- [x] 2.1 Add `with_lock` using `rustix::fs::flock` on sibling `training-calendar.lock` and switch `store::save` to unique temp filenames (`training-calendar.<pid>.<uuid>.tmp` cleaned up on error) in `crates/vault-core/src/calendar/store.rs`. Wrap all mutating calendar functions in `crates/vault-core/src/calendar/mod.rs` with `with_lock`. Verify with unit and multi-threaded concurrency tests in `calendar` (`cargo test -p vault-core calendar`).
- [x] 2.2 Add atomic `add_calendar_entries` (1..=60 `YYYY-MM-DD` dates, validated all-or-nothing) and `delete_calendar_entries` (1..=60 entry IDs, validated all-or-nothing), and return removed entry count from `delete_workout_template` (or add a companion helper preserving existing callers) in `crates/vault-core/src/calendar/mod.rs`. Verify with unit tests covering valid batches, partial-error rollback and max-size limits (`cargo test -p vault-core calendar`).

## 3. Agent Vault Read & Write Surface (`vault-core::queries::agent`)

- [x] 3.1 Split `crates/vault-core/src/queries/agent/` into `mod.rs`, `health.rs`, `library.rs`, `calendar.rs` and `sql.rs` (each under 500 lines). Extend `SharedProfile` with `can_write_workouts: bool` (`canWriteWorkouts`) and add `require_read` / `require_write` checks so `off` returns `ProfileNotAvailable` and `agent_write_workouts: false` returns `WritesNotAllowed`. Verify with unit tests (`cargo test -p vault-core queries::agent`).
- [x] 3.2 Implement the 8 new read methods on `AgentVault` (`heart_rate_summary`, `abnormal_hr_events`, `steps_summary`, `personal_records`, `hydration_summary`, `monthly_distance`, `fitness_library` respecting `hidden-imported-workouts.json`, and `training_calendar` with optional `from`/`to` and `include_activities`). Verify with unit tests confirming parity with app queries, zero GPS leakage at `stats`, and `training_calendar` working without an SQLite database (`cargo test -p vault-core queries::agent`).
- [x] 3.3 Implement the 4 gated write methods on `AgentVault` (`save_workout`, `delete_workout`, `schedule_workout`, `unschedule_workout`), writing privacy-safe audit log entries under target `mcp` (no names, notes, dates, IDs or paths). Verify with unit tests covering permission gating, `off` vs read-only vs enabled states, workout validation errors, batch scheduling/unscheduling, and audit log sanitisation (`cargo test -p vault-core queries::agent`).

## 4. MCP Server Tools, Schemas & Documentation (`src-tauri/src/mcp` + `docs/api/mcp.md`)

- [x] 4.1 Split `src-tauri/src/mcp/params.rs` into `src-tauri/src/mcp/params/{mod,activities,health,calendar}.rs` with `JsonSchema` types and validation helpers for all 12 new tools (including full v2 workout block/step/duration/target schemas and clear watch-limit descriptions). Verify with schema and parser unit tests (`cargo test -p activity-vault mcp::params`).
- [x] 4.2 Split `src-tauri/src/mcp/tools.rs` into `src-tauri/src/mcp/tools/{mod,read,calendar}.rs`, register all 21 tools in `VaultServer`, update `INSTRUCTIONS`, and update the tool-inventory test to assert the exact 21 tool names. Verify with `cargo test -p activity-vault mcp`.
- [x] 4.3 Update `docs/api/mcp.md` with the `agentWriteWorkouts` permission rule, the 21-tool table, error messages (`writes_not_allowed`), audit logging behaviour, and cross-process calendar locking notes. Verify links and formatting with Prettier (`npx prettier --check docs/api/mcp.md docs/api/ipc.md`).

## 5. Verification, Mutation Check & Live Smoke Test

- [x] 5.1 Run mutation checks on changed `vault-core` logic (`git diff main > "$TMPDIR/pr.diff" && cargo mutants -p vault-core --in-diff "$TMPDIR/pr.diff"`), kill surviving mutants with tests or mark equivalents, and report results.
- [x] 5.2 Run full local CI (`npm run check`) and verify zero format, lint, type, fallow, file-length, privacy, binding-drift, Vitest or `cargo test` failures.
- [x] 5.3 Smoke-test the built `--mcp` binary against a temporary profile: confirm `list_profiles` returns `canWriteWorkouts`, confirm write tools fail while disabled, enable `agentWriteWorkouts`, create and schedule a workout via MCP, and confirm it appears in `get_training_calendar` and in the desktop Calendar page on focus.

## Workflow follow-up

- Open PR from `feat/add-mcp-workouts-and-full-queries` to `main` after `npm run check` passes.
- Archive the change with `openspec archive` after review and merge.
