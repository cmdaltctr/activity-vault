import { describe, it } from 'vitest';

import { getPersonalRecords } from './records';
import { expectIpcError, expectSends } from './test-helpers';

describe('records IPC wrappers', () => {
  it('getPersonalRecords sends the right command and camelCase arguments', async () => {
    await expectSends(
      () => getPersonalRecords('running', 'weeks12', '2026-12-07'),
      'get_personal_records',
      { sportGroup: 'running', period: 'weeks12', referenceDate: '2026-12-07' },
    );
  });

  it('passes an invalid date error on as an IpcError', async () => {
    await expectIpcError(() => getPersonalRecords('steps', 'all_time', 'bad'), {
      kind: 'invalid_input',
      message: '"bad" is not a date. Write dates as YYYY-MM-DD, for example 2026-11-30.',
    });
  });
});
