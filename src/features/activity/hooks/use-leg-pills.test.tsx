import { act, useState } from 'react';
import { expect, test } from 'vitest';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import { render } from '../../../test/render';
import { WALK } from '../lib/test-detail';
import { type LegPills, useLegPills } from './use-leg-pills';

// A synthetic triathlon file: swim, transition, bike, transition, run (ids 11 to 15).
const TRIATHLON_LEGS = [
  { id: 11, sessionIndex: 0, sport: 'open_water' },
  { id: 12, sessionIndex: 1, sport: 'transition' },
  { id: 13, sessionIndex: 2, sport: 'cycling' },
  { id: 14, sessionIndex: 3, sport: 'transition' },
  { id: 15, sessionIndex: 4, sport: 'running' },
];

const BIKE_LEG: ActivityDetail = {
  ...WALK,
  id: 13,
  sport: 'cycling',
  multisport: 'triathlon',
  legs: TRIATHLON_LEGS,
};

const RUN_LEG: ActivityDetail = { ...BIKE_LEG, id: 15, sport: 'running' };

/** The page's input: the requested activity id, and its detail once loaded. */
interface Input {
  activityId: number;
  detail: ActivityDetail | undefined;
}

/**
 * Renders the hook and returns its latest result, the ids it asked to open, and a way to
 * move the page to another activity (as choosing a pill does).
 */
async function probe(detail: ActivityDetail | undefined, activityId = detail?.id ?? 13) {
  const opened: number[] = [];
  const result: { current: LegPills | null } = { current: null };
  const control: { setInput?: (input: Input) => void } = {};
  function Probe() {
    const [input, setInput] = useState<Input>({ activityId, detail });
    control.setInput = setInput;
    result.current = useLegPills(input.activityId, input.detail, (id) => {
      opened.push(id);
    });
    return null;
  }
  await render(<Probe />);
  const show = (input: Input) => {
    act(() => {
      control.setInput?.(input);
    });
  };
  return { result, opened, show };
}

test('a triathlon leg gets its kind name and one pill per leg, numbered from 1, in order', async () => {
  const { result } = await probe(BIKE_LEG);
  expect(result.current?.kindName).toBe('Triathlon');
  expect(result.current?.tabs).toEqual([
    { id: '11', label: '1 Open water swimming' },
    { id: '12', label: '2 Transition' },
    { id: '13', label: '3 Cycling' },
    { id: '14', label: '4 Transition' },
    { id: '15', label: '5 Running' },
  ]);
});

test('the open leg is the selected pill (spec "Open the bike leg")', async () => {
  const { result } = await probe(BIKE_LEG);
  expect(result.current?.value).toBe('13');
});

test('choosing another leg opens it (spec "Move to the run leg")', async () => {
  const { result, opened } = await probe(BIKE_LEG);
  act(() => {
    result.current?.onChange('15');
  });
  expect(opened).toEqual([15]);
});

test('choosing the open leg or an unknown id opens nothing', async () => {
  const { result, opened } = await probe(BIKE_LEG);
  act(() => {
    result.current?.onChange('13');
    result.current?.onChange('99');
  });
  expect(opened).toEqual([]);
});

test('with no way to open a leg, choosing one does nothing and does not throw', async () => {
  const result: { current: LegPills | null } = { current: null };
  function Probe() {
    result.current = useLegPills(BIKE_LEG.id, BIKE_LEG);
    return null;
  }
  await render(<Probe />);
  expect(() => {
    result.current?.onChange('15');
  }).not.toThrow();
});

test('a duathlon and a plain multisport file use their own names', async () => {
  const duathlon = await probe({ ...BIKE_LEG, multisport: 'duathlon' });
  expect(duathlon.result.current?.kindName).toBe('Duathlon');
  const other = await probe({ ...BIKE_LEG, multisport: 'multisport' });
  expect(other.result.current?.kindName).toBe('Multisport');
});

test('two legs are enough for pills', async () => {
  const { result } = await probe({
    ...BIKE_LEG,
    multisport: 'multisport',
    legs: TRIATHLON_LEGS.slice(2, 4),
  });
  expect(result.current?.tabs).toHaveLength(2);
});

test('two legs with no stored kind read as "Multisport"', async () => {
  const { result } = await probe({ ...BIKE_LEG, multisport: null });
  expect(result.current?.kindName).toBe('Multisport');
});

test('a single-session activity has no pills (spec "Single-session activity")', async () => {
  const { result } = await probe(WALK);
  expect(result.current).toBeNull();
});

test('nothing is shown while the activity loads', async () => {
  const { result } = await probe(undefined);
  expect(result.current).toBeNull();
});

test('keeps the pills while another leg of the same file loads, with that leg selected', async () => {
  const { result, opened, show } = await probe(BIKE_LEG);
  show({ activityId: 15, detail: undefined });
  expect(result.current?.kindName).toBe('Triathlon');
  expect(result.current?.tabs.map((tab) => tab.id)).toEqual(['11', '12', '13', '14', '15']);
  expect(result.current?.value).toBe('15');
  act(() => {
    result.current?.onChange('15');
    result.current?.onChange('11');
  });
  expect(opened).toEqual([11]);

  show({ activityId: 15, detail: RUN_LEG });
  expect(result.current?.value).toBe('15');
});

test('hides the pills while an activity outside the file loads', async () => {
  const { result, show } = await probe(BIKE_LEG);
  show({ activityId: 99, detail: undefined });
  expect(result.current).toBeNull();
});

test('a single-session activity leaves no pills behind while the next one loads', async () => {
  const { result, show } = await probe(WALK);
  show({ activityId: 15, detail: undefined });
  expect(result.current).toBeNull();
});

test('keeps the pills of a leg that loaded after the page opened', async () => {
  // The page's first render has no detail yet; the pills come from the detail once it loads.
  const { result, show } = await probe(undefined, 13);
  show({ activityId: 13, detail: BIKE_LEG });
  show({ activityId: 15, detail: undefined });
  expect(result.current?.value).toBe('15');
  expect(result.current?.tabs).toHaveLength(5);
});
