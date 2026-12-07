import { describe, it } from 'vitest';

import { clearAppLogs, getAppLogs } from './logs';
import { expectIpcError, expectSends, type WrapperCase } from './test-helpers';

const cases: WrapperCase[] = [
  [
    'getAppLogs defaults',
    () => getAppLogs(),
    'get_app_logs',
    { level: null, target: null, limit: null },
  ],
  [
    'getAppLogs filtered',
    () => getAppLogs('error', 'watch', 100),
    'get_app_logs',
    { level: 'error', target: 'watch', limit: 100 },
  ],
  ['clearAppLogs', () => clearAppLogs(), 'clear_app_logs', {}],
];

describe('logs IPC wrappers', () => {
  it.each(cases)('%s sends the right command and arguments', async (_name, call, command, args) => {
    await expectSends(call, command, args);
  });

  it('surfaces typed IPC errors from getAppLogs', async () => {
    await expectIpcError(() => getAppLogs(), {
      kind: 'io',
      message: 'Could not read log file.',
    });
  });
});
