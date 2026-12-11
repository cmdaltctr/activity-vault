// Workouts page (design D4, D5): a Garmin Connect style step editor, then Save and schedule
// and Send to watch. Imported Garmin Connect workouts load into the same editor.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { HStack, Layout, LayoutContent, LayoutHeader, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import type { WriteOutcome } from '../../../ipc/bindings/WriteOutcome';
import { sendWorkoutToWatch } from '../../../ipc/watch-ops';
import { WatchTargetSelect } from '../../watch/components/WatchTargetSelect';
import type { WatchTargetState } from '../../watch/hooks/use-watch-target';
import { useWatchTransfer } from '../hooks/use-watch-transfer';
import { useWorkoutEditor } from '../hooks/use-workout-editor';
import { encodeWorkout } from '../lib/workout';
import { ImportedWorkoutsSection } from './ImportedWorkoutsSection';
import { SaveAndScheduleCard } from './SaveAndScheduleCard';
import { WorkoutEditorFields } from './WorkoutEditorFields';

interface WorkoutsPageProps {
  profile: Profile;
  mountedWatches: WatchStatus[];
  onOpenCalendar?: () => void;
}

function WorkoutSendCard({
  target,
  canSend,
  sending,
  problem,
  outcome,
  onSend,
}: {
  target: WatchTargetState;
  canSend: boolean;
  sending: boolean;
  problem: string | null;
  outcome: WriteOutcome | null;
  onSend: () => Promise<void>;
}) {
  return (
    <Card elevation="low" padding={5}>
      <VStack gap={3}>
        <WatchTargetSelect target={target} />
        <HStack gap={3} vAlign="center" wrap="wrap">
          <Button
            label={sending ? 'Sending...' : 'Send to watch'}
            variant="primary"
            isDisabled={!canSend}
            {...(target.isMounted ? {} : { tooltip: 'Plug in your watch' })}
            clickAction={onSend}
          />
          {!target.isMounted && (
            <Text type="supporting" color="secondary">
              {target.hasWatch
                ? 'Plug in your watch'
                : 'Link a Garmin watch during import first, then plug it in.'}
            </Text>
          )}
        </HStack>
        {problem !== null && <Banner status="error" collapsible={false} title={problem} />}
        {outcome !== null && (
          <Banner
            status="success"
            collapsible={false}
            title={`Workout written to GARMIN/NEWFILES (${outcome.written[0]?.watchName ?? ''})`}
            description="Eject the watch cleanly from Finder so the watch imports the workout."
          />
        )}
      </VStack>
    </Card>
  );
}

export function WorkoutsPage({ profile, mountedWatches, onOpenCalendar }: WorkoutsPageProps) {
  const state = useWorkoutEditor();
  const transfer = useWatchTransfer(profile.watches, mountedWatches);
  const workout = state.validInput;
  const canSend = transfer.target.isMounted && workout !== null && !transfer.sending;

  async function handleSend() {
    if (!transfer.target.isMounted || workout === null || transfer.sending) return;
    await transfer.runSend(
      (unitId) => sendWorkoutToWatch(unitId, workout.name, encodeWorkout(workout)),
      'Could not send workout to watch.',
    );
  }

  return (
    <Layout
      height="fill"
      contentWidth={760}
      header={
        <LayoutHeader hasDivider padding={5}>
          <VStack gap={1}>
            <Heading level={1}>Workouts</Heading>
            <Text type="supporting" color="secondary">
              Build a workout step by step, as in Garmin Connect, and copy it into GARMIN/NEWFILES.
            </Text>
          </VStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={6}>
          <VStack gap={5}>
            <ImportedWorkoutsSection profileId={profile.id} onLoad={state.actions.load} />
            <Card elevation="low" padding={5}>
              <WorkoutEditorFields state={state} />
            </Card>
            <SaveAndScheduleCard
              profileId={profile.id}
              workout={workout}
              onOpenCalendar={onOpenCalendar}
            />
            <WorkoutSendCard
              target={transfer.target}
              canSend={canSend}
              sending={transfer.sending}
              problem={transfer.problem}
              outcome={transfer.outcome}
              onSend={handleSend}
            />
          </VStack>
        </LayoutContent>
      }
    />
  );
}
