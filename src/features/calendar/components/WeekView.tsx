// Week calendar view: 7-day Monday to Sunday columns with full daily cards and weekly totals.
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';

import { WEEKDAY_LABELS } from '../lib/dates';
import type { CalendarDayCell, CalendarTotalsSummary, ScheduledCalendarItem } from '../lib/grid';
import { DayCellHeader, DayEntryList } from './DayEntryList';
import { TotalsMetricStrip } from './TotalsMetricStrip';

interface WeekViewProps {
  days: CalendarDayCell[];
  totals: CalendarTotalsSummary;
  isMutating: boolean;
  onOpenActivity: (activityId: number) => void;
  onScheduleDate: (date: string) => void;
  onRescheduleEntry: (item: ScheduledCalendarItem) => void;
  onRemoveEntry: (entryId: string) => void;
}

function WeekDayColumn({
  day,
  weekdayLabel,
  isMutating,
  onOpenActivity,
  onScheduleDate,
  onRescheduleEntry,
  onRemoveEntry,
}: {
  day: CalendarDayCell;
  weekdayLabel: string;
  isMutating: boolean;
  onOpenActivity: (activityId: number) => void;
  onScheduleDate: (date: string) => void;
  onRescheduleEntry: (item: ScheduledCalendarItem) => void;
  onRemoveEntry: (entryId: string) => void;
}) {
  const isEmpty = day.activities.length === 0 && day.scheduled.length === 0;

  return (
    <Card
      variant={day.isToday ? 'blue' : 'default'}
      padding={3}
      elevation={day.isToday ? 'low' : 'none'}
      minHeight={220}
    >
      <VStack gap={2}>
        <DayCellHeader day={day} weekdayLabel={weekdayLabel} onScheduleDate={onScheduleDate} />
        <Divider />
        {isEmpty && (
          <Text type="supporting" color="disabled">
            No activities
          </Text>
        )}
        <DayEntryList
          activities={day.activities}
          scheduled={day.scheduled}
          density="detailed"
          isMutating={isMutating}
          onOpenActivity={onOpenActivity}
          onRescheduleEntry={onRescheduleEntry}
          onRemoveEntry={onRemoveEntry}
        />
      </VStack>
    </Card>
  );
}

export function WeekView({
  days,
  totals,
  isMutating,
  onOpenActivity,
  onScheduleDate,
  onRescheduleEntry,
  onRemoveEntry,
}: WeekViewProps) {
  return (
    <VStack gap={4}>
      <Grid columns={7} gap={3} align="stretch">
        {days.map((day, index) => (
          <WeekDayColumn
            key={day.date}
            day={day}
            weekdayLabel={WEEKDAY_LABELS[index] ?? ''}
            isMutating={isMutating}
            onOpenActivity={onOpenActivity}
            onScheduleDate={onScheduleDate}
            onRescheduleEntry={onRescheduleEntry}
            onRemoveEntry={onRemoveEntry}
          />
        ))}
      </Grid>

      <Card elevation="low" padding={4}>
        <HStack hAlign="between" vAlign="center" gap={4} wrap="wrap">
          <Heading level={2}>Weekly Totals</Heading>
          <TotalsMetricStrip totals={totals} />
        </HStack>
      </Card>
    </VStack>
  );
}
