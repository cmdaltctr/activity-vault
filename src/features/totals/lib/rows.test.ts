import { describe, expect, test } from 'vitest';

import type { SportTotals } from '../../../ipc/bindings/SportTotals';
import { totalsRows } from './rows';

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
});
