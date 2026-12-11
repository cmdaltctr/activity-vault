// One step in the list, as Garmin Connect shows it: a coloured left edge, the step type, a
// summary row (duration, estimate, target) and a menu. Edit turns it into the step editor.
import { Banner } from '@astryxdesign/core/Banner';
import { Card } from '@astryxdesign/core/Card';
import { HStack, VStack } from '@astryxdesign/core/Layout';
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
}

export function WorkoutStepCard({ step, sport, place, isEditing, actions }: WorkoutStepCardProps) {
  if (isEditing) {
    return (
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
    );
  }
  const title = stepTypeLabel(step.stepType, sport);
  return (
    <Card elevation="low" padding={3}>
      <HStack gap={3}>
        <StepAccent colour={stepColour(step.stepType)} />
        <VStack gap={2} width="100%">
          <Text weight="semibold">{title}</Text>
          <SummaryRow items={stepSummary(step, sport)} />
          {step.notes !== '' && (
            <Text type="supporting" color="secondary" maxLines={2}>
              {step.notes}
            </Text>
          )}
          {hasStepProblem(step) && (
            <Banner
              status="error"
              collapsible={false}
              title="Some values are out of range. Edit this step to fix them."
            />
          )}
        </VStack>
        <MoreMenu
          label={`Step ${place.position} options`}
          size="sm"
          alignment="end"
          items={itemMenu(step.id, place, actions, true)}
        />
      </HStack>
    </Card>
  );
}
