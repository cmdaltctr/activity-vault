# TDR-003: TypeScript held at 6.0, and tests may import Tauri mocks

- **Date:** 2026-12-05
- **Status:** Accepted
- **Deciders:** Project owner
- **Tags:** build, lint, typescript, tests

## Context

Two tooling limits came up in task 2.4.

1. The newest TypeScript is 7.0.2. The approved linter, typescript-eslint 8.74, supports TypeScript below 6.1 only.
2. ESLint `no-restricted-imports` bans `@tauri-apps/*` outside `src/ipc/` (`AGENTS.md` section 5). Vitest tests in feature folders need `mockIPC` from `@tauri-apps/api/mocks` (design D10).

### Root cause

1. typescript-eslint declares a peer range of `typescript <6.1`. Type-aware rules need a supported compiler.
2. The ban has no exception for test helpers, so every feature test that mocks IPC would fail lint.

## Decision

1. Pin `typescript` to 6.0.3.
2. In `eslint.config.js`, test files (`*.test.ts`, `*.test.tsx`, `src/test/**`) may import `@tauri-apps/api/mocks` and nothing else from `@tauri-apps/*`. A test that imports `@tauri-apps/api/core` still fails lint.

## Consequences

### Positive

- Type-aware lint rules (for example `no-floating-promises`) work.
- Feature tests mock IPC the way design D10 says, and production code still goes through `src/ipc/`.

### Negative

- TypeScript 7 features and speed gains wait for typescript-eslint support.

### Neutral

- None.

## Alternatives Considered

| Option                                    | Rejected because                                   |
| ----------------------------------------- | -------------------------------------------------- |
| **TypeScript 7 with type-aware lint off** | Loses the checks the owner asked for (ADR stack).  |
| **Put all IPC tests in `src/ipc/`**       | Feature hooks could then not be tested with mocks. |

## How to recognise and handle this again

1. Symptom: `npm install` warns about the typescript-eslint peer range, or lint fails with a parser error after a TypeScript upgrade.
2. Diagnose: `npm view typescript-eslint peerDependencies`.
3. Upgrade TypeScript only to a version in that range.

## Revisit triggers

- typescript-eslint releases support for TypeScript 6.1 or 7.

## References

- [Research](../research.md), `eslint.config.js`, `package.json`, `AGENTS.md` section 5
