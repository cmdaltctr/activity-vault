// The overview strip above the step list (design D5): one coloured bar per step as the
// watch runs it, and the estimated workout time and distance. Unknown values are left out.
import { VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import { useMemo } from 'react';

import { DASH, formatClock } from '../../../shared/lib/units';
import { distanceText, overviewBars, workoutEstimate } from '../lib/workout-summary';
import type { WorkoutBlock, WorkoutSport } from '../lib/workout';
import { SummaryRow } from './SummaryRow';
import { WorkoutOverviewGraphic } from './workout-graphics';

interface WorkoutOverviewProps {
  blocks: WorkoutBlock[];
  sport: WorkoutSport;
}

export function WorkoutOverview({ blocks, sport }: WorkoutOverviewProps) {
  const bars = useMemo(() => overviewBars(blocks, sport), [blocks, sport]);
  const estimate = useMemo(() => workoutEstimate(blocks), [blocks]);
  const isPartial = estimate.isTimePartial || estimate.isDistancePartial;
  return (
    <VStack gap={2}>
      {bars.length > 0 && <WorkoutOverviewGraphic bars={bars} />}
      <SummaryRow
        items={[
          {
            value: estimate.seconds === null ? DASH : formatClock(estimate.seconds),
            label: 'Est Time',
          },
          {
            value: estimate.metres === null ? DASH : distanceText(estimate.metres),
            label: 'Est Distance',
          },
        ]}
      />
      <Text type="supporting" color="secondary">
        {isPartial
          ? 'Estimates leave out steps with no known time or distance (lap button, calories, heart rate, or no pace target).'
          : 'Estimates use the middle of each pace range.'}
      </Text>
    </VStack>
  );
}
