import { act } from 'react';
import { describe, expect, test } from 'vitest';

import { render } from '../../../test/render';
import { SettingsPage } from './SettingsPage';

describe('SettingsPage', () => {
  test('organises all ten sections into wrapping tabs and switches active panel', async () => {
    const { container } = await render(
      <SettingsPage
        fitnessDetails="User profile content"
        appearance="Appearance content"
        offlineMaps="Offline maps content"
        watchBackups="Watch backups content"
        icloudSync="iCloud sync content"
        garminConnect="Garmin Connect content"
        rebuild="Rebuild content"
        agentAccess="Agent access content"
        updates="Updates content"
        logs="Logs content"
      />,
    );

    const tabs = [...container.querySelectorAll<HTMLElement>('[role="tab"]')];
    expect(tabs.map((tab) => tab.textContent.trim())).toEqual([
      'User profile',
      'Appearance',
      'Offline maps',
      'Watch backups',
      'iCloud Drive',
      'Garmin Connect',
      'Database rebuild',
      'AI integration',
      'Updates',
      'Logs',
    ]);

    expect(container.textContent).toContain('User profile content');
    expect(container.textContent).not.toContain('Watch backups content');

    const watchTab = tabs.find((tab) => tab.textContent.trim() === 'Watch backups');
    if (watchTab === undefined) throw new Error('Watch backups tab missing');
    act(() => {
      watchTab.click();
    });

    expect(watchTab.getAttribute('aria-selected')).toBe('true');
    expect(container.textContent).toContain('Watch backups content');
    expect(container.textContent).not.toContain('User profile content');
  });
});
