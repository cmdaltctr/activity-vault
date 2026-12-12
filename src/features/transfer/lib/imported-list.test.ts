import { expect, test } from 'vitest';

import {
  IMPORTED_PREVIEW_COUNT,
  selectAllState,
  selectedKeys,
  visibleWorkouts,
} from './imported-list';

const list = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

test('shows the first N workouts, or every one for all', () => {
  expect(IMPORTED_PREVIEW_COUNT).toBe(5);
  expect(visibleWorkouts(list, '5')).toEqual(['a', 'b', 'c', 'd', 'e']);
  expect(visibleWorkouts(list, '6')).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  expect(visibleWorkouts(list, 'all')).toEqual(list);
  expect(visibleWorkouts(['a', 'b'], '5')).toEqual(['a', 'b']);
});

test('keeps only chosen keys that are still listed, in list order', () => {
  expect(selectedKeys(new Set(['c', 'gone', 'a']), list)).toEqual(['a', 'c']);
  expect(selectedKeys(new Set(), list)).toEqual([]);
});

test('select all is ticked for all, a dash for some, empty for none', () => {
  expect(selectAllState(0, 7)).toBe(false);
  expect(selectAllState(3, 7)).toBe('indeterminate');
  expect(selectAllState(7, 7)).toBe(true);
  expect(selectAllState(0, 0)).toBe(false);
});
