// Sleep page controls, laid out like Heart Rate and Steps: previous/next stepping, the date
// range readout and Today, the 1 Day / 7 Days / 4 Weeks / 1 Year / All switch, then the
// Year and Start/End date pickers.
import { HStack, VStack } from '@astryxdesign/core/Layout';

import type { HealthDateState } from '../../../shared/lib/use-health-date-state';
import { HealthDateFilters, HealthRangeSwitch } from '../../../shared/ui/HealthDateFilters';
import { HealthPeriodStepper } from '../../../shared/ui/HealthPeriodStepper';

interface SleepControlsProps {
  dateState: HealthDateState;
  dateLabel: string;
  canNext: boolean;
  availableYears: readonly number[];
}

export function SleepControls({
  dateState,
  dateLabel,
  canNext,
  availableYears,
}: SleepControlsProps) {
  return (
    <VStack gap={3}>
      <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
        <HealthPeriodStepper dateState={dateState} dateLabel={dateLabel} canNext={canNext} />
        <HealthRangeSwitch
          label="Sleep range"
          range={dateState.range}
          onSelect={dateState.selectPreset}
        />
      </HStack>
      <HealthDateFilters availableYears={availableYears} dateState={dateState} />
    </VStack>
  );
}
