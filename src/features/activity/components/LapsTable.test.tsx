import { describe, expect, test } from 'vitest';

import type { ActivityLap } from '../../../ipc/bindings/ActivityLap';
import { render } from '../../../test/render';
import { WALK } from '../lib/test-detail';
import { LapsTable } from './LapsTable';

/** A synthetic 1 km lap; lap 3 lasts over an hour. */
function lap(number: number): ActivityLap {
  return {
    number,
    startTimeUtc: 1549001100 + number * 600,
    elapsedTime: 600,
    movingTime: number === 3 ? 3723 : 600,
    timerTime: null,
    distance: 1000,
    avgSpeed: 1000 / 600,
    maxSpeed: 2,
    avgGap: null,
    avgHeartRate: 120,
    maxHeartRate: 130,
    ascent: 5,
    descent: 4,
    calories: 50,
    avgPower: null,
    avgCadence: null,
  };
}

describe('LapsTable (spec activity-detail, "Laps")', () => {
  test('an activity with 6 laps shows all 6 rows (task 8.5)', async () => {
    const detail = { ...WALK, laps: [1, 2, 3, 4, 5, 6].map(lap) };
    const { container } = await render(<LapsTable detail={detail} />);
    const rows = [...container.querySelectorAll('tbody tr')];
    expect(rows.map((tr) => tr.querySelector('td')?.textContent)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
    ]);
    expect([...container.querySelectorAll('th')].map((th) => th.textContent)).toEqual([
      'Lap',
      'Distance',
      'Duration',
      'Pace',
      'Avg HR',
    ]);
    expect(rows[2]?.textContent).toContain('1:02:03');
  });

  test('an activity without laps shows no laps section', async () => {
    const { container } = await render(<LapsTable detail={WALK} />);
    expect(container.textContent).toBe('');
  });
});
