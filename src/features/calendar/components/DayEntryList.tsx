// Shared day cell header and activity/scheduled list used by Month and Week calendar cells.
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import type { CalendarActivityRow } from '../../../ipc/bindings/CalendarActivityRow';
import { AddIcon } from '../../../shared/lib/icons';
import type { CalendarDayCell, ScheduledCalendarItem } from '../lib/grid';
import { ActivityChip } from './ActivityChip';
import { ScheduledWorkoutChip } from './ScheduledWorkoutChip';

export function DayCellHeader({
  day,
  weekdayLabel,
  onScheduleDate,
}: {
  day: CalendarDayCell;
  weekdayLabel?: string;
  onScheduleDate: (date: string) => void;
}) {
  const numberColor = day.isToday ? 'accent' : day.inCurrentMonth ? 'primary' : 'disabled';

  return (
    <HStack hAlign="between" vAlign="center" gap={1}>
      <HStack gap={weekdayLabel === undefined ? 1 : 1.5} vAlign="center">
        {weekdayLabel !== undefined && (
          <Text type="supporting" color="secondary" weight="semibold">
            {weekdayLabel}
          </Text>
        )}
        <Text
          type={weekdayLabel === undefined ? 'supporting' : 'label'}
          weight={day.isToday || weekdayLabel !== undefined ? 'bold' : 'medium'}
          color={numberColor}
          hasTabularNumbers
        >
          {String(day.dayOfMonth)}
        </Text>
        {day.isToday && <Badge label="Today" variant="info" />}
      </HStack>
      <Button
        label={`Schedule workout on ${day.date}`}
        isIconOnly
        size="sm"
        variant="ghost"
        icon={<Icon icon={AddIcon} size="sm" />}
        onClick={() => {
          onScheduleDate(day.date);
        }}
      />
    </HStack>
  );
}

interface DayEntryListProps {
  activities: CalendarActivityRow[];
  scheduled: ScheduledCalendarItem[];
  density: 'compact' | 'detailed';
  isMutating: boolean;
  onOpenActivity: (activityId: number) => void;
  onRescheduleEntry: (item: ScheduledCalendarItem) => void;
  onRemoveEntry: (entryId: string) => void;
}

export function DayEntryList({
  activities,
  scheduled,
  density,
  isMutating,
  onOpenActivity,
  onRescheduleEntry,
  onRemoveEntry,
}: DayEntryListProps) {
  return (
    <>
      {activities.map((activity) => (
        <ActivityChip
          key={activity.id}
          activity={activity}
          density={density}
          onOpen={onOpenActivity}
        />
      ))}
      {scheduled.map((item) => (
        <ScheduledWorkoutChip
          key={item.entry.id}
          item={item}
          density={density}
          isMutating={isMutating}
          onReschedule={onRescheduleEntry}
          onRemove={onRemoveEntry}
        />
      ))}
    </>
  );
}
