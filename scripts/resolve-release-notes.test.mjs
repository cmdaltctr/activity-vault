import { describe, expect, test } from 'vitest';

import { cleanFallbackNotes, resolveReleaseNotes } from './resolve-release-notes.mjs';

const SAMPLE_FILE = `<!-- Keep notes in plain English. -->

## Unreleased

### Highlights
- Compact update banner with a dedicated What's New dialog.

### Added
- Plain-English release notes view with category icons.

## 0.1.0

### Highlights
- First public release of Activity Vault.
`;

const SAMPLE_FALLBACK = `## [0.2.0](https://github.com/cmdaltctr/activity-vault/compare/v0.1.0...v0.2.0) (2026-12-07)

### Features

* **updates:** add plain-English release notes dialog ([abc1234](https://github.com/cmdaltctr/activity-vault/commit/abc1234))

### Bug Fixes

* **ui:** keep update buttons visible ([def5678](https://github.com/cmdaltctr/activity-vault/commit/def5678))

### Refactoring

* **ui:** tidy update banner layout ([9999999](https://github.com/cmdaltctr/activity-vault/commit/9999999))
`;

describe('resolveReleaseNotes', () => {
  test('prefers an explicit matching version section over Unreleased', () => {
    const result = resolveReleaseNotes({
      version: '0.1.0',
      releaseNotesFile: SAMPLE_FILE,
      fallbackNotes: SAMPLE_FALLBACK,
      releaseNotesChangedSinceLastTag: false,
    });
    expect(result).toBe('### Highlights\n- First public release of Activity Vault.');
  });

  test('uses Unreleased when RELEASE_NOTES.md changed since the last tag', () => {
    const result = resolveReleaseNotes({
      version: '0.2.0',
      releaseNotesFile: SAMPLE_FILE,
      fallbackNotes: SAMPLE_FALLBACK,
      releaseNotesChangedSinceLastTag: true,
    });
    expect(result).toContain('### Highlights');
    expect(result).toContain("Compact update banner with a dedicated What's New dialog.");
    expect(result).toContain('### Added');
  });

  test('falls back to cleaned semantic-release notes when Unreleased is stale', () => {
    const result = resolveReleaseNotes({
      version: '0.2.1',
      releaseNotesFile: SAMPLE_FILE,
      fallbackNotes: SAMPLE_FALLBACK,
      releaseNotesChangedSinceLastTag: false,
    });
    expect(result).not.toContain('Compact update banner');
    expect(result).not.toContain('https://github.com');
    expect(result).not.toContain('abc1234');
    expect(result).toContain('### Added\n- Updates: add plain-English release notes dialog');
    expect(result).toContain('### Fixed\n- Ui: keep update buttons visible');
    expect(result).toContain('### Changed\n- Ui: tidy update banner layout');
  });

  test('ignores commented-out headings and skips unchanged Unreleased when only older sections changed', () => {
    const commented = [
      '<!--',
      '## Unreleased',
      '### Added',
      '- Fake commented item',
      '-->',
      '',
      '## Unreleased',
      '### Fixed',
      '- Real fix.',
      '',
      '## 0.1.0',
      '### Highlights',
      '- Updated wording for 0.1.0.',
    ].join('\n');
    const previous = [
      '## Unreleased',
      '### Fixed',
      '- Real fix.',
      '',
      '## 0.1.0',
      '### Highlights',
      '- Old wording for 0.1.0.',
    ].join('\n');

    expect(
      resolveReleaseNotes({
        version: '0.2.0',
        releaseNotesFile: commented,
        previousReleaseNotesFile: null,
        fallbackNotes: SAMPLE_FALLBACK,
      }),
    ).toBe('### Fixed\n- Real fix.');

    expect(
      resolveReleaseNotes({
        version: '0.2.1',
        releaseNotesFile: commented,
        previousReleaseNotesFile: previous,
        fallbackNotes: SAMPLE_FALLBACK,
      }),
    ).toContain('### Added\n- Updates: add plain-English release notes dialog');
  });

  test('falls back cleanly when RELEASE_NOTES.md is missing or Unreleased has only comments', () => {
    const commentOnly = '## Unreleased\n<!-- nothing written yet -->\n';
    expect(
      resolveReleaseNotes({
        version: '0.2.0',
        releaseNotesFile: commentOnly,
        fallbackNotes: SAMPLE_FALLBACK,
        releaseNotesChangedSinceLastTag: true,
      }),
    ).toContain('### Added\n- Updates: add plain-English release notes dialog');

    expect(
      resolveReleaseNotes({
        version: '0.2.0',
        releaseNotesFile: null,
        fallbackNotes: '',
        releaseNotesChangedSinceLastTag: false,
      }),
    ).toBe('Activity Vault v0.2.0');
  });
});

describe('cleanFallbackNotes', () => {
  test('merges performance and refactoring headings into a single Changed section', () => {
    const raw = [
      '### Performance Improvements',
      '* **db:** speed up totals query ([1111111](https://example.com/1111111))',
      '### Refactoring',
      '* simplify banner ([2222222](https://example.com/2222222))',
    ].join('\n');
    expect(cleanFallbackNotes(raw)).toBe(
      '### Changed\n- Db: speed up totals query\n- Simplify banner',
    );
  });
});
