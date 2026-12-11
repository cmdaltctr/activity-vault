// Small view rules for the Training & Fitness page: the ranges it offers and its tabs.
import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import { sportLabel } from './summary';

/** Selector value for "All sports". */
export const ALL_SPORTS = '__all__';

/** The ranges on this page: training values change by the week, so there is no 1 Day. */
type TrainingRange = Extract<HealthRange, 'days7' | 'weeks4' | 'year1' | 'all'>;

export function isTrainingRange(value: string): value is TrainingRange {
  return value === 'days7' || value === 'weeks4' || value === 'year1' || value === 'all';
}

export type TrainingTab = 'overview' | 'gear' | 'weekly';

export function isTrainingTab(value: string): value is TrainingTab {
  return value === 'overview' || value === 'gear' || value === 'weekly';
}

/** Sport filter options: "All sports", then each sport; the `all` key is folded into it. */
export function sportOptions(sports: readonly string[]): { value: string; label: string }[] {
  return [
    { value: ALL_SPORTS, label: 'All sports' },
    ...sports.filter((s) => s !== 'all').map((s) => ({ value: s, label: sportLabel(s) })),
  ];
}

/** The sport for a selected option; "All sports" is `null`. */
export function sportFromOption(value: string): string | null {
  return value === ALL_SPORTS ? null : value;
}
