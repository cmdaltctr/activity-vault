// Show-more and selection rules for the "Imported from Garmin Connect" list.

/** How many imported workouts show at first. */
export const IMPORTED_PREVIEW_COUNT = 5;

/** The "Show" choices: a row count, or `all`. */
export const SHOW_OPTIONS = [
  { value: '5', label: '5 rows' },
  { value: '10', label: '10 rows' },
  { value: '20', label: '20 rows' },
  { value: '50', label: '50 rows' },
  { value: 'all', label: 'All' },
];

/** The workouts to show for a "Show" choice: the first N, or every one for `all`. */
export function visibleWorkouts<T>(workouts: readonly T[], show: string): readonly T[] {
  const count = Number(show);
  return Number.isInteger(count) && count > 0 ? workouts.slice(0, count) : workouts;
}

/** The keys in `selected` that are still in the list (a deleted workout drops out). */
export function selectedKeys(selected: ReadonlySet<string>, keys: readonly string[]): string[] {
  return keys.filter((key) => selected.has(key));
}

/** The "Select all" box: ticked when every workout is chosen, a dash when some are. */
export function selectAllState(chosen: number, total: number): boolean | 'indeterminate' {
  if (chosen === 0 || total === 0) return false;
  return chosen === total ? true : 'indeterminate';
}
