import { describe, it } from 'vitest';

import {
  getActivity,
  getActivitySeries,
  getMonthlyDistance,
  getTotals,
  listActivities,
  listSports,
  listYears,
} from './queries';
import { expectIpcError, expectSends, type WrapperCase } from './test-helpers';

const cases: WrapperCase[] = [
  [
    'listActivities',
    () => listActivities({ sport: 'running', year: 2019 }),
    'list_activities',
    { filter: { sport: 'running', year: 2019 } },
  ],
  ['listSports', () => listSports(), 'list_sports', {}],
  ['listYears', () => listYears(), 'list_years', {}],
  ['getActivity', () => getActivity(7), 'get_activity', { id: 7 }],
  [
    'getActivitySeries',
    () => getActivitySeries(7, { maxPoints: 1000, includePositions: true }),
    'get_activity_series',
    { id: 7, options: { maxPoints: 1000, includePositions: true } },
  ],
  [
    'getTotals',
    () => getTotals({ kind: 'month', year: 2019, month: 3 }),
    'get_totals',
    { period: { kind: 'month', year: 2019, month: 3 } },
  ],
  ['getMonthlyDistance', () => getMonthlyDistance(2019), 'get_monthly_distance', { year: 2019 }],
];

describe('query wrappers', () => {
  it.each(cases)('%s sends the right command and arguments', async (_name, call, command, args) => {
    await expectSends(call, command, args);
  });

  it('passes "no open profile" on as an IpcError', async () => {
    await expectIpcError(() => listSports(), {
      kind: 'invalid_input',
      message: 'Open a profile first.',
    });
  });
});
