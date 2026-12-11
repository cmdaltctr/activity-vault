import { describe, expect, it } from 'vitest';

import type { SleepSummary } from '../../../ipc/bindings/SleepSummary';
import { chartTitle, nightTimes, stageTiles } from './summary';

const BASE: SleepSummary = {
  granularity: 'daily',
  startDate: '2024-03-01',
  endDate: '2024-03-07',
  nights: 3,
  avgTotalS: 7.5 * 3600,
  avgDeepS: 3600,
  avgLightS: 4.5 * 3600 + 29,
  avgRemS: null,
  avgAwakeS: 1800,
  night: null,
  points: [],
  availableYears: [],
};

/** Unix seconds for a local wall-clock time, so the test holds under any `TZ`. */
const localSeconds = (h: number, m: number, day = 1) =>
  new Date(2024, 2, day, h, m).getTime() / 1000;

describe('stageTiles', () => {
  it('formats the average night and each stage as h:mm, with a dash for missing REM', () => {
    expect(stageTiles(BASE)).toEqual([
      { label: 'Avg Sleep', value: '7:30' },
      { label: 'Deep', value: '1:00' },
      { label: 'Light', value: '4:30' },
      { label: 'REM', value: '–' },
      { label: 'Awake', value: '0:30' },
    ]);
  });
});

describe('chartTitle', () => {
  it('names the bars by granularity', () => {
    expect(chartTitle('daily')).toBe('Nightly Sleep');
    expect(chartTitle('intraday')).toBe('Nightly Sleep');
    expect(chartTitle('weekly')).toBe('Weekly Averages');
    expect(chartTitle('monthly')).toBe('Monthly Averages');
  });
});

describe('nightTimes', () => {
  it('is null without a night', () => {
    expect(nightTimes(null)).toBeNull();
  });

  it('gives local bed and wake times and the time in bed', () => {
    const times = nightTimes({
      sleepStartUtc: localSeconds(23, 5, 1),
      sleepEndUtc: localSeconds(6, 50, 2),
      confirmation: 'ENHANCED_CONFIRMED_FINAL',
      retro: false,
    });
    expect(times).toEqual({ bedtime: '23:05', wake: '06:50', inBed: '7:45' });
  });

  it('uses a dash for a missing start or end', () => {
    expect(
      nightTimes({
        sleepStartUtc: null,
        sleepEndUtc: localSeconds(7, 0),
        confirmation: null,
        retro: true,
      }),
    ).toEqual({ bedtime: '–', wake: '07:00', inBed: '–' });
    expect(
      nightTimes({
        sleepStartUtc: localSeconds(1, 0),
        sleepEndUtc: null,
        confirmation: null,
        retro: true,
      }),
    ).toEqual({ bedtime: '01:00', wake: '–', inBed: '–' });
  });
});
