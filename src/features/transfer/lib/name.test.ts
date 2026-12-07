import { describe, expect, test } from 'vitest';

import { MAX_WATCH_NAME_CHARS, validateWatchName } from './name';

describe('validateWatchName', () => {
  test('accepts trimmed printable ASCII between 1 and 15 characters', () => {
    expect(validateWatchName('  Arthurs Seat  ')).toEqual({ ok: true, value: 'Arthurs Seat' });
    expect(validateWatchName('123456789012345')).toEqual({ ok: true, value: '123456789012345' });
  });

  test('refuses empty, overlong, or non-ASCII names with explicit reason (spec "Name not allowed")', () => {
    expect(validateWatchName('   ')).toEqual({
      ok: false,
      reason: 'Enter a name of at least 1 character.',
    });
    expect(validateWatchName('1234567890123456')).toEqual({
      ok: false,
      reason: `Name must be at most ${String(MAX_WATCH_NAME_CHARS)} characters.`,
    });
    expect(validateWatchName('Arthur’s Seat')).toEqual({
      ok: false,
      reason:
        'Name must use printable ASCII characters only (A-Z, a-z, 0-9, spaces, standard symbols).',
    });
  });
});
