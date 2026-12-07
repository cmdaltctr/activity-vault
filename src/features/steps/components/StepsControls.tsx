// Date navigation and time-range segmented control for the Steps page header.
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack } from '@astryxdesign/core/Layout';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Text } from '@astryxdesign/core/Text';

import type { HealthRange } from '../../../ipc/bindings/HealthRange';

interface StepsControlsProps {
  range: HealthRange;
  rangeLabel: string;
  canNext: boolean;
  showToday: boolean;
  onPrevious: () => void;
  onNext: () => void;
  onToday: () => void;
  onRangeChange: (range: HealthRange) => void;
}

function parseRange(value: string): HealthRange {
  if (value === 'day1' || value === 'days7' || value === 'weeks4') return value;
  return 'year1';
}

export function StepsControls({
  range,
  rangeLabel,
  canNext,
  showToday,
  onPrevious,
  onNext,
  onToday,
  onRangeChange,
}: StepsControlsProps) {
  return (
    <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
      <HStack gap={2} vAlign="center" wrap="wrap">
        <Button
          label="Previous period"
          isIconOnly
          size="sm"
          icon={<Icon icon="chevronLeft" size="sm" />}
          onClick={onPrevious}
        />
        <Text weight="semibold" hasTabularNumbers>
          {rangeLabel}
        </Text>
        <Button
          label="Next period"
          isIconOnly
          size="sm"
          icon={<Icon icon="chevronRight" size="sm" />}
          onClick={onNext}
          isDisabled={!canNext}
          {...(canNext ? {} : { tooltip: 'Showing up to today.' })}
        />
        {showToday && <Button label="Today" size="sm" variant="secondary" onClick={onToday} />}
      </HStack>

      <SegmentedControl
        label="Steps range"
        size="sm"
        value={range}
        onChange={(value) => {
          onRangeChange(parseRange(value));
        }}
      >
        <SegmentedControlItem value="day1" label="1 Day" />
        <SegmentedControlItem value="days7" label="7 Days" />
        <SegmentedControlItem value="weeks4" label="4 Weeks" />
        <SegmentedControlItem value="year1" label="1 Year" />
      </SegmentedControl>
    </HStack>
  );
}
