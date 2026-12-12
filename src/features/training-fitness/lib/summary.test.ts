import { describe, expect, it } from 'vitest';

import type { TrainingFitnessSummary } from '../../../ipc/bindings/TrainingFitnessSummary';
import { DASH } from '../../../shared/lib/units';
import { loadZone, sportLabel, statusLabel, summaryTiles, ZONE_BADGE } from './summary';

const empty: TrainingFitnessSummary = {
  sports: [],
  sport: null,
  startDate: '2024-01-01',
  endDate: '2024-04-01',
  latestVo2Max: null,
  latestFitnessAge: null,
  latestStatus: null,
  latestLoad: null,
  vo2MaxPoints: [],
  loadPoints: [],
  statusHistory: [],
  availableYears: [],
};

describe('statusLabel', () => {
  it('turns Garmin words into plain words', () => {
    expect(statusLabel('PRODUCTIVE')).toBe('Productive');
    expect(statusLabel('NO_STATUS')).toBe('No status');
    expect(statusLabel(' peaking ')).toBe('Peaking');
  });

  it('shows a numeric status as a code and nothing as a dash', () => {
    expect(statusLabel('7')).toBe('Status code 7');
    expect(statusLabel('12')).toBe('Status code 12');
    expect(statusLabel('7A')).toBe('7a');
    expect(statusLabel('A7')).toBe('A7');
    expect(statusLabel('')).toBe(DASH);
    expect(statusLabel(null)).toBe(DASH);
  });
});

describe('sportLabel', () => {
  it('names known sports and the overall value', () => {
    expect(sportLabel('running')).toBe('Running');
    expect(sportLabel('all')).toBe('All sports');
    expect(sportLabel(null)).toBe('All sports');
  });
});

describe('loadZone', () => {
  const point = (weeklyLoad: number, tunnelMin: number | null, tunnelMax: number | null) => ({
    date: '2024-03-02',
    sport: 'running',
    weeklyLoad,
    tunnelMin,
    tunnelMax,
  });

  it('places load below, inside or above the tunnel, edges inside', () => {
    expect(loadZone(point(399, 400, 800))).toBe('low');
    expect(loadZone(point(400, 400, 800))).toBe('optimal');
    expect(loadZone(point(800, 400, 800))).toBe('optimal');
    expect(loadZone(point(801, 400, 800))).toBe('high');
  });

  it('has no zone without a whole tunnel', () => {
    expect(loadZone(point(500, null, 800))).toBeNull();
    expect(loadZone(point(500, 400, null))).toBeNull();
    expect(loadZone(null)).toBeNull();
  });
});

describe('summaryTiles', () => {
  it('shows a dash and says there was no reading when the period has none', () => {
    const tiles = summaryTiles(empty);
    expect(tiles.map((t) => t.label)).toEqual([
      'VO2 Max',
      'Fitness Age',
      'Training Status',
      'Weekly Load vs Tunnel',
    ]);
    expect(
      tiles.every(
        (t) => t.value === DASH && t.detail === 'No reading in this period' && t.zone === null,
      ),
    ).toBe(true);
  });

  it('formats the latest values with their dates and the tunnel', () => {
    const tiles = summaryTiles({
      ...empty,
      latestVo2Max: { date: '2024-03-02', sport: 'running', value: 52.25 },
      latestFitnessAge: { date: '2024-03-03', age: 36.6, description: 'Excellent' },
      latestStatus: {
        date: '2024-03-09',
        sport: 'running',
        status: 'MAINTAINING',
        fitnessLevelTrend: null,
        loadLevelTrend: null,
      },
      latestLoad: {
        date: '2024-03-09',
        sport: 'running',
        weeklyLoad: 540.4,
        tunnelMin: 420,
        tunnelMax: 820,
      },
    });
    expect(tiles.map((t) => [t.value, t.detail])).toEqual([
      ['52.3', 'Running, 2 Mar 2024'],
      ['37', 'Excellent, 3 Mar 2024'],
      ['Maintaining', '9 Mar 2024'],
      ['540', 'Optimal 420–820, 9 Mar 2024'],
    ]);
    expect(tiles[3]?.zone).toBe('optimal');
  });

  it('keeps a load without a tunnel and a fitness age without a description', () => {
    const tiles = summaryTiles({
      ...empty,
      latestFitnessAge: { date: '2024-03-03', age: 40, description: null },
      latestLoad: {
        date: '2024-03-09',
        sport: 'all',
        weeklyLoad: 300,
        tunnelMin: null,
        tunnelMax: null,
      },
    });
    expect(tiles[1]?.detail).toBe('3 Mar 2024');
    expect(tiles[3]?.detail).toBe('9 Mar 2024');
    expect(tiles[3]?.zone).toBeNull();
    for (const half of [
      { tunnelMin: 200, tunnelMax: null },
      { tunnelMin: null, tunnelMax: 400 },
    ]) {
      const [, , , tile] = summaryTiles({
        ...empty,
        latestLoad: { date: '2024-03-09', sport: 'all', weeklyLoad: 300, ...half },
      });
      expect(tile?.detail).toBe('9 Mar 2024');
    }
  });

  it('rates VO2 Max with the person’s sex and age in the reading year', () => {
    const summary = {
      ...empty,
      latestVo2Max: { date: '2025-08-20', sport: 'running', value: 43 },
    };
    const [tile] = summaryTiles(summary, { sex: 'female', birthYear: 1990 });
    expect(tile?.vo2).toEqual({ rating: 'excellent', sex: 'female', age: 35 });
    const [older] = summaryTiles(summary, { sex: 'male', birthYear: 1960 });
    expect(older?.vo2).toEqual({ rating: 'excellent', sex: 'male', age: 65 });
  });

  it('has no VO2 Max rating without a value, a sex or a birth year', () => {
    const vo2 = { date: '2025-08-20', sport: 'running', value: 43 };
    expect(summaryTiles(empty, { sex: 'female', birthYear: 1990 })[0]?.vo2).toBeNull();
    expect(summaryTiles({ ...empty, latestVo2Max: vo2 })[0]?.vo2).toBeNull();
    expect(
      summaryTiles({ ...empty, latestVo2Max: vo2 }, { sex: null, birthYear: 1990 })[0]?.vo2,
    ).toBeNull();
    expect(
      summaryTiles({ ...empty, latestVo2Max: vo2 }, { sex: 'male', birthYear: null })[0]?.vo2,
    ).toBeNull();
  });
});

describe('tile kinds and zone badges', () => {
  it('tags each tile, with or without data', () => {
    const kinds = ['vo2', 'fitness-age', 'status', 'load'];
    expect(summaryTiles(empty).map((t) => t.kind)).toEqual(kinds);
    const load = { date: '2024-03-09', sport: 'all', weeklyLoad: 300, tunnelMin: 1, tunnelMax: 9 };
    expect(summaryTiles({ ...empty, latestLoad: load }).map((t) => t.kind)).toEqual(kinds);
  });

  it('labels and explains each zone', () => {
    expect(ZONE_BADGE).toEqual({
      low: {
        label: 'Below tunnel',
        variant: 'warning',
        meaning: 'Less than your optimal range. Fine for a rest week, but fitness may slip.',
      },
      optimal: {
        label: 'In tunnel',
        variant: 'success',
        meaning: 'The right amount of training to keep improving.',
      },
      high: {
        label: 'Above tunnel',
        variant: 'error',
        meaning: 'More than optimal. A higher risk of fatigue or injury if it continues.',
      },
    });
  });
});
