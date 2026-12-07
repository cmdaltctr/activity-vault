import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { AppLogsResponse } from '../../../ipc/bindings/AppLogsResponse';
import type { LogLevel } from '../../../ipc/bindings/LogLevel';
import { render, settle } from '../../../test/render';
import { LogsSection } from './LogsSection';

const SAMPLE_LOGS: AppLogsResponse = {
  logPath: '/tmp/activity-vault.log',
  entries: [
    {
      timestampUtc: 1_796_657_000,
      level: 'info',
      target: 'app',
      message: 'Application started',
      fields: '{"version":"0.1.0"}',
    },
    {
      timestampUtc: 1_796_657_010,
      level: 'warn',
      target: 'watch',
      message: 'Snapshot retry needed',
      fields: null,
    },
    {
      timestampUtc: 1_796_657_020,
      level: 'error',
      target: 'import',
      message: 'Import failed',
      fields: '{"kind":"io"}',
    },
  ],
};

function findButton(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find(
    (btn) => btn.textContent.trim() === label,
  );
  if (found === undefined) throw new Error(`button not found: ${label}`);
  return found;
}

describe('LogsSection', () => {
  const sent: { level: LogLevel | null }[] = [];
  let cleared = false;

  beforeEach(() => {
    sent.length = 0;
    cleared = false;
    mockIPC((cmd, args) => {
      if (cmd === 'get_app_logs') {
        const { level } = args as { level: LogLevel | null };
        sent.push({ level });
        if (cleared) return { logPath: SAMPLE_LOGS.logPath, entries: [] };
        const entries =
          level === null
            ? SAMPLE_LOGS.entries
            : SAMPLE_LOGS.entries.filter((entry) => entry.level === level);
        return { logPath: SAMPLE_LOGS.logPath, entries };
      }
      if (cmd === 'clear_app_logs') {
        cleared = true;
        return null;
      }
      throw new Error(`unexpected command: ${cmd}`);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('displays log path, entries, level filters, pause toggle and clear action', async () => {
    const { container } = await render(<LogsSection />);
    await settle();

    expect(container.textContent).toContain('/tmp/activity-vault.log');
    expect(container.textContent).toContain('Application started');
    expect(container.textContent).toContain('Snapshot retry needed');
    expect(container.textContent).toContain('Import failed');

    act(() => {
      findButton(container, 'Error').click();
    });
    await settle();
    expect(sent.at(-1)).toEqual({ level: 'error' });
    expect(container.textContent).toContain('Import failed');
    expect(container.textContent).not.toContain('Application started');

    act(() => {
      findButton(container, 'Pause').click();
    });
    expect(findButton(container, 'Resume')).toBeDefined();

    act(() => {
      findButton(container, 'Clear').click();
    });
    await settle();
    expect(cleared).toBe(true);
    expect(container.textContent).toContain('No log entries match the current filter.');
  });
});
