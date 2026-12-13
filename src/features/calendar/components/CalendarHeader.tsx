// Top calendar header bar: Today, < / > navigation, active period label, Week|Month|Year, actions.
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Heading, Text } from '@astryxdesign/core/Text';

import { formatPeriodLabel, type CalendarViewMode } from '../lib/dates';

interface CalendarHeaderProps {
  anchor: string;
  view: CalendarViewMode;
  onToday: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onViewChange: (view: CalendarViewMode) => void;
  onSchedule: () => void;
  onSyncWatch: () => void;
}

function toViewMode(value: string): CalendarViewMode {
  if (value === 'week' || value === 'year') return value;
  return 'month';
}

export function CalendarHeader({
  anchor,
  view,
  onToday,
  onPrevious,
  onNext,
  onViewChange,
  onSchedule,
  onSyncWatch,
}: CalendarHeaderProps) {
  return (
    <VStack gap={3}>
      <HStack hAlign="between" vAlign="center" gap={4} wrap="wrap">
        <Heading level={1}>Calendar</Heading>
        <HStack gap={2} vAlign="center" wrap="wrap">
          <Button
            label="Schedule workout"
            size="sm"
            icon={<Icon icon="calendar" size="sm" />}
            onClick={onSchedule}
          />
          <Button
            label="Sync calendar to watch"
            size="sm"
            variant="primary"
            icon={<Icon icon="upload" size="sm" />}
            onClick={onSyncWatch}
          />
        </HStack>
      </HStack>
      <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
        <HStack gap={2} vAlign="center" wrap="wrap">
          <Button label="Today" size="sm" onClick={onToday} />
          <Button
            label="Previous period"
            isIconOnly
            size="sm"
            icon={<Icon icon="chevronLeft" size="sm" />}
            onClick={onPrevious}
          />
          <Button
            label="Next period"
            isIconOnly
            size="sm"
            icon={<Icon icon="chevronRight" size="sm" />}
            onClick={onNext}
          />
          <Text type="large" weight="semibold" hasTabularNumbers>
            {formatPeriodLabel(anchor, view)}
          </Text>
        </HStack>
        <SegmentedControl
          label="Calendar view"
          size="sm"
          value={view}
          onChange={(value) => {
            onViewChange(toViewMode(value));
          }}
        >
          <SegmentedControlItem value="week" label="Week" />
          <SegmentedControlItem value="month" label="Month" />
          <SegmentedControlItem value="year" label="Year" />
        </SegmentedControl>
      </HStack>
    </VStack>
  );
}
