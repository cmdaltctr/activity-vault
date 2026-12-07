import { act } from 'react';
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
    timerTime: number === 3 ? 3723.4 : 600,
    distance: 1000,
    avgSpeed: 1000 / 600,
    maxSpeed: 2,
    avgGap: 1000 / 580,
    avgHeartRate: 120 + number,
    maxHeartRate: 130 + number,
    ascent: 5,
    descent: 4,
    calories: 50,
    avgPower: 200,
    avgCadence: 165,
  };
}

describe('LapsTable', () => {
  test('renders all laps plus a pinned Summary row and toggles sort order', async () => {
    const detail = { ...WALK, laps: [1, 2, 3].map(lap) };
    const { container } = await render(<LapsTable detail={detail} />);

    const headers = [...container.querySelectorAll('th')].map((th) => th.textContent.trim());
    expect(headers).toEqual([
      'Laps',
      'Time',
      'Cumulative Time',
      'Distance',
      'Avg Pace',
      'Avg GAP',
      'Avg HR',
      'Max HR',
      'Total Ascent',
      'Total Descent',
      'Avg Power',
      'Avg Cadence',
    ]);

    const firstCells = () =>
      [...container.querySelectorAll('tbody tr')].map((tr) =>
        tr.querySelector('td')?.textContent.trim(),
      );
    expect(firstCells()).toEqual(['1', '2', '3', 'Summary']);

    const rows = [...container.querySelectorAll('tbody tr')];
    expect(rows[2]?.textContent).toContain('1:02:03.4');

    const sortBtn = container.querySelector('th button');
    expect(sortBtn).not.toBeNull();
    act(() => {
      (sortBtn as HTMLElement).click();
    });
    expect(firstCells()).toEqual(['3', '2', '1', 'Summary']);
  });

  test('shows a muted empty message when the activity has no laps', async () => {
    const { container } = await render(<LapsTable detail={WALK} />);
    expect(container.textContent).toContain('No laps recorded for this activity.');
  });
});
