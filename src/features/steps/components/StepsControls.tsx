// Date navigation, Year + Dates pickers, and time-range segmented control for the Steps header.
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import type { HealthDateState } from '../../../shared/lib/use-health-date-state';
import { HealthDateFilters, HealthRangeSwitch } from '../../../shared/ui/HealthDateFilters';

interface StepsControlsProps {
  dateState: HealthDateState;
  rangeLabel: string;
  canNext: boolean;
  showToday: boolean;
  availableYears: readonly number[];
}

export function StepsControls({
  dateState,
  rangeLabel,
  canNext,
  showToday,
  availableYears,
}: StepsControlsProps) {
  return (
    <VStack gap={3}>
      <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
        <HStack gap={2} vAlign="center" wrap="wrap">
          {dateState.isSteppable && (
            <Button
              label="Previous period"
              isIconOnly
              size="sm"
              icon={<Icon icon="chevronLeft" size="sm" />}
              onClick={dateState.stepBackward}
            />
          )}
          <Text weight="semibold" hasTabularNumbers>
            {rangeLabel}
          </Text>
          {dateState.isSteppable && (
            <Button
              label="Next period"
              isIconOnly
              size="sm"
              icon={<Icon icon="chevronRight" size="sm" />}
              onClick={dateState.stepForward}
              isDisabled={!canNext}
              {...(canNext ? {} : { tooltip: 'Showing up to today.' })}
            />
          )}
          {dateState.isSteppable && showToday && (
            <Button label="Today" size="sm" variant="secondary" onClick={dateState.resetToToday} />
          )}
        </HStack>

        <HealthRangeSwitch
          label="Steps range"
          range={dateState.range}
          onSelect={dateState.selectPreset}
        />
      </HStack>
      <HealthDateFilters availableYears={availableYears} dateState={dateState} />
    </VStack>
  );
}
