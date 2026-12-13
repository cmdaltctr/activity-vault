import { act } from 'react';
import { describe, expect, test } from 'vitest';

import type { SavedRouteSummary } from '../../../ipc/bindings/SavedRouteSummary';
import { render } from '../../../test/render';
import { visibleRouteCount } from '../lib/paging';
import { RouteList } from './RouteList';

function summary(n: number): SavedRouteSummary {
  return {
    id: `r-${String(n)}`,
    name: `Route ${String(n)}`,
    sport: 'walking',
    notes: '',
    source: 'manual',
    distanceM: 1000 * n,
    ascentM: null,
    descentM: null,
    pointCount: 2,
    updatedAt: 1_765_000_000,
  };
}

const routes = (count: number) => Array.from({ length: count }, (_, i) => summary(i + 1));

async function renderList(list: SavedRouteSummary[], selectedId: string | null = null) {
  return render(
    <RouteList
      routes={list}
      loadError={null}
      selectedId={selectedId}
      isImporting={false}
      onSelect={() => undefined}
      onNew={() => undefined}
      onImport={() => undefined}
    />,
  );
}

const shownNames = (container: HTMLElement) =>
  Array.from({ length: 20 }, (_, i) => `Route ${String(i + 1)}`).filter((name) =>
    Array.from(container.querySelectorAll('*')).some(
      (el) => el.children.length === 0 && el.textContent === name,
    ),
  );

function button(container: HTMLElement, label: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find((b) => b.textContent === label);
}

describe('visibleRouteCount', () => {
  test('keeps the limit when nothing is selected or the selection is visible', () => {
    expect(visibleRouteCount(3, -1, 10)).toBe(3);
    expect(visibleRouteCount(3, 2, 10)).toBe(3);
  });

  test('grows in whole pages so a selected route further down stays visible', () => {
    expect(visibleRouteCount(3, 3, 10)).toBe(6);
    expect(visibleRouteCount(3, 7, 10)).toBe(9);
  });

  test('never goes past the number of routes', () => {
    expect(visibleRouteCount(9, 9, 10)).toBe(10);
    expect(visibleRouteCount(3, -1, 2)).toBe(2);
  });
});

describe('RouteList paging', () => {
  test('shows three routes, then three more per "Show more", then folds back', async () => {
    const { container } = await renderList(routes(7));
    expect(shownNames(container)).toEqual(['Route 1', 'Route 2', 'Route 3']);
    expect(container.textContent).toContain('Showing 3 of 7');

    act(() => button(container, 'Show more')?.click());
    expect(shownNames(container)).toHaveLength(6);

    act(() => button(container, 'Show more')?.click());
    expect(shownNames(container)).toHaveLength(7);
    expect(button(container, 'Show more')).toBeUndefined();

    act(() => button(container, 'Show fewer')?.click());
    expect(shownNames(container)).toHaveLength(3);
  });

  test('has no paging button with three routes or fewer', async () => {
    const { container } = await renderList(routes(3));
    expect(shownNames(container)).toHaveLength(3);
    expect(button(container, 'Show more')).toBeUndefined();
    expect(container.textContent).not.toContain('Showing');
  });

  test('a selected route past the first three is still shown', async () => {
    const { container } = await renderList(routes(8), 'r-5');
    expect(shownNames(container)).toHaveLength(6);
    expect(shownNames(container)).toContain('Route 5');
  });
});
