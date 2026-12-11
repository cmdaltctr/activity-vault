import { describe, expect, test } from 'vitest';

import {
  ALL,
  NO_FILTERS,
  isFiltered,
  sportOptions,
  toActivityFilter,
  yearOptions,
  type ListFilters,
} from './filters';

describe('toActivityFilter (spec activity-list, filters)', () => {
  test('no filter sends an empty filter, so every activity is listed', () => {
    expect(toActivityFilter(NO_FILTERS)).toEqual({});
  });

  test('sport, year and date range all reach the query, combined', () => {
    const filters: ListFilters = {
      sport: 'cycling',
      year: 2019,
      range: { start: '2019-03-01', end: '2019-03-31' },
    };
    expect(toActivityFilter(filters)).toEqual({
      sport: 'cycling',
      year: 2019,
      from: '2019-03-01',
      to: '2019-03-31',
    });
  });

  test('only the set fields are sent', () => {
    expect(toActivityFilter({ ...NO_FILTERS, year: 2020 })).toEqual({ year: 2020 });
  });

  test('a start date alone sends only "from", an end date alone only "to"', () => {
    const fromOnly: ListFilters = { ...NO_FILTERS, range: { start: '2019-03-01', end: null } };
    const toOnly: ListFilters = { ...NO_FILTERS, range: { start: null, end: '2019-03-31' } };
    expect(toActivityFilter(fromOnly)).toEqual({ from: '2019-03-01' });
    expect(toActivityFilter(toOnly)).toEqual({ to: '2019-03-31' });
  });
});

describe('isFiltered', () => {
  test('no filter is not filtered: an empty list then means an empty profile', () => {
    expect(isFiltered(NO_FILTERS)).toBe(false);
  });

  test.each<[string, ListFilters]>([
    ['sport', { ...NO_FILTERS, sport: 'yoga' }],
    ['year', { ...NO_FILTERS, year: 2019 }],
    ['range', { ...NO_FILTERS, range: { start: '2019-01-01', end: '2019-01-02' } }],
    ['start date', { ...NO_FILTERS, range: { start: '2019-01-01', end: null } }],
    ['end date', { ...NO_FILTERS, range: { start: null, end: '2019-01-02' } }],
  ])('a %s filter is filtered', (_name, filters) => {
    expect(isFiltered(filters)).toBe(true);
  });
});

describe('sportOptions (spec activity-list, "Filter by sport" and "Sport names")', () => {
  test('"All sports" first, then only the profile sports by display name', () => {
    expect(sportOptions(['yoga', 'cycling', 'strength_training'])).toEqual([
      { value: ALL, label: 'All sports' },
      { value: 'cycling', label: 'Cycling' },
      { value: 'strength_training', label: 'Strength training' },
      { value: 'yoga', label: 'Yoga' },
    ]);
  });

  test('an empty profile offers only "All sports"', () => {
    expect(sportOptions([])).toEqual([{ value: ALL, label: 'All sports' }]);
  });
});

describe('yearOptions (spec activity-list, "Filter by year")', () => {
  test('"All years" first, then the newest year first', () => {
    expect(yearOptions([2018, 2020, 2019])).toEqual([
      { value: ALL, label: 'All years' },
      { value: '2020', label: '2020' },
      { value: '2019', label: '2019' },
      { value: '2018', label: '2018' },
    ]);
  });
});
