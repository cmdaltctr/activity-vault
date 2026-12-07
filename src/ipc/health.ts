/**
 * Typed wrappers for all-day and activity-fallback heart-rate and steps queries (ADR-014).
 * Rust: `src-tauri/src/commands/queries.rs`.
 */
import type { HealthRange } from './bindings/HealthRange';
import type { HeartRateSummary } from './bindings/HeartRateSummary';
import type { StepsGrouping } from './bindings/StepsGrouping';
import type { StepsSummary } from './bindings/StepsSummary';
import { invokeTyped } from './invoke';

/** Heart-rate summary for `range` ending on `endDate` (`YYYY-MM-DD`). */
export function getHeartRateSummary(
  range: HealthRange,
  endDate: string,
): Promise<HeartRateSummary> {
  return invokeTyped('get_heart_rate_summary', { range, endDate });
}

/** Steps summary for `range` and `grouping` ending on `endDate` (`YYYY-MM-DD`). */
export function getStepsSummary(
  range: HealthRange,
  endDate: string,
  grouping: StepsGrouping,
): Promise<StepsSummary> {
  return invokeTyped('get_steps_summary', { range, endDate, grouping });
}
