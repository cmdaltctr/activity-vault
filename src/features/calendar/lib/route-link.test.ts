import { expect, test } from 'vitest';

import { linkedRouteName, routeLinkFields } from './route-link';

const KEEP = { routeId: null, clearRoute: false };

test('an untouched picker never changes the link, so a date move keeps it', () => {
  expect(routeLinkFields('route-a', undefined)).toEqual(KEEP);
  expect(routeLinkFields(null, undefined)).toEqual(KEEP);
  expect(routeLinkFields(undefined, undefined)).toEqual(KEEP);
});

test('picking the route it already has changes nothing', () => {
  expect(routeLinkFields('route-a', 'route-a')).toEqual(KEEP);
});

test('picking another route links it, without a clear', () => {
  expect(routeLinkFields('route-a', 'route-b')).toEqual({ routeId: 'route-b', clearRoute: false });
  expect(routeLinkFields(null, 'route-b')).toEqual({ routeId: 'route-b', clearRoute: false });
});

test('"No route" clears a link, and does nothing when there is none', () => {
  expect(routeLinkFields('route-a', null)).toEqual({ routeId: null, clearRoute: true });
  expect(routeLinkFields(null, null)).toEqual(KEEP);
  expect(routeLinkFields(undefined, null)).toEqual(KEEP);
});

test('never sends a route and a clear together', () => {
  for (const current of ['route-a', null, undefined]) {
    for (const choice of ['route-a', 'route-b', null, undefined]) {
      const fields = routeLinkFields(current, choice);
      expect(fields.routeId !== null && fields.clearRoute).toBe(false);
    }
  }
});

test('linkedRouteName finds a known route and tolerates unknown or missing IDs', () => {
  const routes = [{ id: 'route-a', name: 'Park Loop 4k' }];
  expect(linkedRouteName(routes, 'route-a')).toBe('Park Loop 4k');
  expect(linkedRouteName(routes, 'route-gone')).toBeNull();
  expect(linkedRouteName(routes, null)).toBeNull();
  expect(linkedRouteName(routes, undefined)).toBeNull();
  expect(linkedRouteName([], 'route-a')).toBeNull();
});
