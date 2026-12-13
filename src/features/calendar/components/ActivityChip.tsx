// Completed activity chip (compact in Month view, detailed card in Week view): one activity, or
// one multisport activity named by its kind.
import { ClickableCard } from '@astryxdesign/core/ClickableCard';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import { formatLocalTime } from '../../../shared/lib/dates';
import { colourVar, sport } from '../../../shared/lib/sports';
import { formatCalories } from '../../../shared/lib/units';
import { chipDistanceText, type CalendarActivityChip } from '../lib/chips';
import { formatCalendarDuration } from '../lib/grid';
import { getSportAccentGlyph } from './calendar-glyphs';

interface ActivityChipProps {
  activity: CalendarActivityChip;
  density: 'compact' | 'detailed';
  onOpen: (activityId: number) => void;
}

export function ActivityChip({ activity, density, onOpen }: ActivityChipProps) {
  const accentVar = colourVar(sport(activity.sport).colour);
  const accentGlyph = getSportAccentGlyph(accentVar, activity.sport);
  const distanceText = chipDistanceText(activity);
  const durationText = formatCalendarDuration(activity.durationS);
  const caloriesText = activity.calories === null ? null : formatCalories(activity.calories);
  const startTime = formatLocalTime(activity.startTimeUtc, activity.utcOffsetS);
  const summaryParts = [distanceText, durationText, caloriesText].filter(
    (part): part is string => part !== null,
  );
  const accessibleLabel = `${activity.name} on ${activity.localDate}, ${summaryParts.join(', ')}`;

  return (
    <ClickableCard
      label={accessibleLabel}
      padding={1.5}
      elevation="low"
      onClick={() => {
        onOpen(activity.openId);
      }}
    >
      <HStack gap={1.5} vAlign="start">
        <Icon icon={accentGlyph} size="sm" />
        <VStack gap={0.5} width="100%">
          <Text type="supporting" weight="semibold" maxLines={1}>
            {activity.name}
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
