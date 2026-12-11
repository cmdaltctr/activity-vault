/**
 * Typed wrapper for VO2 Max, fitness age, training status and load (ADR-017).
 * Rust: `src-tauri/src/commands/garmin_json.rs`.
 */
import type { HealthRange } from './bindings/HealthRange';
import type { TrainingFitnessSummary } from './bindings/TrainingFitnessSummary';
import { invokeTyped } from './invoke';

/** Training and fitness for `range` ending on `endDate`; `sport` null means overall. */
export function getTrainingFitnessSummary(
  sport: string | null,
  range: HealthRange,
  endDate: string,
  startDate?: string | null,
): Promise<TrainingFitnessSummary> {
  return invokeTyped('get_training_fitness_summary', {
    range,
    endDate,
    ...(sport != null ? { sport } : {}),
    ...(startDate != null ? { startDate } : {}),
  });
}
