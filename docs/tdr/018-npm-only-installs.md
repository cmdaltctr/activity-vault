# TDR-018: Installs run through npm only

- **Date:** 2026-12-11
- **Status:** Accepted
- **Deciders:** Project owner
- **Tags:** build, tooling

## Context

On 2026-12-11 a `pnpm install` ran in the checkout. It wrote an untracked `pnpm-lock.yaml` next to `package-lock.json` and replaced `node_modules` with pnpm's layout (`node_modules/.pnpm`). Three checks then failed or needed workarounds:

- `npm run check` failed at `prettier --check .`, because the generated `pnpm-lock.yaml` is not formatted.
- `npx astryx doctor` failed its `package-manager` check, because two lockfiles were found.
- StrykerJS could not find `@stryker-mutator/vitest-runner` without `--plugins`.

### Root cause

The project has one package manager, npm: `package-lock.json` is the only committed lockfile, and CI runs `npm ci` (`.github/workflows/ci.yml`, `release.yml`). Nothing stopped another package manager from installing.

## Decision

- `scripts/check-package-manager.mjs` runs as the `preinstall` script. It reads `npm_config_user_agent` and stops any install that is not run by npm (pnpm, yarn, bun) with: "This project uses npm, not pnpm. Delete any pnpm lockfile and run `npm ci`." It uses Node built-ins only and is tested in `scripts/check-package-manager.test.mjs`.
- The stray `pnpm-lock.yaml` was removed and `node_modules` was reinstalled with `npm ci`.
- `pnpm-lock.yaml` is not added to `.gitignore` or `.prettierignore`: hiding it would silence the checks that caught the problem.

## Consequences

### Positive

- One lockfile and one `node_modules` layout, the same as CI. Prettier, Astryx doctor and StrykerJS work with no workaround.

### Negative

- A contributor who prefers pnpm, yarn or bun must use npm here.

### Neutral

- `preinstall` also runs in CI under `npm ci`, where it passes.

## Alternatives Considered

| Option                                          | Rejected because                                                          |
| ----------------------------------------------- | ------------------------------------------------------------------------- |
| **Ignore `pnpm-lock.yaml` in Git and Prettier** | Hides a second dependency tree instead of preventing it                   |
| **`npx only-allow npm` in `preinstall`**        | Downloads a package at install time; AGENTS.md forbids remote scripts     |
| **`packageManager` field with Corepack**        | Corepack is opt-in, so a pnpm installed without it still runs the install |

## How to recognise and handle this again

1. Symptom: `prettier --check` names `pnpm-lock.yaml` or `yarn.lock`, or a tool cannot find its plugin in `node_modules`.
2. Diagnose: `ls node_modules/.pnpm` or a lockfile other than `package-lock.json` in the root.
3. Recover: move the stray lockfile out of the checkout, then run `npm ci`.

## Revisit triggers

- The project decides to move to another package manager.

## References

- [Research](../research.md), `scripts/check-package-manager.mjs`, `.github/workflows/ci.yml`
