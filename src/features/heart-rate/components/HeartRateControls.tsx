// Controls bar for the Heart Rate page: previous/next stepping, formatted date range,
// Year + Dates filter pickers, Today jump, and 1 Day / 7 Days / 4 Weeks / 1 Year / All switch.
import { HStack, VStack } from '@astryxdesign/core/Layout';

import type { HealthDateState } from '../../../shared/lib/use-health-date-state';
import { HealthDateFilters, HealthRangeSwitch } from '../../../shared/ui/HealthDateFilters';
import { HealthPeriodStepper } from '../../../shared/ui/HealthPeriodStepper';

interface HeartRateControlsProps {
  dateState: HealthDateState;
  dateLabel: string;
  canNext: boolean;
  availableYears: readonly number[];
}

export function HeartRateControls({
  dateState,
  dateLabel,
  canNext,
  availableYears,
}: HeartRateControlsProps) {
  return (
    <VStack gap={3}>
      <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
        <HealthPeriodStepper dateState={dateState} dateLabel={dateLabel} canNext={canNext} />
        <HealthRangeSwitch
          label="Heart rate range"
          range={dateState.range}
          onSelect={dateState.selectPreset}
        />
      </HStack>
      <HealthDateFilters availableYears={availableYears} dateState={dateState} />
    </VStack>
  );
}
