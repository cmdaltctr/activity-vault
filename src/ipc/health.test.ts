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
    'getStepsSummary',
    () => getStepsSummary('year1', '2026-12-07', 'monthly'),
    'get_steps_summary',
    { range: 'year1', endDate: '2026-12-07', grouping: 'monthly' },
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
