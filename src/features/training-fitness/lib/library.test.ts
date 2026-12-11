import { describe, expect, it } from 'vitest';

import type { GearRow } from '../../../ipc/bindings/GearRow';
import { DASH } from '../../../shared/lib/units';
import { filterGear, gearRows, weeklyRows } from './library';

const gear: GearRow = {
  gearKey: 'g1',
  displayName: 'Road shoes',
  makeName: 'Acme',
  modelName: 'Swift 2',
  gearType: 'Shoes',
  status: 'active',
  retired: false,
  dateBegin: '2023-05-01',
  dateEnd: null,
  maxDistanceM: 800_000,
  reportedDistanceM: 412_345,
  reportedActivities: 61,
};

describe('gearRows', () => {
  it('formats names, dates and kilometres', () => {
    expect(gearRows([gear])).toEqual([
      {
        id: 'g1',
        name: 'Road shoes',
        type: 'Shoes',
        makeModel: 'Acme Swift 2',
        retired: false,
        since: '1 May 2023',
        until: DASH,
        distance: '412.3 km',
        limit: '800.0 km',
        activities: '61',
        progress: 412_345 / 800_000,
      },
    ]);
  });

  it('falls back to make and model, and shows dashes for missing values', () => {
    const [row] = gearRows([
      {
        ...gear,
        displayName: null,
        modelName: null,
        gearType: null,
        retired: true,
        dateBegin: null,
        dateEnd: '2024-01-31',
        maxDistanceM: null,
        reportedDistanceM: null,
        reportedActivities: null,
      },
    ]);
    expect(row).toMatchObject({
      name: 'Acme',
      type: DASH,
      makeModel: 'Acme',
      retired: true,
      since: DASH,
      until: '31 Jan 2024',
      distance: DASH,
      limit: DASH,
      activities: DASH,
      progress: null,
    });
  });

  it('gives progress only when both distances are known and the limit is above zero', () => {
    expect(gearRows([{ ...gear, maxDistanceM: 0 }])[0]?.progress).toBeNull();
    expect(gearRows([{ ...gear, reportedDistanceM: null }])[0]?.progress).toBeNull();
    expect(gearRows([{ ...gear, reportedDistanceM: 0 }])[0]?.progress).toBe(0);
    expect(gearRows([{ ...gear, reportedDistanceM: 900_000 }])[0]?.progress).toBe(1.125);
  });

  it('names gear with nothing at all as Unnamed gear', () => {
    const [row] = gearRows([{ ...gear, displayName: ' ', makeName: null, modelName: null }]);
    expect(row?.name).toBe('Unnamed gear');
    expect(row?.makeModel).toBe(DASH);
  });
});

describe('filterGear', () => {
  const rows = gearRows([gear, { ...gear, gearKey: 'g2', retired: true }]);

  it('keeps every item for All, and splits active from retired', () => {
    expect(filterGear(rows, 'all').map((r) => r.id)).toEqual(['g1', 'g2']);
    expect(filterGear(rows, 'active').map((r) => r.id)).toEqual(['g1']);
    expect(filterGear(rows, 'retired').map((r) => r.id)).toEqual(['g2']);
  });
});

describe('weeklyRows', () => {
  it('formats each week, newest first', () => {
    const rows = weeklyRows([
      {
        weekStartDate: '2024-02-26',
        weekEndDate: '2024-03-03',
        activityCount: 4,
        distanceM: 42_195,
        durationS: 14_430,
        calories: 2_345.4,
      },
      {
        weekStartDate: '2024-03-04',
        weekEndDate: null,
        activityCount: null,
        distanceM: null,
        durationS: null,
        calories: null,
      },
    ]);
    expect(rows).toEqual([
      {
        id: '2024-03-04',
        week: '4 Mar 2024',
        activities: DASH,
        distance: DASH,
        duration: DASH,
        calories: DASH,
      },
      {
        id: '2024-02-26',
        week: '26 Feb 2024 – 3 Mar 2024',
        activities: '4',
        distance: '42.2 km',
        duration: '4:01',
        calories: '2,345 kcal',
      },
    ]);
  });
});
