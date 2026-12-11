import { describe, expect, it } from 'vitest';

import { ALL_SPORTS, isTrainingRange, isTrainingTab, sportFromOption, sportOptions } from './view';

describe('view rules', () => {
  it('offers 7 Days, 4 Weeks, 1 Year and All, never 1 Day or custom', () => {
    expect(['days7', 'weeks4', 'year1', 'all'].every(isTrainingRange)).toBe(true);
    expect(isTrainingRange('day1')).toBe(false);
    expect(isTrainingRange('custom')).toBe(false);
  });

  it('knows its three tabs', () => {
    expect(['overview', 'gear', 'weekly'].every(isTrainingTab)).toBe(true);
    expect(isTrainingTab('settings')).toBe(false);
  });
});

describe('sport filter', () => {
  it('lists All sports first and folds the all key into it', () => {
    expect(sportOptions(['all', 'cycling', 'running'])).toEqual([
      { value: ALL_SPORTS, label: 'All sports' },
      { value: 'cycling', label: 'Cycling' },
      { value: 'running', label: 'Running' },
    ]);
  });

  it('maps All sports to null and a sport to its key', () => {
    expect(sportFromOption(ALL_SPORTS)).toBeNull();
    expect(sportFromOption('running')).toBe('running');
    expect(ALL_SPORTS).not.toBe('');
  });
});
