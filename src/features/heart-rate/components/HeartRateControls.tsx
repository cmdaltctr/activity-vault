// Controls bar for the Heart Rate page: previous/next stepping, formatted date range,
// Year + Dates filter pickers, Today jump, and 1 Day / 7 Days / 4 Weeks / 1 Year / All switch.
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import type { HealthDateState } from '../../../shared/lib/use-health-date-state';
import { HealthDateFilters, HealthRangeSwitch } from '../../../shared/ui/HealthDateFilters';
import { rangeStepUnit } from '../lib/range';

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
  const unit = rangeStepUnit(dateState.range);
  return (
    <VStack gap={3}>
      <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
        <HStack vAlign="center" gap={2} wrap="wrap">
          {dateState.isSteppable && (
            <>
              <Button
                label={`Previous ${unit}`}
                variant="ghost"
                isIconOnly
                size="sm"
                icon={<Icon icon="chevronLeft" size="sm" />}
                onClick={dateState.stepBackward}
              />
              <Button
                label={`Next ${unit}`}
                variant="ghost"
                isIconOnly
                size="sm"
                icon={<Icon icon="chevronRight" size="sm" />}
                onClick={dateState.stepForward}
                isDisabled={!canNext}
                {...(canNext ? {} : { tooltip: 'Already showing the latest period.' })}
              />
            </>
          )}
          <Text weight="semibold" hasTabularNumbers>
            {dateLabel}
          </Text>
          {dateState.isSteppable && canNext && (
            <Button label="Today" variant="ghost" size="sm" onClick={dateState.resetToToday} />
          )}
        </HStack>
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
