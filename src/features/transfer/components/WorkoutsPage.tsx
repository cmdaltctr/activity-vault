// Workouts page (design D4, D5): saved workouts, imported Garmin Connect workouts,
// Garmin Connect style step editor, Save and schedule, and Send to watch.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { HStack, Layout, LayoutContent, LayoutHeader, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import type { WriteOutcome } from '../../../ipc/bindings/WriteOutcome';
import { getTrainingCalendar } from '../../../ipc/calendar';
import { sendWorkoutToWatch } from '../../../ipc/watch-ops';
import { WatchTargetSelect } from '../../watch/components/WatchTargetSelect';
import type { WatchTargetState } from '../../watch/hooks/use-watch-target';
import { useWatchTransfer } from '../hooks/use-watch-transfer';
import { useWorkoutEditor } from '../hooks/use-workout-editor';
import { encodeWorkout, toWorkoutSport, type WorkoutInput } from '../lib/workout';
import { ImportedWorkoutsSection } from './ImportedWorkoutsSection';
import { SaveAndScheduleCard } from './SaveAndScheduleCard';
import { SavedWorkoutsSection } from './SavedWorkoutsSection';
import { WorkoutEditorFields } from './WorkoutEditorFields';

interface WorkoutsPageProps {
  profile: Profile;
  mountedWatches: WatchStatus[];
  /** Saved template ID to load immediately into the editor (for example from Calendar). */
  initialTemplateId?: string | undefined;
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

function templateToInput(template: SavedWorkoutTemplate): WorkoutInput {
  return {
    name: template.name,
    sport: toWorkoutSport(template.sport),
    notes: template.notes,
    blocks: template.blocks,
  };
}

function WorkoutsPageBody({
  profile,
  mountedWatches,
  initialTemplate,
  onOpenCalendar,
}: Omit<WorkoutsPageProps, 'initialTemplateId'> & {
  initialTemplate?: SavedWorkoutTemplate | undefined;
}) {
  const state = useWorkoutEditor(
    initialTemplate === undefined ? undefined : templateToInput(initialTemplate),
  );
  const transfer = useWatchTransfer(profile.watches, mountedWatches);
  const [editingTemplate, setEditingTemplate] = useState<{ id: string; name: string } | null>(() =>
    initialTemplate === undefined ? null : { id: initialTemplate.id, name: initialTemplate.name },
  );
  const workout = state.validInput;
  const canSend = transfer.target.isMounted && workout !== null && !transfer.sending;

  function handleLoadSaved(template: SavedWorkoutTemplate) {
    state.actions.load(templateToInput(template));
    setEditingTemplate({ id: template.id, name: template.name });
  }

  function handleLoadImported(input: WorkoutInput) {
    setEditingTemplate(null);
    state.actions.load(input);
  }

  function handleNewWorkout() {
    setEditingTemplate(null);
    state.actions.reset();
  }

  function handleDeletedSaved(templateId: string) {
    setEditingTemplate((curr) => (curr?.id === templateId ? null : curr));
  }

  function handleSavedTemplate(saved: SavedWorkoutTemplate) {
    setEditingTemplate((curr) =>
      curr?.id === saved.id ? { id: saved.id, name: saved.name } : curr,
    );
  }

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
            <SavedWorkoutsSection
              profileId={profile.id}
              activeId={editingTemplate?.id ?? null}
              onLoad={handleLoadSaved}
              onDeleted={handleDeletedSaved}
            />
            <ImportedWorkoutsSection profileId={profile.id} onLoad={handleLoadImported} />
            <Card elevation="low" padding={5}>
              <VStack gap={4}>
                {editingTemplate !== null && (
                  <Banner
                    status="info"
                    collapsible={false}
                    title={`Editing "${editingTemplate.name}"`}
                    description="Saving updates this template in place and keeps its calendar dates."
                    endContent={<Button label="New workout" size="sm" onClick={handleNewWorkout} />}
                  />
                )}
                <WorkoutEditorFields state={state} />
              </VStack>
            </Card>
            <SaveAndScheduleCard
              profileId={profile.id}
              workout={workout}
              editingTemplate={editingTemplate}
              onSavedTemplate={handleSavedTemplate}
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

export function WorkoutsPage({ initialTemplateId, ...props }: WorkoutsPageProps) {
  const initialCalendar = useQuery({
    queryKey: ['profile', props.profile.id, 'calendar', 'store'],
    queryFn: getTrainingCalendar,
    enabled: initialTemplateId !== undefined,
  });
  const initialTemplate =
    initialTemplateId === undefined
      ? undefined
      : initialCalendar.data?.templates.find((t) => t.id === initialTemplateId);

  return (
    <WorkoutsPageBody
      key={initialTemplate?.id ?? 'new'}
      {...props}
      initialTemplate={initialTemplate}
    />
  );
}
