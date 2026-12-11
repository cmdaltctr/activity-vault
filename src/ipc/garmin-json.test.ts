import { describe, it } from 'vitest';

import {
  listGear,
  listImportedTrainingPlans,
  listImportedWorkouts,
  listWeeklyTrainingReports,
} from './fitness-library';
import { getHydrationSummary } from './hydration';
import { getSleepSummary, listAbnormalHrEvents } from './sleep';
import { expectIpcError, expectSends, type WrapperCase } from './test-helpers';
import { getTrainingFitnessSummary } from './training-fitness';

const cases: WrapperCase[] = [
  [
    'getSleepSummary',
    () => getSleepSummary('days7', '2024-03-03'),
    'get_sleep_summary',
    { range: 'days7', endDate: '2024-03-03' },
  ],
  [
    'getSleepSummary (custom range)',
    () => getSleepSummary('custom', '2024-03-31', '2024-03-01'),
    'get_sleep_summary',
    { range: 'custom', startDate: '2024-03-01', endDate: '2024-03-31' },
  ],
  [
    'listAbnormalHrEvents',
    () => listAbnormalHrEvents('2024-03-01', '2024-03-31'),
    'list_abnormal_hr_events',
    { startDate: '2024-03-01', endDate: '2024-03-31' },
  ],
  [
    'getTrainingFitnessSummary (overall)',
    () => getTrainingFitnessSummary(null, 'all', '2024-04-01'),
    'get_training_fitness_summary',
    { range: 'all', endDate: '2024-04-01' },
  ],
  [
    'getTrainingFitnessSummary (sport, custom range)',
    () => getTrainingFitnessSummary('running', 'custom', '2024-04-01', '2024-01-01'),
    'get_training_fitness_summary',
    { range: 'custom', endDate: '2024-04-01', sport: 'running', startDate: '2024-01-01' },
  ],
  [
    'getHydrationSummary',
    () => getHydrationSummary('weeks4', '2024-03-07'),
    'get_hydration_summary',
    { range: 'weeks4', endDate: '2024-03-07' },
  ],
  [
    'getHydrationSummary (custom range)',
    () => getHydrationSummary('custom', '2024-03-07', '2024-03-01'),
    'get_hydration_summary',
    { range: 'custom', startDate: '2024-03-01', endDate: '2024-03-07' },
  ],
  ['listGear', () => listGear(), 'list_gear', {}],
  ['listImportedWorkouts', () => listImportedWorkouts(), 'list_imported_workouts', {}],
  [
    'listImportedTrainingPlans',
    () => listImportedTrainingPlans(),
    'list_imported_training_plans',
    {},
  ],
  [
    'listWeeklyTrainingReports',
    () => listWeeklyTrainingReports(),
    'list_weekly_training_reports',
    {},
  ],
];

describe('Garmin Connect JSON IPC wrappers', () => {
  it.each(cases)('%s sends the right command and arguments', async (_name, call, command, args) => {
    await expectSends(call, command, args);
  });

  it('passes "no open profile" on as an IpcError', async () => {
    await expectIpcError(() => getSleepSummary('day1', '2024-03-03'), {
      kind: 'invalid_input',
      message: 'Open a profile first.',
    });
  });
});
