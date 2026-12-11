// "Imported from Garmin Connect" (task 5.4, ADR-017): the workouts saved in Garmin Connect,
// each with "Load into builder". Loading only fills the builder form; sending still goes
// through the builder's own NEWFILES path (ADR-011). Hidden when there are none.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useQuery } from '@tanstack/react-query';
import { Fragment, useState } from 'react';

import type { ImportedWorkoutRow } from '../../../ipc/bindings/ImportedWorkoutRow';
import { listImportedWorkouts } from '../../../ipc/fitness-library';
import { sportName } from '../../../shared/lib/sports';
import { DASH, formatClock, formatDistance } from '../../../shared/lib/units';
import { convertGarminWorkout } from '../lib/garmin-workout';
import type { WorkoutFormDraft } from '../lib/workout-form';

interface ImportedWorkoutsSectionProps {
  profileId: string;
  onLoad: (draft: WorkoutFormDraft) => void;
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

export function ImportedWorkoutsSection({ profileId, onLoad }: ImportedWorkoutsSectionProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const query = useQuery({
    queryKey: ['profile', profileId, 'imported-workouts'],
    queryFn: listImportedWorkouts,
  });
  const workouts = query.data ?? [];
  if (workouts.length === 0) return null;

  function load(workout: ImportedWorkoutRow) {
    const { draft, warnings } = convertGarminWorkout(workout);
    onLoad(draft);
    setLoaded({ name: draft.name, warnings });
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
        {workouts.map((workout, index) => (
          <Fragment key={workout.workoutKey}>
            {index > 0 && <Divider />}
            <HStack hAlign="between" vAlign="center" gap={3}>
              <VStack gap={1}>
                <Text weight="semibold">{workout.name}</Text>
                <Text type="supporting" color="secondary" hasTabularNumbers>
                  {details(workout)}
                </Text>
              </VStack>
              <Button
                label="Load into builder"
                size="sm"
                onClick={() => {
                  load(workout);
                }}
              />
            </HStack>
          </Fragment>
        ))}
        {loaded !== null && <LoadedBanner loaded={loaded} />}
      </VStack>
    </Card>
  );
}
