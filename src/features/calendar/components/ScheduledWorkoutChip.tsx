// Distinct scheduled workout entry chip (muted card + dashed glyph + Scheduled label + icon actions).
import { Card } from '@astryxdesign/core/Card';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import { CalendarIcon, TrashIcon } from '../../../shared/lib/icons';
import { colourVar, sport } from '../../../shared/lib/sports';
import type { ScheduledCalendarItem } from '../lib/grid';
import { getScheduledGlyph } from './calendar-glyphs';

interface ScheduledWorkoutChipProps {
  item: ScheduledCalendarItem;
  density: 'compact' | 'detailed';
  isMutating: boolean;
  onReschedule: (item: ScheduledCalendarItem) => void;
  onRemove: (entryId: string) => void;
}

export function ScheduledWorkoutChip({
  item,
  density,
  isMutating,
  onReschedule,
  onRemove,
}: ScheduledWorkoutChipProps) {
  const meta = sport(item.template.sport);
  const accentVar = colourVar(meta.colour);
  const scheduledGlyph = getScheduledGlyph(accentVar);

  return (
    <Card variant="muted" padding={1.5} elevation="none">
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
        <HStack gap={0.5} hAlign="end">
          <IconButton
            label="Reschedule"
            tooltip="Reschedule"
            icon={<Icon icon={CalendarIcon} size="sm" />}
            size="sm"
            variant="ghost"
            isDisabled={isMutating}
            onClick={() => {
              onReschedule(item);
            }}
          />
          <IconButton
            label="Remove"
            tooltip="Remove"
            icon={<Icon icon={TrashIcon} size="sm" />}
            size="sm"
            variant="ghost"
            isDisabled={isMutating}
            onClick={() => {
              onRemove(item.entry.id);
            }}
          />
        </HStack>
      </VStack>
    </Card>
  );
}
