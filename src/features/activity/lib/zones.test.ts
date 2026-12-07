import { describe, expect, test } from 'vitest';

import type { HrZones } from '../../../ipc/bindings/HrZones';
import { buildHrZonesView } from './zones';

describe('buildHrZonesView', () => {
  test('returns null when hrZones is null or empty', () => {
    expect(buildHrZonesView(null)).toBeNull();
    expect(buildHrZonesView({ source: 'fit', maxHeartRate: 185, zones: [] })).toBeNull();
  });

  test('orders zones descending from Zone 5 to Zone 1 with labels, variants and percentages', () => {
    const hrZones: HrZones = {
      source: 'fit',
      maxHeartRate: 185,
      zones: [
        { zone: 1, minBpm: 93, maxBpm: 111, seconds: 600 },
        { zone: 2, minBpm: 112, maxBpm: 129, seconds: 300 },
        { zone: 3, minBpm: 130, maxBpm: 148, seconds: 60 },
        { zone: 4, minBpm: 149, maxBpm: 166, seconds: 30 },
        { zone: 5, minBpm: 167, maxBpm: null, seconds: 10 },
      ],
    };

    const view = buildHrZonesView(hrZones);
    expect(view).not.toBeNull();
    expect(view?.sourceNote).toBeNull();
    expect(view?.rows.map((r) => r.zone)).toEqual([5, 4, 3, 2, 1]);
    expect(view?.rows[0]).toMatchObject({
      label: 'Zone 5',
      name: 'Maximum',
      rangeLabel: '> 167 bpm · Maximum',
      duration: '0:10',
      percent: 1,
      percentLabel: '1%',
      variant: 'error',
    });
    expect(view?.rows[1]).toMatchObject({
      label: 'Zone 4',
      name: 'Threshold',
      rangeLabel: '149 – 166 bpm · Threshold',
      duration: '0:30',
      percent: 3,
      percentLabel: '3%',
      variant: 'warning',
    });
    expect(view?.rows[2]).toMatchObject({
      label: 'Zone 3',
      name: 'Aerobic',
      rangeLabel: '130 – 148 bpm · Aerobic',
      duration: '1:00',
      percent: 6,
      percentLabel: '6%',
      variant: 'success',
    });
    expect(view?.rows[3]).toMatchObject({
      label: 'Zone 2',
      name: 'Easy',
      rangeLabel: '112 – 129 bpm · Easy',
      duration: '5:00',
      percent: 30,
      percentLabel: '30%',
      variant: 'accent',
    });
    expect(view?.rows[4]).toMatchObject({
      label: 'Zone 1',
      name: 'Warm Up',
      rangeLabel: '93 – 111 bpm · Warm Up',
      duration: '10:00',
      percent: 60,
      percentLabel: '60%',
      variant: 'neutral',
    });
  });

  test('includes a supporting note when zones are computed from recorded heart rate', () => {
    const computed: HrZones = {
      source: 'computed',
      maxHeartRate: 192,
      zones: [{ zone: 1, minBpm: 96, maxBpm: 115, seconds: 3725 }],
    };
    const view = buildHrZonesView(computed);
    expect(view?.sourceNote).toBe('Estimated from recorded heart rate using max HR 192 bpm');
    expect(view?.rows[0]?.duration).toBe('1:02:05');
    expect(view?.rows[0]?.percent).toBe(100);
  });

  test('handles zero total zoned seconds without NaN', () => {
    const zeroed: HrZones = {
      source: 'computed',
      maxHeartRate: null,
      zones: [{ zone: 1, minBpm: 90, maxBpm: 110, seconds: 0 }],
    };
    const view = buildHrZonesView(zeroed);
    expect(view?.rows[0]?.percent).toBe(0);
    expect(view?.rows[0]?.percentLabel).toBe('0%');
    expect(view?.sourceNote).toBe('Estimated from recorded heart rate');
  });
});
