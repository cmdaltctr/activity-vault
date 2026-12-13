// Distinct scheduled workout entry chip (clickable muted card + dashed glyph + Scheduled label).
import { ClickableCard } from '@astryxdesign/core/ClickableCard';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import { colourVar, sport } from '../../../shared/lib/sports';
import type { ScheduledCalendarItem } from '../lib/grid';
import { getScheduledGlyph } from './calendar-glyphs';
import { RouteChip } from './RouteChip';

interface ScheduledWorkoutChipProps {
  item: ScheduledCalendarItem;
  density: 'compact' | 'detailed';
  onSelect: (item: ScheduledCalendarItem) => void;
}

export function ScheduledWorkoutChip({ item, density, onSelect }: ScheduledWorkoutChipProps) {
  const meta = sport(item.template.sport);
  const accentVar = colourVar(meta.colour);
  const scheduledGlyph = getScheduledGlyph(accentVar);
  const label = `View ${item.template.name} (${meta.name}) on ${item.entry.date}`;

  return (
    <VStack gap={0.5}>
      <ClickableCard
        label={label}
        variant="muted"
        padding={1.5}
        elevation="none"
        onClick={() => {
          onSelect(item);
        }}
      >
        <VStack gap={density === 'compact' ? 0.5 : 1}>
          <HStack gap={1} vAlign="center">
            <Icon icon={scheduledGlyph} size="sm" />
            <Text type="supporting" size="2xs" color="secondary" weight="semibold">
              Scheduled
            </Text>
          </HStack>
          <Text type="supporting" weight="semibold" maxLines={2}>
            {item.template.name}
          </Text>
          <Text type="supporting" size="2xs" color="secondary" maxLines={1}>
            {meta.name}
          </Text>
        </VStack>
      </ClickableCard>
      <RouteChip routeId={item.entry.routeId} />
    </VStack>
  );
}
