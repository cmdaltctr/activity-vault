// Compact upcoming scheduled workouts and saved templates panel below the calendar grid.
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { Heading, Text } from '@astryxdesign/core/Text';

import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import { TrashIcon } from '../../../shared/lib/icons';
import { badgeVariant, sport } from '../../../shared/lib/sports';
import type { ScheduledCalendarItem } from '../lib/grid';
import { RouteChip } from './RouteChip';

interface UpcomingScheduledListProps {
  upcoming: ScheduledCalendarItem[];
  templates: SavedWorkoutTemplate[];
  isMutating: boolean;
  onSelectEntry: (item: ScheduledCalendarItem) => void;
  onRescheduleEntry: (item: ScheduledCalendarItem) => void;
  onRemoveEntry: (entryId: string) => void;
  onScheduleTemplate: (templateId: string) => void;
  onDeleteTemplate: (templateId: string) => void;
  onOpenWorkouts: (templateId?: string) => void;
}

function UpcomingCard({
  upcoming,
  isMutating,
  onSelectEntry,
  onRescheduleEntry,
  onRemoveEntry,
}: {
  upcoming: ScheduledCalendarItem[];
  isMutating: boolean;
  onSelectEntry: (item: ScheduledCalendarItem) => void;
  onRescheduleEntry: (item: ScheduledCalendarItem) => void;
  onRemoveEntry: (entryId: string) => void;
}) {
  return (
    <Card elevation="low" padding={4}>
      <VStack gap={3}>
        <HStack hAlign="between" vAlign="center" gap={2}>
          <Heading level={2}>Upcoming scheduled workouts</Heading>
          <Badge label={String(upcoming.length)} variant="neutral" />
        </HStack>
        {upcoming.length === 0 ? (
          <Text type="supporting" color="secondary">
            No upcoming workouts scheduled. Pin a saved workout to a date to prepare a watch sync.
          </Text>
        ) : (
          <List hasDividers density="compact" edge="flush">
            {upcoming.map((item) => {
              const meta = sport(item.template.sport);
              return (
                <ListItem
                  key={item.entry.id}
                  label={item.template.name}
                  description={
                    <HStack gap={2} vAlign="center" wrap="wrap">
                      <Text type="supporting" color="secondary" hasTabularNumbers>
                        {item.entry.date}
                      </Text>
                      <Badge label={meta.name} variant={badgeVariant(meta.colour)} />
                      <RouteChip routeId={item.entry.routeId} />
                    </HStack>
                  }
                  endContent={
                    <HStack gap={1} vAlign="center">
                      <Button
                        label="Details"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          onSelectEntry(item);
                        }}
                      />
                      <Button
                        label="Reschedule"
                        size="sm"
                        variant="ghost"
                        isDisabled={isMutating}
                        onClick={() => {
                          onRescheduleEntry(item);
                        }}
                      />
                      <Button
                        label={`Remove ${item.template.name} on ${item.entry.date}`}
                        isIconOnly
                        size="sm"
                        variant="ghost"
                        icon={<Icon icon={TrashIcon} size="sm" />}
                        isDisabled={isMutating}
                        onClick={() => {
                          onRemoveEntry(item.entry.id);
                        }}
                      />
                    </HStack>
                  }
                />
              );
            })}
          </List>
        )}
      </VStack>
    </Card>
  );
}

function TemplatesCard({
  templates,
  isMutating,
  onScheduleTemplate,
  onDeleteTemplate,
  onOpenWorkouts,
}: {
  templates: SavedWorkoutTemplate[];
  isMutating: boolean;
  onScheduleTemplate: (templateId: string) => void;
  onDeleteTemplate: (templateId: string) => void;
  onOpenWorkouts: (templateId?: string) => void;
}) {
  return (
    <Card elevation="low" padding={4}>
      <VStack gap={3}>
        <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
          <Heading level={2}>Saved workout templates</Heading>
          <Button
            label="Build new workout"
            size="sm"
            onClick={() => {
              onOpenWorkouts();
            }}
          />
        </HStack>
        {templates.length === 0 ? (
          <Text type="supporting" color="secondary">
            Save reusable interval workouts in the Workouts builder to schedule them across your
            calendar.
          </Text>
        ) : (
          <List hasDividers density="compact" edge="flush">
            {templates.map((template) => {
              const meta = sport(template.sport);
              return (
                <ListItem
                  key={template.id}
                  label={template.name}
                  description={<Badge label={meta.name} variant={badgeVariant(meta.colour)} />}
                  endContent={
                    <HStack gap={1} vAlign="center">
                      <Button
                        label="Edit"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          onOpenWorkouts(template.id);
                        }}
                      />
                      <Button
                        label="Schedule"
                        size="sm"
                        variant="ghost"
                        isDisabled={isMutating}
                        onClick={() => {
                          onScheduleTemplate(template.id);
                        }}
                      />
                      <Button
                        label={`Delete template ${template.name}`}
                        isIconOnly
                        size="sm"
                        variant="ghost"
                        icon={<Icon icon={TrashIcon} size="sm" />}
                        isDisabled={isMutating}
                        onClick={() => {
                          onDeleteTemplate(template.id);
                        }}
                      />
                    </HStack>
                  }
                />
              );
            })}
          </List>
        )}
      </VStack>
    </Card>
  );
}

export function UpcomingScheduledList({
  upcoming,
  templates,
  isMutating,
  onSelectEntry,
  onRescheduleEntry,
  onRemoveEntry,
  onScheduleTemplate,
  onDeleteTemplate,
  onOpenWorkouts,
}: UpcomingScheduledListProps) {
  return (
    <Grid columns={{ minWidth: 320, max: 2 }} gap={4} align="start">
      <UpcomingCard
        upcoming={upcoming}
        isMutating={isMutating}
        onSelectEntry={onSelectEntry}
        onRescheduleEntry={onRescheduleEntry}
        onRemoveEntry={onRemoveEntry}
      />
      <TemplatesCard
        templates={templates}
        isMutating={isMutating}
        onScheduleTemplate={onScheduleTemplate}
        onDeleteTemplate={onDeleteTemplate}
        onOpenWorkouts={onOpenWorkouts}
      />
    </Grid>
  );
}
