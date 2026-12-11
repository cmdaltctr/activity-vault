import { describe, expect, test } from 'vitest';

import { packageManagerProblem } from './check-package-manager.mjs';

describe('packageManagerProblem', () => {
  test('allows npm', () => {
    expect(packageManagerProblem('npm/11.20.0 node/v26.12.1 darwin arm64 workspaces/false')).toBe(
      null,
    );
  });

  test('refuses pnpm and names the npm command', () => {
    const problem = packageManagerProblem('pnpm/9.15.0 npm/? node/v26.12.1 darwin arm64');
    expect(problem).toContain('pnpm');
    expect(problem).toContain('npm ci');
  });

  test('refuses yarn and bun', () => {
    expect(packageManagerProblem('yarn/1.22.22 npm/? node/v26.12.1 darwin arm64')).toContain(
      'yarn',
    );
    expect(packageManagerProblem('bun/1.2.0 npm/? node/v26.12.1 darwin arm64')).toContain('bun');
  });

  test('allows a run with no user agent, such as node called directly', () => {
    expect(packageManagerProblem(undefined)).toBe(null);
    expect(packageManagerProblem('')).toBe(null);
  });
});
