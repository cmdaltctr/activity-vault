// An unsaved workout carried to the Routes builder and back, so drawing a new route for it loses
// no edit (ADR-025). Plain data: it rides in the app's view state.
import type { WorkoutInput } from './workout';

export interface WorkoutHandoff {
  /** The saved template the workout builder was editing, if any. */
  templateId?: string;
  /** The builder's fields as they were, valid or not. */
  draft: WorkoutInput;
}

/** What the Workouts page restores on return from the Routes builder. */
export interface WorkoutResume {
  draft: WorkoutInput;
  /** The route just saved for this workout; absent when the owner went back without one. */
  routeId?: string;
}
