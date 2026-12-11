// One step in the list, as Garmin Connect shows it: a coloured left edge, the step type, a
// summary row (duration, estimate, target) and a menu for Duplicate, Move and Delete. The title
// row is an Astryx Collapsible: it opens the step editor with an animated chevron, and the list
// glides through the shared `animatedLayout`. One step is open at a time (`editingId`).
import { Banner } from '@astryxdesign/core/Banner';
import { Card } from '@astryxdesign/core/Card';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { Divider } from '@astryxdesign/core/Divider';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import type { AnimatedLayout } from '@astryxdesign/core/hooks';
import { MoreMenu } from '@astryxdesign/core/MoreMenu';
import { Text } from '@astryxdesign/core/Text';

import type { WorkoutEditorActions } from '../hooks/use-workout-editor';
import { type EditorStep, hasStepProblem } from '../lib/workout-form';
import { stepColour, stepSummary } from '../lib/workout-summary';
import { stepTypeLabel, type WorkoutSport } from '../lib/workout';
import { SummaryRow } from './SummaryRow';
import { StepAccent } from './workout-graphics';
import { itemMenu, type ItemPlace } from './workout-item-menu';
import { WorkoutStepEditor } from './WorkoutStepEditor';

interface WorkoutStepCardProps {
  step: EditorStep;
  sport: WorkoutSport;
  place: ItemPlace;
  isEditing: boolean;
  actions: WorkoutEditorActions;
  animatedLayout: AnimatedLayout;
}

export function WorkoutStepCard({
  step,
  sport,
  place,
  isEditing,
  actions,
  animatedLayout,
}: WorkoutStepCardProps) {
  const hasProblem = hasStepProblem(step);
  const summary = (
    <HStack gap={3}>
      <StepAccent colour={stepColour(step.stepType)} />
      <VStack gap={2} width="100%">
        <Text weight="semibold">{stepTypeLabel(step.stepType, sport)}</Text>
        <SummaryRow items={stepSummary(step, sport)} />
        {!isEditing && step.notes !== '' && (
          <Text type="supporting" color="secondary" maxLines={2}>
            {step.notes}
          </Text>
        )}
        {!isEditing && hasProblem && (
          <Banner
            status="error"
            collapsible={false}
            title="Some values are out of range. Open this step to fix them."
          />
        )}
      </VStack>
    </HStack>
  );
  return (
    <Card elevation="low" padding={3}>
      <HStack gap={2}>
        <VStack width="100%">
          <Collapsible
            trigger={summary}
            isOpen={isEditing}
            animatedLayout={animatedLayout}
            data-testid={`step-${place.position}`}
            onOpenChange={(open) => {
              // A step with a value out of range stays open until it is fixed or reset.
              if (!open && hasProblem) return;
              actions.edit(open ? step.id : null);
            }}
          >
            {/* Rendered only while open, so Reset snapshots the step as it was when opened. */}
            {isEditing && (
              <VStack gap={3}>
                <Divider />
                <WorkoutStepEditor
                  step={step}
                  sport={sport}
                  onChange={(next) => {
                    actions.updateStep(step.id, next);
                  }}
                  onDone={() => {
                    actions.edit(null);
                  }}
                />
              </VStack>
            )}
          </Collapsible>
        </VStack>
        <MoreMenu
          label={`Step ${place.position} options`}
          size="sm"
          alignment="end"
          items={itemMenu(step.id, place, actions)}
        />
      </HStack>
    </Card>
  );
}
