// Month calendar grid (Mon–Sun), toggleable Weekly Totals column, and filtered Month Totals bar.
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { Heading, Text } from '@astryxdesign/core/Text';

import { sportName } from '../../../shared/lib/sports';
import { DASH, formatCalories, formatDistance } from '../../../shared/lib/units';
import { WEEKDAY_LABELS } from '../lib/dates';
import {
  formatCalendarDuration,
  type CalendarDayCell,
  type CalendarMonthWeekRow,
  type CalendarTotalsSummary,
  type ScheduledCalendarItem,
} from '../lib/grid';
import { DayCellHeader, DayEntryList } from './DayEntryList';
import { TotalsMetricStrip } from './TotalsMetricStrip';

const ALL_SPORTS_VALUE = '__all__';

interface MonthViewProps {
  weeks: CalendarMonthWeekRow[];
  availableSports: string[];
  sportFilter: string | null;
  monthTotals: CalendarTotalsSummary;
  showWeeklyTotals: boolean;
  isMutating: boolean;
  onToggleWeeklyTotals: (show: boolean) => void;
  onSportFilterChange: (sportKey: string | null) => void;
  onOpenActivity: (activityId: number) => void;
  onScheduleDate: (date: string) => void;
  onRescheduleEntry: (item: ScheduledCalendarItem) => void;
  onRemoveEntry: (entryId: string) => void;
}

function MonthDayCell({
  day,
  isMutating,
  onOpenActivity,
  onScheduleDate,
  onRescheduleEntry,
  onRemoveEntry,
}: {
  day: CalendarDayCell;
  isMutating: boolean;
  onOpenActivity: (activityId: number) => void;
  onScheduleDate: (date: string) => void;
  onRescheduleEntry: (item: ScheduledCalendarItem) => void;
  onRemoveEntry: (entryId: string) => void;
}) {
  const variant = day.isToday ? 'blue' : day.inCurrentMonth ? 'default' : 'muted';

  return (
    <Card variant={variant} padding={2} elevation={day.isToday ? 'low' : 'none'} minHeight={112}>
      <VStack gap={1.5}>
        <DayCellHeader day={day} onScheduleDate={onScheduleDate} />
        <DayEntryList
          activities={day.activities}
          scheduled={day.scheduled}
          density="compact"
          isMutating={isMutating}
          onOpenActivity={onOpenActivity}
          onRescheduleEntry={onRescheduleEntry}
          onRemoveEntry={onRemoveEntry}
        />
      </VStack>
    </Card>
  );
}

function WeeklyTotalsCell({ totals }: { totals: CalendarTotalsSummary }) {
  const distanceValue = totals.distanceM > 0 ? formatDistance(totals.distanceM) : DASH;
  const durationValue = formatCalendarDuration(totals.durationS);
  const caloriesValue = totals.hasCalories ? formatCalories(totals.calories) : DASH;

  return (
    <Card variant="muted" padding={2} elevation="none" minHeight={112}>
      <VStack gap={1.5}>
        <VStack gap={0}>
          <Text type="supporting" color="secondary" size="2xs">
            Distance
          </Text>
          <Text type="supporting" weight="semibold" hasTabularNumbers>
            {distanceValue}
          </Text>
        </VStack>
        <VStack gap={0}>
          <Text type="supporting" color="secondary" size="2xs">
            Time
          </Text>
          <Text type="supporting" weight="semibold" hasTabularNumbers>
            {durationValue}
          </Text>
        </VStack>
        <VStack gap={0}>
          <Text type="supporting" color="secondary" size="2xs">
            Calories
          </Text>
          <Text type="supporting" weight="semibold" hasTabularNumbers>
            {caloriesValue}
          </Text>
        </VStack>
      </VStack>
    </Card>
  );
}

export function MonthView({
  weeks,
  availableSports,
  sportFilter,
  monthTotals,
  showWeeklyTotals,
  isMutating,
  onToggleWeeklyTotals,
  onSportFilterChange,
  onOpenActivity,
  onScheduleDate,
  onRescheduleEntry,
  onRemoveEntry,
}: MonthViewProps) {
  const columnCount = showWeeklyTotals ? 8 : 7;
  const sportOptions = [
    { value: ALL_SPORTS_VALUE, label: 'All Activities' },
    ...availableSports.map((key) => ({ value: key, label: sportName(key) })),
  ];

  return (
    <VStack gap={4}>
      <VStack gap={2}>
        <Grid columns={columnCount} gap={2}>
          {WEEKDAY_LABELS.map((label) => (
            <Text key={label} type="supporting" color="secondary" weight="semibold">
              {label}
            </Text>
          ))}
          {showWeeklyTotals && (
            <Text type="supporting" color="secondary" weight="semibold">
              Weekly Totals
            </Text>
          )}
        </Grid>

        {weeks.map((week) => (
          <Grid key={week.weekStart} columns={columnCount} gap={2} align="stretch">
            {week.days.map((day) => (
              <MonthDayCell
                key={day.date}
                day={day}
                isMutating={isMutating}
                onOpenActivity={onOpenActivity}
                onScheduleDate={onScheduleDate}
                onRescheduleEntry={onRescheduleEntry}
                onRemoveEntry={onRemoveEntry}
              />
            ))}
            {showWeeklyTotals && <WeeklyTotalsCell totals={week.totals} />}
          </Grid>
        ))}
      </VStack>

      <HStack hAlign="end" vAlign="center">
        <Switch
          label="Weekly Totals"
          size="sm"
          value={showWeeklyTotals}
          onChange={onToggleWeeklyTotals}
        />
      </HStack>

      <Card elevation="low" padding={4}>
        <HStack hAlign="between" vAlign="center" gap={4} wrap="wrap">
          <HStack gap={3} vAlign="center" wrap="wrap">
            <Heading level={2}>Month Totals</Heading>
            <Selector
              label="Sport filter"
              isLabelHidden
              size="sm"
              value={sportFilter ?? ALL_SPORTS_VALUE}
              options={sportOptions}
              onChange={(value) => {
                onSportFilterChange(value === ALL_SPORTS_VALUE ? null : value);
              }}
            />
          </HStack>
          <TotalsMetricStrip totals={monthTotals} />
        </HStack>
      </Card>
    </VStack>
  );
}
