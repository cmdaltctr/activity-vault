import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { render } from '../../test/render';
import { type ActivityLayout, useActivityLayout, useSidebarCollapsed } from './use-layout-prefs';

function SidebarProbe() {
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  return (
    <>
      <output data-testid="sidebar">{String(collapsed)}</output>
      <button
        type="button"
        onClick={() => {
          setCollapsed(!collapsed);
        }}
      >
        Toggle sidebar
      </button>
    </>
  );
}

function LayoutProbe() {
  const [layout, setLayout] = useActivityLayout();
  const next: ActivityLayout = layout === 'stacked' ? 'side-by-side' : 'stacked';
  return (
    <>
      <output data-testid="layout">{layout}</output>
      <button
        type="button"
        onClick={() => {
          setLayout(next);
        }}
      >
        Toggle layout
      </button>
    </>
  );
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('useSidebarCollapsed', () => {
  test('defaults to false and persists changes to av.sidebarCollapsed', async () => {
    const { container, unmount } = await render(<SidebarProbe />);
    expect(container.querySelector('[data-testid="sidebar"]')?.textContent).toBe('false');

    const btn = container.querySelector('button');
    act(() => {
      btn?.click();
    });
    expect(container.querySelector('[data-testid="sidebar"]')?.textContent).toBe('true');
    expect(window.localStorage.getItem('av.sidebarCollapsed')).toBe('true');

    act(() => {
      btn?.click();
    });
    expect(container.querySelector('[data-testid="sidebar"]')?.textContent).toBe('false');
    expect(window.localStorage.getItem('av.sidebarCollapsed')).toBe('false');
    unmount();
  });

  test('reads an existing persisted value from localStorage', async () => {
    window.localStorage.setItem('av.sidebarCollapsed', 'true');
    const { container, unmount } = await render(<SidebarProbe />);
    expect(container.querySelector('[data-testid="sidebar"]')?.textContent).toBe('true');
    unmount();
  });

  test('falls back safely in memory when localStorage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });

    const { container, unmount } = await render(<SidebarProbe />);
    expect(container.querySelector('[data-testid="sidebar"]')?.textContent).toBe('false');

    act(() => {
      container.querySelector('button')?.click();
    });
    expect(container.querySelector('[data-testid="sidebar"]')?.textContent).toBe('true');

    // Reset back to false before restoring storage.
    act(() => {
      container.querySelector('button')?.click();
    });
    expect(container.querySelector('[data-testid="sidebar"]')?.textContent).toBe('false');
    unmount();
  });
});

describe('useActivityLayout', () => {
  test('defaults to stacked and persists changes to av.activityLayout', async () => {
    const { container, unmount } = await render(<LayoutProbe />);
    expect(container.querySelector('[data-testid="layout"]')?.textContent).toBe('stacked');

    const btn = container.querySelector('button');
    act(() => {
      btn?.click();
    });
    expect(container.querySelector('[data-testid="layout"]')?.textContent).toBe('side-by-side');
    expect(window.localStorage.getItem('av.activityLayout')).toBe('side-by-side');

    act(() => {
      btn?.click();
    });
    expect(container.querySelector('[data-testid="layout"]')?.textContent).toBe('stacked');
    expect(window.localStorage.getItem('av.activityLayout')).toBe('stacked');
    unmount();
  });

  test('ignores unknown persisted values and defaults to stacked', async () => {
    window.localStorage.setItem('av.activityLayout', 'invalid');
    const { container, unmount } = await render(<LayoutProbe />);
    expect(container.querySelector('[data-testid="layout"]')?.textContent).toBe('stacked');
    unmount();
  });

  test('falls back safely in memory when localStorage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });

    const { container, unmount } = await render(<LayoutProbe />);
    expect(container.querySelector('[data-testid="layout"]')?.textContent).toBe('stacked');

    act(() => {
      container.querySelector('button')?.click();
    });
    expect(container.querySelector('[data-testid="layout"]')?.textContent).toBe('side-by-side');

    act(() => {
      container.querySelector('button')?.click();
    });
    expect(container.querySelector('[data-testid="layout"]')?.textContent).toBe('stacked');
    unmount();
  });
});
