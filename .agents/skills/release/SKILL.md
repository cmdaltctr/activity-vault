---
name: release
description: Release Activity Vault. Use when you publish a new version, run or debug release.yml, do a manual release with scripts/release-local.sh, roll back a bad release, rotate the updater key, or fix a failed release (missing secret, tauri-action error, Gatekeeper, missing latest.json).
---

# Release Activity Vault

Design D12 and AGENTS.md section 12 are the source. This skill is the runbook.

## How a release works

- `release.yml` job 1 runs semantic-release 26 with `.releaserc.json`. It reads the commit types since the last `vX.Y.Z` tag:
  - `feat` gives a minor release. `fix`, `perf`, `refactor` and `revert` give a patch.
  - A `BREAKING CHANGE` footer or `!` gives a major release (from 0.x it goes to 1.0.0).
  - Other types give no release.
- Job 1 pushes the tag only. It makes no commit and no GitHub release. It resolves plain-English notes via `scripts/resolve-release-notes.mjs`: an exact `## X.Y.Z` section in `RELEASE_NOTES.md`, else `## Unreleased` when `RELEASE_NOTES.md` changed since the last tag, else cleaned `semantic-release` notes.
- Job 2 checks out the tag, runs `scripts/bump-version.mjs X.Y.Z` in the CI checkout only, then `tauri-apps/tauri-action@v1` builds for `aarch64-apple-darwin` and creates the release with `.dmg`, `.app.tar.gz`, `.sig` and `latest.json`.
- The files in the repo always keep version `0.0.0`. The real version lives in tags and releases.

## Before the first release

1. Task 3.2 is done: `tauri.conf.json` has the updater public key, the endpoint `https://github.com/cmdaltctr/activity-vault/releases/latest/download/latest.json` and `bundle.createUpdaterArtifacts: true`.
2. The repo secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` exist (Settings, Secrets and variables, Actions).
3. Nothing else to set for the token: `release.yml` asks for `contents: write` itself.

## First release: v0.1.0, not v1.0.0

semantic-release starts at 1.0.0 when no release tag exists. To start at 0.1.0, tag the first commit on `main` as `v0.0.0` once, before the first run:

```sh
git fetch origin
git tag v0.0.0 "$(git rev-list --max-parents=0 origin/main)"
git push origin v0.0.0
```

Then the first run sees `0.0.0` as the last release, and one `feat` commit makes `0.1.0`.

- At least one `feat:` commit must be on `main` after that tag. If PR 1 is squash-merged, give the squash commit a `feat:` title. A `chore:` title gives no release.
- Do this once. Never move or delete `v0.0.0` or any other release tag: semantic-release counts from them.

## Normal flow

Since task 11.2, `release.yml` runs on every push to `main`, so each merged `feat` or `fix` ships:

1. Merge the PR to `main`. CI (`ci.yml`) must be green.
2. The **Release** workflow starts by itself. Job 1 prints "The next release version is X.Y.Z", or "no relevant changes" (then job 2 is skipped).
3. Job 2 builds and creates release `vX.Y.Z`. Check that it has 4 assets: `.dmg`, `.app.tar.gz`, `.app.tar.gz.sig`, `latest.json`.
4. To retry after a failed build, open Actions, choose **Release**, then **Run workflow** on `main`.

## Manual flow (GitHub Actions is down)

Run it on this Mac, on a clean `main` that matches `origin/main`:

```sh
export TAURI_SIGNING_PRIVATE_KEY_PATH=<path to the key file outside the repo>
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD=<the password>   # type it; never paste it into a chat or log
scripts/release-local.sh --check    # preflight only, builds nothing
scripts/release-local.sh X.Y.Z      # build, tag, upload, restore the files
```

- Pick `X.Y.Z` by the same rules as semantic-release, one step above the last tag (`git tag --list 'v*' --sort=-v:refname | head -1`).
- The script bumps the version files, builds, writes `latest.json`, pushes tag `vX.Y.Z`, runs `gh release create` with the 4 assets, then restores the version files with `git checkout`.
- The release notes come from GitHub's generated notes, not from semantic-release.

## Rollback

Rollback stops distribution. It does not downgrade any installed copy.

1. Remove `latest.json` from the bad release: `gh release delete-asset vX.Y.Z latest.json --yes`. Apps stop offering the update.
2. Keep the tag and the release. semantic-release needs the tag to count the next version.
3. Fix forward: merge a `fix:` commit and release again. The new release brings a new `latest.json`.

## Two kinds of signing: never mix them up

1. **Ad-hoc macOS code signature** (`signingIdentity: "-"` in `tauri.conf.json`). No key, no secret, no Apple account. It is why macOS asks for "Open Anyway" on the first install.
2. **Tauri updater key** (`TAURI_SIGNING_PRIVATE_KEY` and its password). It signs the `.app.tar.gz`, and the app checks that signature before it installs an update. It lives only in the GitHub secrets and in one local file outside the repo. Never paste it into a chat, log, issue or commit.

## Key rotation

Rotate the updater key only if it leaked or is lost.

1. Generate a new pair: `npm run tauri signer generate -- -w <path outside the repo>`.
2. Put the new public key in `tauri.conf.json`. Replace both GitHub secrets and the local file.
3. Release a new version.
4. Installed apps trust only the old key, so they refuse this update. Install the new `.dmg` by hand on both Macs (see "Open Anyway" below). Profiles, databases and archives are kept: they live in the data folder, not in the app.

## Failure symptoms

| Symptom                                                                              | Cause                                                                                               | Fix                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Job 1 fails with an authentication or push error                                     | The token cannot push tags                                                                          | Check that `release.yml` still has `contents: write` on job 1 and that no branch or tag rule blocks `v*` tags, then run the workflow again                                                                                                                      |
| Job 1 says "no relevant changes"                                                     | No `feat`, `fix`, `perf`, `refactor` or `revert` commit since the last tag                          | Expected. A `chore:` or `docs:` commit does not release                                                                                                                                                                                                         |
| First release is v1.0.0                                                              | Tag `v0.0.0` was missing                                                                            | Do not delete v1.0.0; carry on from 1.x, or ask the owner before you change tags                                                                                                                                                                                |
| Job 2 fails with an error about the private key or its password                      | A secret is missing or wrong                                                                        | Add or fix `TAURI_SIGNING_PRIVATE_KEY` / `_PASSWORD`, then **Re-run failed jobs**                                                                                                                                                                               |
| Job 2 (tauri-action) fails after job 1 pushed the tag                                | Build or upload error                                                                               | Fix the cause, then **Re-run failed jobs** in the same run. A new run does not help: the tag exists and there are no new commits. If Actions stays down, delete the tag (`git push origin :refs/tags/vX.Y.Z`, then `git tag -d vX.Y.Z`) and use the manual flow |
| Release has no `latest.json`, `.app.tar.gz` or `.sig`                                | `createUpdaterArtifacts` is off or the updater key was not set                                      | Turn it on (task 3.2), fix the secret, delete the incomplete release (`gh release delete vX.Y.Z --yes`, keep the tag), then **Re-run failed jobs**                                                                                                              |
| Local `npm run tauri build` stops: "A public key has been found, but no private key" | Updater artifacts need the private key (TDR-004)                                                    | Set `TAURI_SIGNING_PRIVATE_KEY` to the key file path and its password, or build unsigned with `npm run tauri build -- --config '{"bundle":{"createUpdaterArtifacts":false}}'`                                                                                   |
| The app says "Update failed" or never sees the update                                | `latest.json` is missing, points at a missing asset, or the signature does not match the public key | Open `releases/latest/download/latest.json` in a browser, check the URL and asset names, check the key pair                                                                                                                                                     |
| macOS says the app "cannot be opened" on first install                               | Ad-hoc signature, normal                                                                            | Open it once, then System Settings, Privacy & Security, **Open Anyway**. Record new behaviour in a TDR                                                                                                                                                          |
| After an update, macOS asks again for removable-volume access                        | The ad-hoc signature changes with each build, so macOS resets the grant                             | Allow it again in the prompt, or in System Settings, Privacy & Security, Files and Folders, Removable Volumes                                                                                                                                                   |
| `release-local.sh --check` fails                                                     | Preflight message names the problem                                                                 | Fix that one item and run `--check` again                                                                                                                                                                                                                       |
