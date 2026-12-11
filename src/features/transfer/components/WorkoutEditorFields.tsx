// The whole workout editor: name, sport, notes, the overview and the step list. The Workouts
// page shows it in a card; the Calendar's quick workout dialog shows it compact.
import { Banner } from '@astryxdesign/core/Banner';
import { Grid } from '@astryxdesign/core/Grid';
import { VStack } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';

import type { WorkoutEditorState } from '../hooks/use-workout-editor';
import { charCount, WORKOUT_SPORT_OPTIONS } from '../lib/workout-form';
import { MAX_WORKOUT_NOTES_CHARS, MAX_WORKOUT_STEPS } from '../lib/workout';
import { WorkoutOverview } from './WorkoutOverview';
import { WorkoutStepList } from './WorkoutStepList';

interface WorkoutEditorFieldsProps {
  state: WorkoutEditorState;
  /** Two columns for name and sport, and room for headings; off in the dialog. */
  isCompact?: boolean;
}

export function WorkoutEditorFields({ state, isCompact = false }: WorkoutEditorFieldsProps) {
  const { editor, blocks, stepCount, nameError, problem, actions } = state;
  return (
    <VStack gap={4}>
      <Grid columns={isCompact ? 1 : 2} gap={4} align="end">
        <TextInput
          label="Workout name"
          description="ASCII letters, numbers, spaces, - and _; up to 15 characters."
          value={editor.name}
          width="100%"
          {...(nameError === null
            ? {}
            : { status: { type: 'error' as const, message: nameError } })}
          onChange={actions.setName}
        />
        <Selector
          label="Sport"
          description="Activity type on the watch."
          value={editor.sport}
          width="100%"
          options={WORKOUT_SPORT_OPTIONS}
          onChange={(value) => {
            const sport = WORKOUT_SPORT_OPTIONS.find((option) => option.value === value)?.value;
            if (sport !== undefined) actions.setSport(sport);
          }}
        />
      </Grid>
      <TextArea
        label="Workout notes"
        description={`${String(charCount(editor.notes))}/${String(MAX_WORKOUT_NOTES_CHARS)}`}
        value={editor.notes}
        rows={isCompact ? 2 : 3}
        width="100%"
        {...(charCount(editor.notes) > MAX_WORKOUT_NOTES_CHARS
          ? { status: { type: 'error' as const, message: 'Too long for a workout note.' } }
          : {})}
        onChange={actions.setNotes}
      />
      {!isCompact && <Heading level={2}>Steps</Heading>}
      <WorkoutOverview blocks={blocks} sport={editor.sport} />
      <WorkoutStepList editor={editor} actions={actions} />
      <Text type="supporting" color="secondary" hasTabularNumbers>
        {`Workout size: ${String(stepCount)} / ${String(MAX_WORKOUT_STEPS)} FIT steps`}
      </Text>
      {problem !== null && <Banner status="error" collapsible={false} title={problem} />}
    </VStack>
  );
}
