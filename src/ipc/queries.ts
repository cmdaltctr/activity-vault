/**
 * Typed wrappers for the query commands on the open profile (task 6.5).
 * Rust: `src-tauri/src/commands/queries.rs`. Each call rejects with an `IpcError` of kind
 * `invalid_input` ("Open a profile first.") when no profile is open.
 */
import type { ActivityDetail } from './bindings/ActivityDetail';
import type { ActivityFilter } from './bindings/ActivityFilter';
import type { ActivityRow } from './bindings/ActivityRow';
import type { Series } from './bindings/Series';
import type { SeriesOptions } from './bindings/SeriesOptions';
import type { SportMonthlyDistance } from './bindings/SportMonthlyDistance';
import type { SportTotals } from './bindings/SportTotals';
import type { TotalsPeriod } from './bindings/TotalsPeriod';
import { invokeTyped } from './invoke';

/** Activities that match the filter, newest first. */
export function listActivities(filter: ActivityFilter): Promise<ActivityRow[]> {
  return invokeTyped('list_activities', { filter });
}

/** The sport keys in the open profile. */
export function listSports(): Promise<string[]> {
  return invokeTyped('list_sports');
}

/** The local years that have activities. */
export function listYears(): Promise<number[]> {
  return invokeTyped('list_years');
}

/** One activity's summary and laps. */
export function getActivity(id: number): Promise<ActivityDetail> {
  return invokeTyped('get_activity', { id });
}

/** One activity's samples, thinned to `maxPoints` and with positions only on request. */
export function getActivitySeries(id: number, options: SeriesOptions): Promise<Series> {
  return invokeTyped('get_activity_series', { id, options });
}

/** Totals per sport for a month, a year or a range of local days. */
export function getTotals(period: TotalsPeriod): Promise<SportTotals[]> {
  return invokeTyped('get_totals', { period });
}

/** Distance per sport for each local month of `year` (12 values per sport). */
export function getMonthlyDistance(year: number): Promise<SportMonthlyDistance[]> {
  return invokeTyped('get_monthly_distance', { year });
}
