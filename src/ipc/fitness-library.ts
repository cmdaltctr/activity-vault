/**
 * Typed wrappers for gear, workouts, training plans and weekly reports from Garmin Connect
 * JSON (ADR-017). Rust: `src-tauri/src/commands/garmin_json.rs`.
 */
import type { GearRow } from './bindings/GearRow';
import type { ImportedTrainingPlanRow } from './bindings/ImportedTrainingPlanRow';
import type { ImportedWorkoutRow } from './bindings/ImportedWorkoutRow';
import type { WeeklyTrainingReportRow } from './bindings/WeeklyTrainingReportRow';
import { invokeTyped } from './invoke';

/** All gear: active first, then newest first. */
export function listGear(): Promise<GearRow[]> {
  return invokeTyped('list_gear');
}

/** Workouts imported from Garmin Connect, by name, with their steps. */
export function listImportedWorkouts(): Promise<ImportedWorkoutRow[]> {
  return invokeTyped('list_imported_workouts');
}

/** Training plans imported from Garmin Connect, with their sessions. */
export function listImportedTrainingPlans(): Promise<ImportedTrainingPlanRow[]> {
  return invokeTyped('list_imported_training_plans');
}

/** Weekly training reports, oldest week first. */
export function listWeeklyTrainingReports(): Promise<WeeklyTrainingReportRow[]> {
  return invokeTyped('list_weekly_training_reports');
}
