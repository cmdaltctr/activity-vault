// "Send to watch" in the Calendar's workout drawer: the scheduled workout, or the workout and the
// entry's linked route as a course in one batch (ADR-025). An unknown route counts as none.
import { useMemo } from 'react';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { WorkoutSendCard } from '../../transfer/components/WorkoutSendCard';
import { useWorkoutSend } from '../../transfer/hooks/use-workout-send';
import { templateToInput } from '../../transfer/lib/workout';
import { useCalendarRoutes } from '../hooks/calendar-routes';

interface ScheduledWorkoutSendProps {
  profile: Profile;
  mountedWatches: WatchStatus[];
  template: SavedWorkoutTemplate;
  /** The entry's own route link (copied from the workout when it was scheduled). */
  routeId: string | null | undefined;
}

export function ScheduledWorkoutSend({
  profile,
  mountedWatches,
  template,
  routeId,
}: ScheduledWorkoutSendProps) {
  const { routes } = useCalendarRoutes();
  const send = useWorkoutSend(profile, mountedWatches);
  const workout = useMemo(() => templateToInput(template), [template]);
  const route = routes.find((r) => r.id === routeId) ?? null;
  return <WorkoutSendCard send={send} workout={workout} route={route} hasHeading />;
}
