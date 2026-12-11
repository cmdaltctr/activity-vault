/**
 * Typed wrapper for daily hydration from Garmin Connect JSON (ADR-017).
 * Rust: `src-tauri/src/commands/garmin_json.rs`.
 */
import type { HealthRange } from './bindings/HealthRange';
import type { HydrationSummary } from './bindings/HydrationSummary';
import { invokeTyped } from './invoke';

/** Hydration summary for `range` ending on `endDate` (`YYYY-MM-DD`). */
export function getHydrationSummary(
  range: HealthRange,
  endDate: string,
  startDate?: string | null,
): Promise<HydrationSummary> {
  return invokeTyped('get_hydration_summary', {
    range,
    endDate,
    ...(startDate != null ? { startDate } : {}),
  });
}
