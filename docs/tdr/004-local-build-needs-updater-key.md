# TDR-004: A local `tauri build` needs the updater key

- **Date:** 2026-12-05
- **Status:** Accepted
- **Deciders:** Project owner
- **Tags:** tauri, build, release, signing

## Context

Task 3.2 put the updater public key in `src-tauri/tauri.conf.json` and set `bundle.createUpdaterArtifacts: true`, so every release has a signed `.app.tar.gz`, a `.sig` and `latest.json` (design D12). The updater plugin itself arrives in task 11.1.

### Root cause

1. With `createUpdaterArtifacts: true`, the bundler must sign the update. Without the private key it stops with: "A public key has been found, but no private key. Make sure to set `TAURI_SIGNING_PRIVATE_KEY` environment variable."
2. With a `plugins` block in the config, `tauri::generate_context!` emits code that calls `serde_json`. The app crate failed to compile (`E0433: cannot find serde_json`) until `serde_json` was added to `src-tauri/Cargo.toml`.

## Decision

- Keep both settings in `tauri.conf.json`. CI (`release.yml`) and `scripts/release-local.sh` set `TAURI_SIGNING_PRIVATE_KEY` and its password.
- `src-tauri` depends on `serde_json` for the generated context.
- For a local test build without the key, turn off the updater artifacts for that build only:

  ```sh
  npm run tauri build -- --config '{"bundle":{"createUpdaterArtifacts":false}}'
  ```

- For a signed local build, pass the key as a file path, so the value never appears in the shell:

  ```sh
  TAURI_SIGNING_PRIVATE_KEY=<path to key file outside the repo> \
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$(cat <path to password file>)" npm run tauri build
  ```

## Consequences

### Positive

- One config for releases. No second config file to keep in step.

### Negative

- A plain `npm run tauri build` fails on a Mac without the key. The error says why.

### Neutral

- `npm run tauri dev` and `npm run check` do not bundle, so they need no key.

## Alternatives Considered

| Option                                        | Rejected because                                     |
| --------------------------------------------- | ---------------------------------------------------- |
| **Set `createUpdaterArtifacts` only in CI**   | Needs a second config file or long `--config` in CI. |
| **Add the updater keys in task 11.1 instead** | Task 3.4 must publish `latest.json` with v0.1.0.     |

## How to recognise and handle this again

1. Symptom: `npm run tauri build` ends with "A public key has been found, but no private key".
2. Use the unsigned command above, or set the key variables.

## Revisit triggers

- Tauri v3 removes `createUpdaterArtifacts` (the docs say it will).

## References

- [Research](../research.md), [ADR-009](../adr/009-github-releases-updater.md), `src-tauri/tauri.conf.json`, `.agents/skills/release/SKILL.md`
