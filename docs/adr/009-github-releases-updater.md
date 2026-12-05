# ADR-009: GitHub Releases updater with a tag-only semantic-release

- **Date:** 2026-12-05
- **Status:** Accepted
- **Deciders:** Project owner

## Context

Two Macs must get new versions without Terminal or GitHub skills.
The repo is public (MIT), so GitHub-hosted runners and Releases are free.
Branch protection on `main` must not block the release, and a half-built release must never reach users.

## Decision

Publish with GitHub Actions and update with `tauri-plugin-updater` and `tauri-plugin-process`.

- **`release.yml`**, manual (`workflow_dispatch`) until the MVP works (task 11.2), then also on push to `main`.
- **Job 1:** semantic-release 26. `feat` gives a minor release. `fix`, `perf`, `refactor` and `revert` give a patch (custom `releaseRules`). Other types give none. It pushes tag `vX.Y.Z` only: no commit, no GitHub release (no git or github plugin). It outputs the version and notes.
- **Job 2** (same workflow, only if job 1 released): check out the tag, run `scripts/bump-version.mjs` in the CI checkout only, then `tauri-action@v1` on `macos-latest` for `aarch64-apple-darwin`. It creates the release and uploads `.dmg`, `.app.tar.gz`, `.sig` and `latest.json` in one job.
- **Feed:** `https://github.com/<owner>/<repo>/releases/latest/download/latest.json`. The real URL is set in task 3.1. The public key is in `tauri.conf.json`.
- **Updater key** (`TAURI_SIGNING_PRIVATE_KEY` and password): only in GitHub secrets and one local file outside the repo.
- **Update guard:** after "Update and restart", Rust refuses new imports and rebuilds. Running work finishes, then the app installs and restarts.
- **Fallback:** `scripts/release-local.sh <version>` when Actions cannot run.
- **Rollback:** delete `latest.json` from the bad release and fix forward. It does not downgrade anyone.

## Consequences

### Positive

- Free, no other storage.
- No CI commits, so branch protection is not in the way. Repo files stay at `0.0.0`.
- One release creator, so `latest.json` never points at missing assets.
- Only signed updates install.

### Negative

- A wrong commit type means a wrong or missing release. commitlint guards this.
- A leaked updater key must be rotated, which needs a manual reinstall on both Macs.

### Neutral

- Job 2 is in the same workflow because tags pushed with `GITHUB_TOKEN` do not start other workflows.

## Alternatives Considered

| Option                                           | Rejected because                                                                               |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| **semantic-release with git and github plugins** | Commits to `main` (blocked by protection) and creates a second release next to tauri-action's. |
| **Separate tag-triggered workflow**              | Never runs: tags pushed with `GITHUB_TOKEN` do not trigger workflows.                          |
| **Manual download of each version**              | The second Mac's user should not need GitHub.                                                  |

## References

- [Research and approved stack](../research.md), sections 4 and 8
- [Design D12](../../openspec/changes/add-mvp-activity-vault/design.md), spec `app-updates`
- `AGENTS.md` section 12, [ADR-007](./007-ad-hoc-code-signing.md)
- [Integrations: GitHub Releases](../api/integrations.md#github-releases)
- tauri-action: https://github.com/tauri-apps/tauri-action
