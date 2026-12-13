// "Send to watch" card for a workout (Workouts page and Calendar drawer). With a linked route,
// the main action writes the workout and the route's course in one batch (ADR-025).
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';

import type { WriteOutcome } from '../../../ipc/bindings/WriteOutcome';
import { WatchTargetSelect } from '../../watch/components/WatchTargetSelect';
import type { WorkoutSendState } from '../hooks/use-workout-send';
import type { WorkoutInput } from '../lib/workout';

interface WorkoutSendCardProps {
  send: WorkoutSendState;
  /** The workout to send, or `null` while it is invalid. */
  workout: WorkoutInput | null;
  /** The linked saved route, or `null` for none (an unknown route counts as none). */
  route: { id: string; name: string } | null;
  /** Shows a heading, for places without one (the Calendar drawer). */
  hasHeading?: boolean;
}

function outcomeTitle(outcome: WriteOutcome): string {
  const names = outcome.written.map((file) => file.watchName).join(', ');
  return outcome.written.length > 1
    ? `Workout and course written to GARMIN/NEWFILES (${names})`
    : `Workout written to GARMIN/NEWFILES (${names})`;
}

function NotMountedNote({ hasWatch }: { hasWatch: boolean }) {
  return (
    <Text type="supporting" color="secondary">
      {hasWatch
        ? 'Plug in your watch'
        : 'Link a Garmin watch during import first, then plug it in.'}
    </Text>
  );
}

export function WorkoutSendCard({
  send,
  workout,
  route,
  hasHeading = false,
}: WorkoutSendCardProps) {
  const { target, sending, problem, outcome } = send;
  const canSend = target.isMounted && workout !== null && !sending;
  const notMounted = target.isMounted ? {} : { tooltip: 'Plug in your watch' };

  async function onSend(routeId: string | null) {
    if (workout === null) return;
    await send.send(workout, routeId);
  }

  return (
    <Card elevation="low" padding={5}>
      <VStack gap={3}>
        {hasHeading && <Heading level={3}>Send to watch</Heading>}
        <WatchTargetSelect target={target} />
        {route !== null && (
          <Text type="supporting" color="secondary">
            {`Linked route: ${route.name}. It is sent as a course next to the workout. On the watch, start the course first (Navigation, Courses), then the workout.`}
          </Text>
        )}
        <HStack gap={3} vAlign="center" wrap="wrap">
          <Button
            label={
              sending ? 'Sending...' : route === null ? 'Send to watch' : 'Send workout and route'
            }
            variant="primary"
            isDisabled={!canSend}
            {...notMounted}
            clickAction={() => onSend(route?.id ?? null)}
          />
          {route !== null && (
            <Button
              label="Send workout only"
              variant="secondary"
              isDisabled={!canSend}
              {...notMounted}
              clickAction={() => onSend(null)}
            />
          )}
          {!target.isMounted && <NotMountedNote hasWatch={target.hasWatch} />}
        </HStack>
        {problem !== null && <Banner status="error" collapsible={false} title={problem} />}
        {outcome !== null && (
          <Banner
            status="success"
            collapsible={false}
            title={outcomeTitle(outcome)}
            description={`Eject the watch cleanly from Finder so the watch imports the ${
              outcome.written.length > 1 ? 'workout and course' : 'workout'
            }.`}
          />
        )}
      </VStack>
    </Card>
  );
}
