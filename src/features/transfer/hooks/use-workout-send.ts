// Sends a workout to the watch, or a workout and its route's course in one NEWFILES batch
// (ADR-025). Shared by the Workouts page and the Calendar's workout drawer.
import type { Profile } from '../../../ipc/bindings/Profile';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import type { WriteOutcome } from '../../../ipc/bindings/WriteOutcome';
import { getSavedRoute } from '../../../ipc/routes';
import { sendWorkoutToWatch, sendWorkoutWithCourseToWatch } from '../../../ipc/watch-ops';
import { courseInputFromSavedRoute, encodeCourse } from '../lib/course';
import { encodeWorkout, type WorkoutInput } from '../lib/workout';
import { useWatchTransfer } from './use-watch-transfer';

/** Encodes the workout and, when `routeId` is set, that route's course, then writes both. */
async function sendWorkoutAndRoute(
  unitId: number,
  workout: WorkoutInput,
  routeId: string | null,
): Promise<WriteOutcome> {
  const workoutBytes = encodeWorkout(workout);
  if (routeId === null) return sendWorkoutToWatch(unitId, workout.name, workoutBytes);
  const route = await getSavedRoute(routeId);
  const courseBytes = encodeCourse(courseInputFromSavedRoute(route));
  return sendWorkoutWithCourseToWatch(
    unitId,
    { name: workout.name, bytes: workoutBytes },
    { name: route.name, bytes: courseBytes },
  );
}

export function useWorkoutSend(profile: Profile, mountedWatches: WatchStatus[]) {
  const transfer = useWatchTransfer(profile.watches, mountedWatches);

  async function send(workout: WorkoutInput, routeId: string | null): Promise<void> {
    if (!transfer.target.isMounted || transfer.sending) return;
    await transfer.runSend(
      (unitId) => sendWorkoutAndRoute(unitId, workout, routeId),
      routeId === null
        ? 'Could not send workout to watch.'
        : 'Could not send workout and route to watch.',
    );
  }

  return { ...transfer, send };
}

export type WorkoutSendState = ReturnType<typeof useWorkoutSend>;
