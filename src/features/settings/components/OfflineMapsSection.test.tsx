import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { MapPack } from '../../../ipc/bindings/MapPack';
import type { PlaceResult } from '../../../ipc/bindings/PlaceResult';
import { throwValue } from '../../../ipc/test-helpers';
import { render } from '../../../test/render';
import { resetMapDownloadStore } from '../lib/map-download-store';
import { OfflineMapsSection } from './OfflineMapsSection';

const EDINBURGH_BBOX = { minLon: -3.3, minLat: 55.89, maxLon: -3.1, maxLat: 55.99 };

const EDINBURGH_PLACE: PlaceResult = {
  name: 'Edinburgh',
  region: 'Scotland',
  country: 'United Kingdom',
  bbox: EDINBURGH_BBOX,
  estimate: {
    tileCount: 180,
    estimatedBytes: 5_600_000,
    exceedsCap: false,
    areaKm2: 138,
  },
};

const HUGE_PLACE: PlaceResult = {
  name: 'United Kingdom',
  region: null,
  country: 'United Kingdom',
  bbox: { minLon: -6, minLat: 50, maxLon: 2, maxLat: 59 },
  estimate: {
    tileCount: 25_000,
    estimatedBytes: 640_000_000,
    exceedsCap: true,
    areaKm2: 243_000,
  },
};

const SAVED_PACK: MapPack = {
  id: '0f8fad5b-d9cb-469f-a165-70867728950e',
  name: 'Edinburgh',
  region: 'Scotland',
  country: 'United Kingdom',
  bbox: EDINBURGH_BBOX,
  minZoom: 0,
  maxZoom: 14,
  tileCount: 180,
  sizeBytes: 4_800_000,
  createdAtUtc: 1_765_000_000,
  planetVersion: '20261122_124456_pt',
};

beforeEach(() => {
  vi.useFakeTimers();
  resetMapDownloadStore();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});

afterEach(() => {
  vi.useRealTimers();
});

async function flush(ms = 10) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function setInputValue(input: HTMLInputElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

test('searches places, disables oversized regions, downloads and deletes a saved pack', async () => {
  const sent: [string, unknown][] = [];
  let packs: MapPack[] = [];

  mockIPC((cmd, payload) => {
    sent.push([cmd, payload]);
    if (cmd === 'list_map_packs') return packs;
    if (cmd === 'map_download_active') return false;
    if (cmd === 'search_map_places') return [EDINBURGH_PLACE, HUGE_PLACE];
    if (cmd === 'download_map_pack') {
      packs = [SAVED_PACK];
      return SAVED_PACK;
    }
    if (cmd === 'delete_map_pack') {
      packs = [];
      return [];
    }
    return throwValue({ kind: 'internal', message: cmd });
  });

  const { container } = await render(<OfflineMapsSection />);
  await flush();

  expect(container.textContent).toContain('No offline maps saved yet');

  const input = container.querySelector('input[type="search"]');
  expect(input).not.toBeNull();
  act(() => {
    setInputValue(input as HTMLInputElement, 'Edinburgh');
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(450);
  });
  await flush();

  expect(sent).toContainEqual(['search_map_places', { query: 'Edinburgh' }]);
  expect(container.textContent).toContain('Edinburgh');
  expect(container.textContent).toContain('180 tiles');
  expect(container.textContent).toContain('Over 250 MB');

  const overCapBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Over 250 MB',
  );
  expect(overCapBtn?.getAttribute('aria-disabled')).toBe('true');

  const downloadBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Download',
  );
  expect(downloadBtn).toBeDefined();
  act(() => {
    downloadBtn?.click();
  });
  await flush();

  expect(sent.some(([cmd]) => cmd === 'download_map_pack')).toBe(true);
  expect(container.textContent).toContain('Saved Edinburgh for offline viewing.');
  expect(container.textContent).toContain('4.6 MB');

  // Click Delete -> opens confirmation dialog -> confirm removes the pack.
  const deleteBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Delete',
  );
  act(() => {
    deleteBtn?.click();
  });
  await flush();
  expect(document.body.textContent).toContain('Delete Edinburgh?');

  const confirmBtn = [...document.body.querySelectorAll('button')].find(
    (b) => b.textContent === 'Delete map',
  );
  act(() => {
    confirmBtn?.click();
  });
  await flush();

  expect(sent).toContainEqual(['delete_map_pack', { id: SAVED_PACK.id }]);
  expect(container.textContent).toContain('No offline maps saved yet');
});

test('shows a plain-English error when place search runs while offline', async () => {
  mockIPC((cmd) => {
    if (cmd === 'list_map_packs') return [];
    if (cmd === 'map_download_active') return false;
    if (cmd === 'search_map_places') {
      throwValue({
        kind: 'network',
        message:
          'Could not reach the place search service. Check your internet connection and try again.',
      });
    }
    return throwValue({ kind: 'internal', message: cmd });
  });

  const { container } = await render(<OfflineMapsSection />);
  await flush();

  const input = container.querySelector('input[type="search"]');
  act(() => {
    setInputValue(input as HTMLInputElement, 'Glasgow');
  });
  await flush(450);

  expect(container.textContent).toContain('Could not reach the place search service');
});

test('keeps download progress and Cancel working after unmounting and remounting Settings', async () => {
  const sent: string[] = [];
  let rejectDownload: ((reason: unknown) => void) | null = null;

  mockIPC((cmd) => {
    sent.push(cmd);
    if (cmd === 'list_map_packs') return [];
    if (cmd === 'map_download_active') return rejectDownload !== null;
    if (cmd === 'search_map_places') return [EDINBURGH_PLACE];
    if (cmd === 'download_map_pack') {
      return new Promise((_resolve, reject) => {
        rejectDownload = reject;
      });
    }
    if (cmd === 'cancel_map_download') {
      rejectDownload?.({ kind: 'cancelled', message: 'The download was cancelled.' });
      rejectDownload = null;
      return true;
    }
    return throwValue({ kind: 'internal', message: cmd });
  });

  const first = await render(<OfflineMapsSection />);
  await flush();

  const input = first.container.querySelector('input[type="search"]');
  act(() => {
    setInputValue(input as HTMLInputElement, 'Edinburgh');
  });
  await flush(450);

  const downloadBtn = [...first.container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Download',
  );
  act(() => {
    downloadBtn?.click();
  });
  await flush();
  expect(first.container.textContent).toContain('Downloading Edinburgh');

  // Navigate away from Settings and return while the download is still running.
  first.unmount();
  const second = await render(<OfflineMapsSection />);
  await flush();

  expect(second.container.textContent).toContain('Downloading Edinburgh');
  const cancelBtn = [...second.container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Cancel',
  );
  expect(cancelBtn).toBeDefined();
  act(() => {
    cancelBtn?.click();
  });
  await flush();

  expect(sent).toContain('cancel_map_download');
  expect(second.container.textContent).toContain('Download cancelled.');
});
