// "Imported from Garmin Connect" (ADR-017, design D6): the workouts saved in Garmin Connect,
// each with "Load into builder" and "Delete". Loading fills the step editor step for step;
// sending still goes through the editor's own NEWFILES path (ADR-011). The first five show;
// "Show" picks 5, 10, 20, 50 or all rows, and "Show all" is a shortcut. Ticked workouts can
// be deleted together (ADR-021). Hidden when empty.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Divider } from '@astryxdesign/core/Divider';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Fragment, useState } from 'react';

import type { ImportedWorkoutRow } from '../../../ipc/bindings/ImportedWorkoutRow';
import { sportName } from '../../../shared/lib/sports';
import { DASH, formatClock, formatDistance } from '../../../shared/lib/units';
import { type ImportedWorkouts, useImportedWorkouts } from '../hooks/use-imported-workouts';
import { convertGarminWorkout } from '../lib/garmin-workout';
import { IMPORTED_PREVIEW_COUNT, SHOW_OPTIONS } from '../lib/imported-list';
import type { WorkoutInput } from '../lib/workout';
import { DeleteImportedWorkoutsDialog } from './DeleteImportedWorkoutsDialog';

interface ImportedWorkoutsSectionProps {
  profileId: string;
  onLoad: (input: WorkoutInput) => void;
}

interface Loaded {
  name: string;
  warnings: string[];
}

function details(workout: ImportedWorkoutRow): string {
  const sport = workout.sport === null ? DASH : sportName(workout.sport);
  const time = workout.estimatedDurationS === null ? DASH : formatClock(workout.estimatedDurationS);
  return `${sport} · ${time} · ${formatDistance(workout.estimatedDistanceM)}`;
}

function LoadedBanner({ loaded }: { loaded: Loaded }) {
  if (loaded.warnings.length === 0) {
    return (
      <Banner
        status="success"
        collapsible={false}
        title={`Loaded "${loaded.name}" into the builder`}
        description="Check the steps below, then save or send it."
      />
    );
  }
  return (
    <Banner
      status="warning"
      collapsible={false}
      title={`Loaded "${loaded.name}" into the builder with changes`}
    >
      <VStack gap={1}>
        {loaded.warnings.map((warning) => (
          <Text key={warning} type="supporting">
            {`• ${warning}`}
          </Text>
        ))}
      </VStack>
    </Banner>
  );
}

function WorkoutRow({
  workout,
  list,
  onLoad,
}: {
  workout: ImportedWorkoutRow;
  list: ImportedWorkouts;
  onLoad: (workout: ImportedWorkoutRow) => void;
}) {
  return (
    <HStack hAlign="between" vAlign="center" gap={3}>
      <HStack vAlign="center" gap={3}>
        <CheckboxInput
          label={`Select ${workout.name}`}
          isLabelHidden
          size="sm"
          value={list.isSelected(workout.workoutKey)}
          onChange={(checked) => {
            list.toggle(workout.workoutKey, checked);
          }}
        />
        <VStack gap={1}>
          <Text weight="semibold">{workout.name}</Text>
          <Text type="supporting" color="secondary" hasTabularNumbers>
            {details(workout)}
          </Text>
        </VStack>
      </HStack>
      <HStack gap={2}>
        <Button
          label="Load into builder"
          size="sm"
          onClick={() => {
            onLoad(workout);
          }}
        />
        <Button
          label="Delete"
          size="sm"
          variant="ghost"
          onClick={() => {
            list.askDelete([workout.workoutKey]);
          }}
        />
      </HStack>
    </HStack>
  );
}

function SelectionBar({ list }: { list: ImportedWorkouts }) {
  const count = list.chosen.length;
  return (
    <HStack hAlign="between" vAlign="center" gap={3}>
      <CheckboxInput
        label={`Select all (${String(list.workouts.length)})`}
        size="sm"
        value={list.allState}
        onChange={list.selectAll}
      />
      <HStack gap={3} vAlign="end">
        {count > 0 && (
          <Button
            label={`Delete selected (${String(count)})`}
            size="sm"
            variant="destructive"
            onClick={() => {
              list.askDelete(list.chosen);
            }}
          />
        )}
        {list.workouts.length > IMPORTED_PREVIEW_COUNT && (
          <Selector label="Show" options={SHOW_OPTIONS} value={list.show} onChange={list.setShow} />
        )}
      </HStack>
    </HStack>
  );
}

function ConfirmDelete({ list }: { list: ImportedWorkouts }) {
  if (list.confirming === null) return null;
  const keys = list.confirming;
  const only = keys.length === 1 ? list.workouts.find((w) => w.workoutKey === keys[0]) : undefined;
  return (
    <DeleteImportedWorkoutsDialog
      name={only?.name ?? null}
      count={keys.length}
      onCancel={list.cancelDelete}
      onConfirm={list.confirmDelete}
    />
  );
}

export function ImportedWorkoutsSection({ profileId, onLoad }: ImportedWorkoutsSectionProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const list = useImportedWorkouts(profileId);
  if (list.workouts.length === 0) return null;
  const total = list.workouts.length;

  function load(workout: ImportedWorkoutRow) {
    const { input, warnings } = convertGarminWorkout(workout);
    onLoad(input);
    setLoaded({ name: input.name, warnings });
  }

  return (
    <Card elevation="low" padding={5}>
      <VStack gap={3}>
        <VStack gap={1}>
          <Heading level={2}>Imported from Garmin Connect</Heading>
          <Text type="supporting" color="secondary">
            Workouts saved in Garmin Connect. Load one into the builder to check it and send it.
          </Text>
        </VStack>
        <SelectionBar list={list} />
        <Divider />
        {list.visible.map((workout, index) => (
          <Fragment key={workout.workoutKey}>
            {index > 0 && <Divider />}
            <WorkoutRow workout={workout} list={list} onLoad={load} />
          </Fragment>
        ))}
        {total > IMPORTED_PREVIEW_COUNT && (
          <HStack hAlign="center">
            <Button
              label={list.show === 'all' ? 'Show fewer' : `Show all ${String(total)}`}
              size="sm"
              variant="ghost"
              onClick={() => {
                list.setShow(list.show === 'all' ? String(IMPORTED_PREVIEW_COUNT) : 'all');
              }}
            />
          </HStack>
        )}
        {list.deleteError !== null && (
          <Banner
            status="error"
            collapsible={false}
            title="Could not delete the workouts"
            description={list.deleteError}
          />
        )}
        {loaded !== null && <LoadedBanner loaded={loaded} />}
      </VStack>
      <ConfirmDelete list={list} />
    </Card>
  );
}
