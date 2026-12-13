import { act } from 'react';
import { describe, expect, test, vi } from 'vitest';

import type { ImportPhase, ImportRunner } from '../../import/hooks/use-import-runner';
import { render } from '../../../test/render';
import { GarminConnectImportSection } from './GarminConnectImportSection';

function makeRunner(phase: ImportPhase): ImportRunner {
  return {
    phase,
    isBusy: phase.name === 'scanning' || phase.name === 'importing',
    start: vi.fn(() => Promise.resolve()),
    cancel: vi.fn(),
    dismiss: vi.fn(),
    isChooserOpen: false,
    openChooser: vi.fn(),
    closeChooser: vi.fn(),
  };
}

describe('GarminConnectImportSection', () => {
  test('starts folder or zip import and says every supported family imports automatically', async () => {
    const runner = makeRunner({ name: 'idle' });
    const { container } = await render(<GarminConnectImportSection runner={runner} />);

    const text = container.textContent;
    expect(text).toContain('What Activity Vault imports');
    expect(text).not.toContain('Not used yet');
    for (const family of [
      'DI-Connect-Wellness/',
      'DI-Connect-Metrics/',
      'DI-Connect-Aggregator/',
      'DI-Connect-Fitness/',
    ]) {
      expect(text).toContain(family);
    }
    expect(text).toContain('Account and profile files are skipped');

    const buttons = [...container.querySelectorAll('button')];
    const folderBtn = buttons.find((b) => b.textContent.includes('Import folder'));
    const zipBtn = buttons.find((b) => b.textContent.includes('Import .zip'));
    if (!folderBtn || !zipBtn) throw new Error('import buttons missing');

    act(() => {
      folderBtn.click();
      zipBtn.click();
    });
    expect(runner.start).toHaveBeenNthCalledWith(1, { kind: 'folder' });
    expect(runner.start).toHaveBeenNthCalledWith(2, { kind: 'zip' });
  });

  test('shows a progress bar and cancel button while importing', async () => {
    const runner = makeRunner({ name: 'importing', done: 42, total: 100 });
    const { container } = await render(<GarminConnectImportSection runner={runner} />);

    expect(container.textContent).toContain('Importing 42 of 100 files');
    expect(container.querySelector('[role="progressbar"]')).not.toBeNull();
    const cancelBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Cancel'),
    );
    if (!cancelBtn) throw new Error('Cancel button missing');
    act(() => {
      cancelBtn.click();
    });
    expect(runner.cancel).toHaveBeenCalledTimes(1);
  });

  test('shows the completion summary banner when finished', async () => {
    const runner = makeRunner({
      name: 'finished',
      total: 10,
      cancelled: false,
      counts: {
        imported: 6,
        activityFiles: 6,
        activities: 6,
        duplicates: 3,
        notActivity: 1,
        failed: [],
        skippedEntries: 0,
      },
    });
    const { container } = await render(<GarminConnectImportSection runner={runner} />);

    expect(container.textContent).toContain('Garmin Connect import complete');
    expect(container.textContent).toContain('6 imported, 3 already saved, 1 not an activity');
  });
});
