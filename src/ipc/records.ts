/**
 * Typed wrapper for personal-record queries (ADR-014).
 * Rust: `src-tauri/src/commands/queries.rs`.
 */
import type { PersonalRecordsResponse } from './bindings/PersonalRecordsResponse';
import type { RecordPeriod } from './bindings/RecordPeriod';
import type { RecordSportGroup } from './bindings/RecordSportGroup';
import { invokeTyped } from './invoke';

/** Personal records for `sportGroup` within `period` ending on `referenceDate` (`YYYY-MM-DD`). */
export function getPersonalRecords(
  sportGroup: RecordSportGroup,
  period: RecordPeriod,
  referenceDate: string,
): Promise<PersonalRecordsResponse> {
  return invokeTyped('get_personal_records', { sportGroup, period, referenceDate });
}
