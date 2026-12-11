import { describe, expect, test } from 'vitest';

import { resolveOpenBounds } from './use-health-date-state';

const TODAY = '2026-12-11';

describe('resolveOpenBounds (Heart Rate and Steps Start/End dates)', () => {
  test('both dates are used as picked', () => {
    expect(resolveOpenBounds({ start: '2025-03-01', end: '2025-03-31' }, TODAY, 2019)).toEqual({
      start: '2025-03-01',
      end: '2025-03-31',
    });
  });

  test('a start date alone runs to today', () => {
    expect(resolveOpenBounds({ start: '2025-03-01', end: null }, TODAY, 2019)).toEqual({
      start: '2025-03-01',
      end: TODAY,
    });
  });

  test('a future start date alone ends on itself, never before it', () => {
    expect(resolveOpenBounds({ start: '2027-01-05', end: null }, TODAY, 2019)).toEqual({
      start: '2027-01-05',
      end: '2027-01-05',
    });
  });

  test('an end date alone starts on 1 January of the first year with data', () => {
    expect(resolveOpenBounds({ start: null, end: '2025-03-31' }, TODAY, 2019)).toEqual({
      start: '2019-01-01',
      end: '2025-03-31',
    });
  });

  test('an end date before any data, or with no data, starts on the end date', () => {
    expect(resolveOpenBounds({ start: null, end: '2018-06-30' }, TODAY, 2019)).toEqual({
      start: '2018-06-30',
      end: '2018-06-30',
    });
    expect(resolveOpenBounds({ start: null, end: '2025-03-31' }, TODAY, null)).toEqual({
      start: '2025-03-31',
      end: '2025-03-31',
    });
  });
});
