// A repeat in the step list: "Repeat N times" (1 to 99), its steps in order, and Add step.
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { MoreMenu } from '@astryxdesign/core/MoreMenu';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import type { AnimatedLayout } from '@astryxdesign/core/hooks';
import { Text } from '@astryxdesign/core/Text';

import type { WorkoutEditorActions } from '../hooks/use-workout-editor';
import {
  addStepToRepeat,
  duplicateItem,
  type EditorRepeat,
  repeatCountProblem,
  STEP_LIMIT_MESSAGE,
  type WorkoutEditor,
} from '../lib/workout-form';
import { itemMenu, type ItemPlace } from './workout-item-menu';
import { WorkoutStepCard } from './WorkoutStepCard';

interface WorkoutRepeatCardProps {
  editor: WorkoutEditor;
  repeat: EditorRepeat;
  place: ItemPlace;
  actions: WorkoutEditorActions;
  animatedLayout: AnimatedLayout;
}

export function WorkoutRepeatCard({
  editor,
  repeat,
  place,
  actions,
  animatedLayout,
}: WorkoutRepeatCardProps) {
  const countProblem = repeatCountProblem(repeat.repeatCount);
  const canAddStep = addStepToRepeat(editor, repeat.id) !== editor;
  return (
    <Card variant="muted" padding={3}>
      <VStack gap={3}>
        <HStack gap={2} vAlign="center" hAlign="between">
          <HStack gap={2} vAlign="center">
            <Text weight="semibold">Repeat</Text>
            <NumberInput
              label={`Repeat ${place.position} count`}
              isLabelHidden
              value={repeat.repeatCount}
              isIntegerOnly
              width={90}
              {...(countProblem === null
                ? {}
                : { status: { type: 'error' as const, message: countProblem } })}
              onChange={(count) => {
                actions.setRepeatCount(repeat.id, count);
              }}
            />
            <Text weight="semibold">times</Text>
          </HStack>
          <MoreMenu
            label={`Repeat ${place.position} options`}
            size="sm"
            alignment="end"
            items={itemMenu(repeat.id, place, actions)}
          />
        </HStack>
        <VStack gap={2}>
          {repeat.steps.map((step, index) => (
            <WorkoutStepCard
              key={step.id}
              step={step}
              sport={editor.sport}
              place={{
                position: `${place.position}.${String(index + 1)}`,
                isFirst: index === 0,
                isLast: index === repeat.steps.length - 1,
                canDuplicate: duplicateItem(editor, step.id) !== editor,
              }}
              isEditing={editor.editingId === step.id}
              actions={actions}
              animatedLayout={animatedLayout}
            />
          ))}
        </VStack>
        <HStack gap={2} vAlign="center">
          <Button
            label="Add step"
            size="sm"
            isDisabled={!canAddStep}
            onClick={() => {
              actions.addStepToRepeat(repeat.id);
            }}
          />
          {!canAddStep && (
            <Text type="supporting" color="secondary">
              {STEP_LIMIT_MESSAGE}
            </Text>
          )}
        </HStack>
      </VStack>
    </Card>
  );
}
