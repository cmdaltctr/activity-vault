// Controls for the Overview & Load tab, laid out like Heart Rate and Steps: sport filter,
// previous/next period and the date range, the 7 Days / 4 Weeks / 1 Year / All switch, then
// the Year and Start/End date pickers.
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Selector } from '@astryxdesign/core/Selector';

import type { HealthDateState } from '../../../shared/lib/use-health-date-state';
import { HealthDateFilters } from '../../../shared/ui/HealthDateFilters';
import { HealthPeriodStepper } from '../../../shared/ui/HealthPeriodStepper';
import { ALL_SPORTS, isTrainingRange, sportFromOption, sportOptions } from '../lib/view';

interface TrainingFitnessControlsProps {
  sports: readonly string[];
  sport: string | null;
  onSport: (sport: string | null) => void;
  dateState: HealthDateState;
  dateLabel: string;
  canNext: boolean;
  availableYears: readonly number[];
}

export function TrainingFitnessControls({
  sports,
  sport,
  onSport,
  dateState,
  dateLabel,
  canNext,
  availableYears,
}: TrainingFitnessControlsProps) {
  return (
    <VStack gap={3}>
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
          value={dateState.range === 'custom' ? '' : dateState.range}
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
      <HealthDateFilters availableYears={availableYears} dateState={dateState} />
    </VStack>
  );
}
