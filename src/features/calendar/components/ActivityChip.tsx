// Completed activity chip (compact in Month view, detailed card in Week view).
import { ClickableCard } from '@astryxdesign/core/ClickableCard';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import type { CalendarActivityRow } from '../../../ipc/bindings/CalendarActivityRow';
import { formatLocalTime } from '../../../shared/lib/dates';
import { colourVar, sport } from '../../../shared/lib/sports';
import { formatCalories, formatDistance, formatPoolDistance } from '../../../shared/lib/units';
import { activityDurationSeconds, formatCalendarDuration } from '../lib/grid';
import { getSportAccentGlyph } from './calendar-glyphs';

interface ActivityChipProps {
  activity: CalendarActivityRow;
  density: 'compact' | 'detailed';
  onOpen: (activityId: number) => void;
}

function formatActivityDistance(activity: CalendarActivityRow): string | null {
  if (activity.distance === null || activity.distance <= 0) return null;
  const meta = sport(activity.sport);
  return meta.speed === 'swim_pace'
    ? formatPoolDistance(activity.distance)
    : formatDistance(activity.distance);
}

export function ActivityChip({ activity, density, onOpen }: ActivityChipProps) {
  const meta = sport(activity.sport);
  const accentVar = colourVar(meta.colour);
  const accentGlyph = getSportAccentGlyph(accentVar, activity.sport);
  const distanceText = formatActivityDistance(activity);
  const durationText = formatCalendarDuration(activityDurationSeconds(activity));
  const caloriesText = activity.calories === null ? null : formatCalories(activity.calories);
  const startTime = formatLocalTime(activity.startTimeUtc, activity.utcOffsetS);
  const summaryParts = [distanceText, durationText, caloriesText].filter(
    (part): part is string => part !== null,
  );
  const accessibleLabel = `${meta.name} on ${activity.localDate}, ${summaryParts.join(', ')}`;

  return (
    <ClickableCard
      label={accessibleLabel}
      padding={1.5}
      elevation="low"
      onClick={() => {
        onOpen(activity.id);
      }}
    >
      <HStack gap={1.5} vAlign="start">
        <Icon icon={accentGlyph} size="sm" />
        <VStack gap={0.5} width="100%">
          <Text type="supporting" weight="semibold" maxLines={1}>
            {meta.name}
          </Text>
          {density === 'detailed' && (
            <Text type="supporting" size="2xs" color="secondary" hasTabularNumbers>
              {startTime}
            </Text>
          )}
          <VStack gap={0}>
            {distanceText !== null && (
              <Text type="supporting" color="secondary" hasTabularNumbers maxLines={1}>
                {distanceText}
              </Text>
            )}
            <Text type="supporting" color="secondary" hasTabularNumbers maxLines={1}>
              {durationText}
            </Text>
            {caloriesText !== null && (
              <Text type="supporting" color="secondary" hasTabularNumbers maxLines={1}>
                {caloriesText}
              </Text>
            )}
          </VStack>
        </VStack>
      </HStack>
    </ClickableCard>
  );
}
