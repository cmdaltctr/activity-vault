import { describe, it } from 'vitest';

import { getHeartRateSummary, getStepsSummary } from './health';
import { expectIpcError, expectSends, type WrapperCase } from './test-helpers';

const cases: WrapperCase[] = [
  [
    'getHeartRateSummary',
    () => getHeartRateSummary('days7', '2026-12-07'),
    'get_heart_rate_summary',
    { range: 'days7', endDate: '2026-12-07' },
  ],
  [
    'getHeartRateSummary (custom range)',
    () => getHeartRateSummary('custom', '2025-12-31', '2025-01-01'),
    'get_heart_rate_summary',
    { range: 'custom', startDate: '2025-01-01', endDate: '2025-12-31' },
  ],
  [
    'getStepsSummary',
    () => getStepsSummary('year1', '2026-12-07', 'monthly'),
    'get_steps_summary',
    { range: 'year1', endDate: '2026-12-07', grouping: 'monthly' },
  ],
  [
    'getStepsSummary (custom range)',
    () => getStepsSummary('custom', '2026-06-30', 'weekly', '2026-01-01'),
    'get_steps_summary',
    { range: 'custom', startDate: '2026-01-01', endDate: '2026-06-30', grouping: 'weekly' },
  ],
];

describe('health IPC wrappers', () => {
  it.each(cases)('%s sends the right command and arguments', async (_name, call, command, args) => {
    await expectSends(call, command, args);
  });

  it('passes "no open profile" on as an IpcError', async () => {
    await expectIpcError(() => getHeartRateSummary('day1', '2026-12-07'), {
      kind: 'invalid_input',
      message: 'Open a profile first.',
    });
  });
});
