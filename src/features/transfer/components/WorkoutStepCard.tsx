// One step in the list, as Garmin Connect shows it: a coloured left edge, the step type, a
// summary row (duration, estimate, target), a chevron that opens the step editor below like an
// accordion (one step open at a time), and a menu for Duplicate, Move and Delete.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { Icon } from '@astryxdesign/core/Icon';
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

function EditToggle({
  position,
  isOpen,
  hasProblem,
  onToggle,
}: {
  position: string;
  isOpen: boolean;
  hasProblem: boolean;
  onToggle: () => void;
}) {
  const blocked = isOpen && hasProblem;
  return (
    <Button
      label={`${isOpen ? 'Close' : 'Edit'} step ${position}`}
      variant="ghost"
      size="sm"
      isIconOnly
      icon={<Icon icon={isOpen ? 'chevronDown' : 'chevronRight'} size="sm" />}
      tooltip={blocked ? 'Fix the values below first' : isOpen ? 'Close' : 'Edit'}
      isDisabled={blocked}
      aria-expanded={isOpen}
      onClick={onToggle}
    />
  );
}

export function WorkoutStepCard({ step, sport, place, isEditing, actions }: WorkoutStepCardProps) {
  const hasProblem = hasStepProblem(step);
  return (
    <Card elevation="low" padding={3}>
      <VStack gap={3}>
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
          <EditToggle
            position={place.position}
            isOpen={isEditing}
            hasProblem={hasProblem}
            onToggle={() => {
              actions.edit(isEditing ? null : step.id);
            }}
          />
          <MoreMenu
            label={`Step ${place.position} options`}
            size="sm"
            alignment="end"
            items={itemMenu(step.id, place, actions)}
          />
        </HStack>
        {isEditing && (
          <>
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
          </>
        )}
      </VStack>
    </Card>
  );
}
