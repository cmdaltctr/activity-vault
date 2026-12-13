// Saved workouts list on the Workouts page: displays templates stored in
// `training-calendar.json` (created in the app or via MCP) so the owner can inspect,
// load into the builder for editing, or delete them. Hidden when empty.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Divider } from '@astryxdesign/core/Divider';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Fragment } from 'react';

import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import { sportName } from '../../../shared/lib/sports';
import { formatClock } from '../../../shared/lib/units';
import { useSavedWorkouts } from '../hooks/use-saved-workouts';
import { countWorkoutSteps } from '../lib/workout';
import { distanceText, workoutEstimate } from '../lib/workout-summary';

interface SavedWorkoutsSectionProps {
  profileId: string;
  /** Currently loaded template ID, or `null` when composing a new workout. */
  activeId: string | null;
  onLoad: (template: SavedWorkoutTemplate) => void;
  onDeleted: (templateId: string) => void;
}

function workoutDetails(template: SavedWorkoutTemplate, scheduledCount: number): string {
  const parts = [sportName(template.sport)];
  const est = workoutEstimate(template.blocks);
  if (est.seconds !== null) parts.push(formatClock(est.seconds));
  if (est.metres !== null) parts.push(distanceText(est.metres));
  const steps = countWorkoutSteps(template.blocks);
  parts.push(`${String(steps)} ${steps === 1 ? 'step' : 'steps'}`);
  if (scheduledCount > 0) parts.push(`${String(scheduledCount)} scheduled`);
  return parts.join(' · ');
}

function DeleteSavedWorkoutDialog({
  template,
  scheduledCount,
  onCancel,
  onConfirm,
}: {
  template: SavedWorkoutTemplate;
  scheduledCount: number;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) {
  const scheduleNote =
    scheduledCount === 0
      ? 'This removes the saved workout template from this profile. Your watch is not changed.'
      : `This also removes ${String(scheduledCount)} scheduled calendar ${scheduledCount === 1 ? 'entry' : 'entries'} linked to it. Your watch is not changed.`;

  return (
    <Dialog
      isOpen
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      purpose="required"
      width={460}
    >
      <Layout
        header={<DialogHeader title={`Delete "${template.name}"?`} onOpenChange={onCancel} />}
        content={
          <LayoutContent>
            <VStack gap={3}>
              <Text>{`Delete "${template.name}" from your saved workouts?`}</Text>
              <Text type="supporting" color="secondary">
                {scheduleNote}
              </Text>
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Cancel" onClick={onCancel} />
              <Button label="Delete workout" variant="destructive" clickAction={onConfirm} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

function SavedWorkoutRow({
  template,
  scheduledCount,
  isActive,
  onLoad,
  onAskDelete,
}: {
  template: SavedWorkoutTemplate;
  scheduledCount: number;
  isActive: boolean;
  onLoad: (template: SavedWorkoutTemplate) => void;
  onAskDelete: (template: SavedWorkoutTemplate) => void;
}) {
  const notes = template.notes.trim();
  return (
    <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
      <VStack gap={1}>
        <Text weight="semibold">{template.name}</Text>
        <Text type="supporting" color="secondary" hasTabularNumbers>
          {workoutDetails(template, scheduledCount)}
        </Text>
        {notes.length > 0 && (
          <Text type="supporting" color="secondary">
            {notes}
          </Text>
        )}
      </VStack>
      <HStack gap={2}>
        <Button
          label={isActive ? 'Loaded' : 'Load into builder'}
          size="sm"
          variant={isActive ? 'secondary' : 'primary'}
          onClick={() => {
            onLoad(template);
          }}
        />
        <Button
          label="Delete"
          size="sm"
          variant="ghost"
          onClick={() => {
            onAskDelete(template);
          }}
        />
      </HStack>
    </HStack>
  );
}

export function SavedWorkoutsSection({
  profileId,
  activeId,
  onLoad,
  onDeleted,
}: SavedWorkoutsSectionProps) {
  const list = useSavedWorkouts(profileId, onDeleted);
  if (list.templates.length === 0) return null;

  return (
    <Card elevation="low" padding={5}>
      <VStack gap={3}>
        <VStack gap={1}>
          <Heading level={2}>Saved workouts</Heading>
          <Text type="supporting" color="secondary">
            Workouts saved in this profile. Load one into the builder to read, edit, schedule or
            send it.
          </Text>
        </VStack>
        <Divider />
        {list.templates.map((template, index) => (
          <Fragment key={template.id}>
            {index > 0 && <Divider />}
            <SavedWorkoutRow
              template={template}
              scheduledCount={list.scheduledCounts.get(template.id) ?? 0}
              isActive={activeId === template.id}
              onLoad={onLoad}
              onAskDelete={list.askDelete}
            />
          </Fragment>
        ))}
        {list.deleteError !== null && (
          <Banner
            status="error"
            collapsible={false}
            title="Could not delete the workout"
            description={list.deleteError}
          />
        )}
      </VStack>
      {list.confirming !== null && (
        <DeleteSavedWorkoutDialog
          template={list.confirming}
          scheduledCount={list.scheduledCounts.get(list.confirming.id) ?? 0}
          onCancel={list.cancelDelete}
          onConfirm={list.confirmDelete}
        />
      )}
    </Card>
  );
}
