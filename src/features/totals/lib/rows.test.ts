import { describe, expect, test } from 'vitest';

import type { SportTotals } from '../../../ipc/bindings/SportTotals';
import { periodSummary, totalsRows } from './rows';

const totals = (over: Partial<SportTotals> & { sport: string }): SportTotals => ({
  count: 1,
  distance: null,
  movingTime: null,
  ascent: null,
  ...over,
});

describe('totalsRows (spec activity-totals, "Month totals per sport")', () => {
  test('formats distance in km, moving time as h:mm, ascent in m and the count', () => {
    const [row] = totalsRows([
      totals({
        sport: 'cycling',
        count: 12,
        distance: 123_456,
        movingTime: 18_120,
        ascent: 1234.6,
      }),
    ]);
    expect(row).toEqual({
      id: 'cycling',
      sport: 'Cycling',
      badge: 'blue',
      count: '12',
      distance: '123.5 km',
      movingTime: '5:02',
      ascent: '1,235 m',
    });
  });

  test('yoga shows its time and count, and a dash for distance and ascent (null)', () => {
    const [row] = totalsRows([totals({ sport: 'yoga', count: 10, movingTime: 36_000 })]);
    expect(row).toMatchObject({ count: '10', movingTime: '10:00', distance: '–', ascent: '–' });
  });

  test('yoga recorded as 0 m distance and 0 m ascent still shows dashes', () => {
    const [row] = totalsRows([
      totals({ sport: 'yoga', count: 10, distance: 0, movingTime: 36_000, ascent: 0 }),
    ]);
    expect(row).toMatchObject({ distance: '–', ascent: '–' });
  });

  test('a sport with distance keeps a real 0 m ascent', () => {
    const [row] = totalsRows([totals({ sport: 'walking', distance: 5000, ascent: 0 })]);
    expect(row?.ascent).toBe('0 m');
  });

  test('a sport without distance keeps an ascent above 0 m', () => {
    const [row] = totalsRows([totals({ sport: 'rock_climbing', ascent: 50 })]);
    expect(row?.ascent).toBe('50 m');
  });

  test('missing moving time is a dash', () => {
    const [row] = totalsRows([totals({ sport: 'walking', distance: 5000 })]);
    expect(row?.movingTime).toBe('–');
  });

  test('a large count uses a thousands separator', () => {
    const [row] = totalsRows([totals({ sport: 'walking', count: 1234 })]);
    expect(row?.count).toBe('1,234');
  });

  test('rows are sorted by sport name as shown, not by key', () => {
    const rows = totalsRows([
      totals({ sport: 'generic' }),
      totals({ sport: 'lap_swimming' }),
      totals({ sport: 'cardio_training' }),
    ]);
    expect(rows.map((row) => row.sport)).toEqual(['Cardio training', 'Lap swimming', 'Other']);
  });

  test('no totals give no rows', () => {
    expect(totalsRows([])).toEqual([]);
  });

  test('maps every sport to its consistent badge colour (spec appearance)', () => {
    const rows = totalsRows([
      totals({ sport: 'yoga' }),
      totals({ sport: 'walking' }),
      totals({ sport: 'unknown_sport' }),
    ]);
    expect(rows.map((row) => [row.sport, row.badge])).toEqual([
      ['Unknown sport', 'neutral'],
      ['Walking', 'green'],
      ['Yoga', 'purple'],
    ]);
  });
});

describe('periodSummary', () => {
  test('sums distance, moving time, activities and ascent across sports', () => {
    expect(
      periodSummary([
        totals({ sport: 'cycling', count: 3, distance: 40_000, movingTime: 7200, ascent: 300 }),
        totals({ sport: 'yoga', count: 2, distance: null, movingTime: 3600, ascent: 0 }),
      ]),
    ).toEqual([
      { label: 'Distance', value: '40.0 km' },
      { label: 'Moving time', value: '3:00' },
      { label: 'Activities', value: '5' },
      { label: 'Ascent', value: '300 m' },
    ]);
  });

  test('returns empty array when no sports have activities', () => {
    expect(periodSummary([])).toEqual([]);
  });

  test('shows dashes when distance or ascent are absent across all sports', () => {
    expect(
      periodSummary([
        totals({ sport: 'yoga', count: 4, distance: 0, movingTime: 3600, ascent: 0 }),
      ]),
    ).toEqual([
      { label: 'Distance', value: '–' },
      { label: 'Moving time', value: '1:00' },
      { label: 'Activities', value: '4' },
      { label: 'Ascent', value: '–' },
    ]);
  });

  test('keeps 0 m ascent when a sport moved, and keeps non-zero ascent without distance', () => {
    expect(periodSummary([totals({ sport: 'walking', distance: 5000, ascent: 0 })])).toEqual([
      { label: 'Distance', value: '5.0 km' },
      { label: 'Moving time', value: '–' },
      { label: 'Activities', value: '1' },
      { label: 'Ascent', value: '0 m' },
    ]);
    expect(periodSummary([totals({ sport: 'rock_climbing', ascent: 50 })])).toEqual([
      { label: 'Distance', value: '–' },
      { label: 'Moving time', value: '–' },
      { label: 'Activities', value: '1' },
      { label: 'Ascent', value: '50 m' },
    ]);
  });

  test('shows a dash for ascent when all rows have null ascent', () => {
    expect(periodSummary([totals({ sport: 'lap_swimming', distance: 600, ascent: null })])).toEqual(
      [
        { label: 'Distance', value: '0.6 km' },
        { label: 'Moving time', value: '–' },
        { label: 'Activities', value: '1' },
        { label: 'Ascent', value: '–' },
      ],
    );
  });
});
