/**
 * Typed wrappers for sleep and abnormal heart-rate reads from Garmin Connect JSON (ADR-017).
 * Rust: `src-tauri/src/commands/garmin_json.rs`.
 */
import type { AbnormalHrEventRow } from './bindings/AbnormalHrEventRow';
import type { HealthRange } from './bindings/HealthRange';
import type { SleepSummary } from './bindings/SleepSummary';
import { invokeTyped } from './invoke';

/** Sleep summary for `range` ending on `endDate` (`YYYY-MM-DD`). */
export function getSleepSummary(
  range: HealthRange,
  endDate: string,
  startDate?: string | null,
): Promise<SleepSummary> {
  return invokeTyped('get_sleep_summary', {
    range,
    endDate,
    ...(startDate != null ? { startDate } : {}),
  });
}

/** Abnormal heart-rate alerts from `startDate` to `endDate` (`YYYY-MM-DD`, both included). */
export function listAbnormalHrEvents(
  startDate: string,
  endDate: string,
): Promise<AbnormalHrEventRow[]> {
  return invokeTyped('list_abnormal_hr_events', { startDate, endDate });
}
