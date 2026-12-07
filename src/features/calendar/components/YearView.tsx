// Year calendar view: 12 mini-month calendars (4x3 grid) with sport bars and click-to-jump.
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { ClickableCard } from '@astryxdesign/core/ClickableCard';
import { Grid } from '@astryxdesign/core/Grid';
import { Icon } from '@astryxdesign/core/Icon';
import { VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import { colourVar, sport } from '../../../shared/lib/sports';
import { formatIsoDate, WEEKDAY_LABELS } from '../lib/dates';
import type { CalendarYearMiniMonth } from '../lib/grid';
import { getYearDayIndicatorGlyph } from './calendar-glyphs';

interface YearViewProps {
  months: CalendarYearMiniMonth[];
  onJumpToDate: (date: string) => void;
}

type MiniDay = CalendarYearMiniMonth['weeks'][number][number];

function miniDayLabel(day: MiniDay): string {
  const parts = [day.date];
  if (day.activityCount > 0) {
    parts.push(
      `${String(day.activityCount)} ${day.activityCount === 1 ? 'activity' : 'activities'}`,
    );
  }
  if (day.scheduledCount > 0) {
    parts.push(`${String(day.scheduledCount)} scheduled`);
  }
  return parts.join(', ');
}

function MiniMonthDay({
  day,
  onJumpToDate,
}: {
  day: MiniDay;
  onJumpToDate: (date: string) => void;
}) {
  if (!day.inMonth) {
    return <VStack />;
  }

  const sportTokens = day.sports.map((sportKey) => colourVar(sport(sportKey).colour));
  const hasScheduled = day.scheduledCount > 0;
  const indicatorGlyph =
    sportTokens.length > 0 || hasScheduled
      ? getYearDayIndicatorGlyph(sportTokens, hasScheduled)
      : null;

  return (
    <ClickableCard
      label={miniDayLabel(day)}
      padding={0.5}
      variant={day.isToday ? 'blue' : 'transparent'}
      onClick={() => {
        onJumpToDate(day.date);
      }}
    >
      <VStack hAlign="center" gap={0.5}>
        <Text
          type="supporting"
          size="2xs"
          weight={day.isToday ? 'bold' : 'normal'}
          color={day.isToday ? 'accent' : 'primary'}
          hasTabularNumbers
        >
          {String(day.dayOfMonth)}
        </Text>
        {indicatorGlyph !== null && <Icon icon={indicatorGlyph} size="sm" />}
      </VStack>
    </ClickableCard>
  );
}

function MiniMonthCard({
  miniMonth,
  onJumpToDate,
}: {
  miniMonth: CalendarYearMiniMonth;
  onJumpToDate: (date: string) => void;
}) {
  const firstOfMonth = formatIsoDate(miniMonth.year, miniMonth.month, 1);

  return (
    <Card elevation="low" padding={3}>
      <VStack gap={2}>
        <Button
          label={miniMonth.name}
          variant="ghost"
          size="sm"
          onClick={() => {
            onJumpToDate(firstOfMonth);
          }}
        />
        <Grid columns={7} gap={0.5}>
          {WEEKDAY_LABELS.map((dayLabel) => (
            <Text key={dayLabel} type="supporting" size="2xs" color="secondary" justify="center">
              {dayLabel.charAt(0)}
            </Text>
          ))}
        </Grid>
        <VStack gap={0.5}>
          {miniMonth.weeks.map((week, weekIndex) => (
            <Grid key={`${String(miniMonth.month)}-${String(weekIndex)}`} columns={7} gap={0.5}>
              {week.map((day) => (
                <MiniMonthDay key={day.date} day={day} onJumpToDate={onJumpToDate} />
              ))}
            </Grid>
          ))}
        </VStack>
      </VStack>
    </Card>
  );
}

export function YearView({ months, onJumpToDate }: YearViewProps) {
  return (
    <Grid columns={4} gap={4} align="stretch">
      {months.map((miniMonth) => (
        <MiniMonthCard key={miniMonth.month} miniMonth={miniMonth} onJumpToDate={onJumpToDate} />
      ))}
    </Grid>
  );
}
