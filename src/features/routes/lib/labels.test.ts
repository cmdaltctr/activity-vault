import { expect, test } from 'vitest';

import type { RouteSource } from '../../../ipc/bindings/RouteSource';
import { HILL_OPTIONS, ROUTE_SPORT_OPTIONS, sourceLabel } from './labels';

test('offers the five route sports with their app-wide names', () => {
  expect(ROUTE_SPORT_OPTIONS).toEqual([
    { value: 'walking', label: 'Walking' },
    { value: 'running', label: 'Running' },
    { value: 'hiking', label: 'Hiking' },
    { value: 'cycling', label: 'Cycling' },
    { value: 'generic', label: 'Other' },
  ]);
});

test('offers the three router hill preferences', () => {
  expect(HILL_OPTIONS).toEqual([
    { value: 'flat', label: 'Avoid hills' },
    { value: 'balanced', label: 'Balanced' },
    { value: 'hilly', label: 'Seek hills' },
  ]);
});

test('names each route source', () => {
  const sources: RouteSource[] = ['gpx', 'activity', 'manual', 'routed'];
  expect(sources.map(sourceLabel)).toEqual(['GPX', 'Activity', 'Drawn', 'Snapped']);
});
