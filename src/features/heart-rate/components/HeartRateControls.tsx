// Controls bar for the Heart Rate page: previous/next stepping, formatted date range,
// Today jump when in the past, and the 1 Day / 7 Days / 4 Weeks / 1 Year range switch.
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack } from '@astryxdesign/core/Layout';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Text } from '@astryxdesign/core/Text';

import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import { isHealthRange, rangeStepUnit } from '../lib/range';

interface HeartRateControlsProps {
  range: HealthRange;
  dateLabel: string;
  canNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  onToday: () => void;
  onRangeChange: (range: HealthRange) => void;
}

export function HeartRateControls({
  range,
  dateLabel,
  canNext,
  onPrevious,
  onNext,
  onToday,
  onRangeChange,
}: HeartRateControlsProps) {
  const unit = rangeStepUnit(range);
  return (
    <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
      <HStack vAlign="center" gap={2} wrap="wrap">
        <Button
          label={`Previous ${unit}`}
          variant="ghost"
          isIconOnly
          size="sm"
          icon={<Icon icon="chevronLeft" size="sm" />}
          onClick={onPrevious}
        />
        <Button
          label={`Next ${unit}`}
          variant="ghost"
          isIconOnly
          size="sm"
          icon={<Icon icon="chevronRight" size="sm" />}
          onClick={onNext}
          isDisabled={!canNext}
          {...(canNext ? {} : { tooltip: 'Already showing the latest period.' })}
        />
        <Text weight="semibold" hasTabularNumbers>
          {dateLabel}
        </Text>
        {canNext && <Button label="Today" variant="ghost" size="sm" onClick={onToday} />}
      </HStack>
      <SegmentedControl
        label="Heart rate range"
        size="sm"
        value={range}
        onChange={(value) => {
          if (isHealthRange(value)) onRangeChange(value);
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
