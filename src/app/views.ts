// The views the app can show (design D7: no router, one piece of state drives the view).
// The picker shows when no profile is open; every other view belongs to the open profile.
import type { WorkoutHandoff, WorkoutResume } from '../features/transfer/lib/handoff';

export type View =
  | { name: 'picker' }
  | { name: 'list' }
  | { name: 'activity'; id: number; backTo?: 'list' | 'records' | 'calendar' }
  | { name: 'calendar' }
  | { name: 'totals' }
  | { name: 'records' }
  | { name: 'heart-rate' }
  | { name: 'steps' }
  | { name: 'sleep' }
  | { name: 'training-fitness' }
  | { name: 'workouts'; templateId?: string; resume?: WorkoutResume }
  | { name: 'routes'; routeId?: string; forWorkout?: WorkoutHandoff }
  | { name: 'settings' };
