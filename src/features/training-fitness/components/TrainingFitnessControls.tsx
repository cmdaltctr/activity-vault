// Controls for the Overview & Load tab: sport filter, previous/next period, the date range
// and the 7 Days / 4 Weeks / 1 Year / All switch.
import { HStack } from '@astryxdesign/core/Layout';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Selector } from '@astryxdesign/core/Selector';

import type { HealthDateState } from '../../../shared/lib/use-health-date-state';
import { HealthPeriodStepper } from '../../../shared/ui/HealthPeriodStepper';
import { ALL_SPORTS, isTrainingRange, sportFromOption, sportOptions } from '../lib/view';

interface TrainingFitnessControlsProps {
  sports: readonly string[];
  sport: string | null;
  onSport: (sport: string | null) => void;
  dateState: HealthDateState;
  dateLabel: string;
  canNext: boolean;
}

export function TrainingFitnessControls({
  sports,
  sport,
  onSport,
  dateState,
  dateLabel,
  canNext,
}: TrainingFitnessControlsProps) {
  return (
    <HStack hAlign="between" vAlign="end" gap={3} wrap="wrap">
      <HStack vAlign="end" gap={3} wrap="wrap">
        <Selector
          label="Sport"
          size="sm"
          options={sportOptions(sports)}
          value={sport ?? ALL_SPORTS}
          onChange={(value) => {
            onSport(sportFromOption(value));
          }}
        />
        <HealthPeriodStepper
          dateState={dateState}
          dateLabel={dateLabel}
          canNext={canNext}
          hasToday={false}
        />
      </HStack>
      <SegmentedControl
        label="Training range"
        size="sm"
        value={dateState.range}
        onChange={(value) => {
          if (isTrainingRange(value)) dateState.selectPreset(value);
        }}
      >
        <SegmentedControlItem value="days7" label="7 Days" />
        <SegmentedControlItem value="weeks4" label="4 Weeks" />
        <SegmentedControlItem value="year1" label="1 Year" />
        <SegmentedControlItem value="all" label="All" />
      </SegmentedControl>
    </HStack>
  );
}
