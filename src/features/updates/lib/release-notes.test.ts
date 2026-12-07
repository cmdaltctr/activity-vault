import { describe, expect, test } from 'vitest';

import { bannerSummary, parseReleaseNotes } from './release-notes';

const CURATED_NOTES = `### Safety and Reliability
- Safer saves preserve recordings when operations fail.
- Clearer text in light and dark appearances.

### Details
The selected changes below cover new options and fixes that affect everyday use.

### Added
- Plain-English **What's new** dialog with grouped sections.
- Curated \`RELEASE_NOTES.md\` file for readable release notes.

### Changed
- Compact update banner keeps buttons visible on one line.

### Fixed
- Long release notes no longer clip the [Update and restart](https://example.com) button.
`;

const SEMREL_NOTES = `## [0.1.0](https://github.com/cmdaltctr/activity-vault/compare/v0.0.0...v0.1.0) (2026-12-07)

### Features

* **activity:** add tabbed stats and collapsible sidebar ([f8c5665](https://github.com/cmdaltctr/activity-vault/commit/f8c5665fa7b53733e9ceba6b1c47f145e5761b65))
* add Garmin Connect import Settings tab ([d949a10](https://github.com/cmdaltctr/activity-vault/commit/d949a10371ed21c48840dd6c6824c4c950bee28f))

### Bug Fixes

* **import:** log import file counts instead of filenames ([cf8ff1b](https://github.com/cmdaltctr/activity-vault/commit/cf8ff1bca80c9aaa522e781f5e2a08f289164ecb))

### Performance Improvements

* **queries:** cache monthly totals ([1111111](https://github.com/cmdaltctr/activity-vault/commit/1111111))

### Refactoring

* **ui:** resolve all Astryx doctor warnings ([edcc1c8](https://github.com/cmdaltctr/activity-vault/commit/edcc1c8b67698ebb1547a347c0ca19788b92bc7f))
`;

describe('parseReleaseNotes', () => {
  test('returns empty sections for null or blank notes', () => {
    expect(parseReleaseNotes(null)).toEqual([]);
    expect(parseReleaseNotes('   \n\n  ')).toEqual([]);
  });

  test('parses curated sections, details prose, and strips inline Markdown', () => {
    const sections = parseReleaseNotes(CURATED_NOTES);
    expect(sections).toEqual([
      {
        kind: 'highlight',
        title: 'SAFETY AND RELIABILITY',
        paragraphs: [],
        items: [
          'Safer saves preserve recordings when operations fail.',
          'Clearer text in light and dark appearances.',
        ],
      },
      {
        kind: 'details',
        title: 'DETAILS',
        paragraphs: [
          'The selected changes below cover new options and fixes that affect everyday use.',
        ],
        items: [],
      },
      {
        kind: 'added',
        title: 'ADDED',
        paragraphs: [],
        items: [
          "Plain-English What's new dialog with grouped sections.",
          'Curated RELEASE_NOTES.md file for readable release notes.',
        ],
      },
      {
        kind: 'changed',
        title: 'CHANGED',
        paragraphs: [],
        items: ['Compact update banner keeps buttons visible on one line.'],
      },
      {
        kind: 'fixed',
        title: 'FIXED',
        paragraphs: [],
        items: ['Long release notes no longer clip the Update and restart button.'],
      },
    ]);
  });

  test('normalises semantic-release commit logs into Added, Fixed and merged Changed sections', () => {
    const sections = parseReleaseNotes(SEMREL_NOTES);
    expect(sections).toEqual([
      {
        kind: 'added',
        title: 'ADDED',
        paragraphs: [],
        items: [
          'Activity: add tabbed stats and collapsible sidebar',
          'Add Garmin Connect import Settings tab',
        ],
      },
      {
        kind: 'fixed',
        title: 'FIXED',
        paragraphs: [],
        items: ['Import: log import file counts instead of filenames'],
      },
      {
        kind: 'changed',
        title: 'CHANGED',
        paragraphs: [],
        items: ['Queries: cache monthly totals', 'Ui: resolve all Astryx doctor warnings'],
      },
    ]);
  });

  test('handles plain single-line notes without headings', () => {
    expect(parseReleaseNotes('Faster import.')).toEqual([
      {
        kind: 'highlight',
        title: 'HIGHLIGHTS',
        paragraphs: [],
        items: ['Faster import.'],
      },
    ]);
  });

  test('strips HTML comments, bare commit hashes, empty headings, and commit-only lines', () => {
    const raw = [
      '<!-- internal comment -->',
      '  ### Highlights',
      '  ### Reverts',
      '  - Revert experimental sidebar layout ([1234abc])',
      '  ### Fixed',
      '  - ([deadbeef])',
      '  - Keep profile open on failure ([53b17ac])',
    ].join('\n');
    expect(parseReleaseNotes(raw)).toEqual([
      {
        kind: 'changed',
        title: 'CHANGED',
        paragraphs: [],
        items: ['Revert experimental sidebar layout'],
      },
      {
        kind: 'fixed',
        title: 'FIXED',
        paragraphs: [],
        items: ['Keep profile open on failure'],
      },
    ]);
  });

  test('maps explicit Highlights heading to HIGHLIGHTS', () => {
    expect(parseReleaseNotes('### Highlights\n- Shorter banner.')).toEqual([
      {
        kind: 'highlight',
        title: 'HIGHLIGHTS',
        paragraphs: [],
        items: ['Shorter banner.'],
      },
    ]);
  });
});

describe('bannerSummary', () => {
  test('falls back to current version when notes are empty or only have a long highlight', () => {
    expect(bannerSummary(null, '0.1.0')).toBe('You have version 0.1.0.');
    expect(bannerSummary('   ', '0.1.0')).toBe('You have version 0.1.0.');
    const longHighlight = `### Highlights\n- ${'A'.repeat(111)}`;
    expect(bannerSummary(longHighlight, '0.1.0')).toBe('You have version 0.1.0.');
    const exactHighlight = `### Highlights\n- ${'A'.repeat(110)}`;
    expect(bannerSummary(exactHighlight, '0.1.0')).toBe('A'.repeat(110));
  });

  test('keeps a short single-line note verbatim', () => {
    expect(bannerSummary('Faster import.', '1.2.0')).toBe('Faster import.');
  });

  test('uses a short highlight from curated notes when available', () => {
    const shortHighlight = `### Highlights\n- Faster watch sync and a cleaner update notice.\n\n### Fixed\n- Fixed header clipping.\n`;
    expect(bannerSummary(shortHighlight, '0.1.0')).toBe(
      'Faster watch sync and a cleaner update notice.',
    );
  });

  test('summarises counts cleanly for long or semantic-release notes', () => {
    expect(bannerSummary(SEMREL_NOTES, '0.0.0')).toBe('2 additions, 2 changes and 1 fix.');
  });

  test('handles singular and plural counts across categories', () => {
    expect(
      bannerSummary(
        '### Added\n- One very long feature description that keeps going well past the one hundred and ten character compact banner threshold limit.',
        '0.1.0',
      ),
    ).toBe('1 addition.');
    expect(bannerSummary('### Changed\n- A\n### Fixed\n- B\n- C', '0.1.0')).toBe(
      '1 change and 2 fixes.',
    );
  });
});
