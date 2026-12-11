// The workout's steps and repeats in order, with Add Step and Add Repeat. Shared by the
// Workouts page and the Calendar's quick workout dialog.
import { Button } from '@astryxdesign/core/Button';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { useAnimatedLayout } from '@astryxdesign/core/hooks';
import { useRef } from 'react';
import { Text } from '@astryxdesign/core/Text';

import type { WorkoutEditorActions } from '../hooks/use-workout-editor';
import {
  addRepeat,
  addStep,
  duplicateItem,
  STEP_LIMIT_MESSAGE,
  type WorkoutEditor,
} from '../lib/workout-form';
import { WorkoutRepeatCard } from './WorkoutRepeatCard';
import { WorkoutStepCard } from './WorkoutStepCard';

interface WorkoutStepListProps {
  editor: WorkoutEditor;
  actions: WorkoutEditorActions;
}

export function WorkoutStepList({ editor, actions }: WorkoutStepListProps) {
  const canAddStep = addStep(editor) !== editor;
  const canAddRepeat = addRepeat(editor) !== editor;
  const listRef = useRef<HTMLDivElement>(null);
  const animatedLayout = useAnimatedLayout({ containerRef: listRef });
  return (
    <VStack ref={listRef} gap={3}>
      {editor.items.length === 0 && (
        <Text color="secondary">No steps yet. Add a step or a repeat.</Text>
      )}
      {editor.items.map((item, index) => {
        const place = {
          position: String(index + 1),
          isFirst: index === 0,
          isLast: index === editor.items.length - 1,
          canDuplicate: duplicateItem(editor, item.id) !== editor,
        };
        return item.kind === 'repeat' ? (
          <WorkoutRepeatCard
            key={item.id}
            editor={editor}
            repeat={item}
            place={place}
            actions={actions}
            animatedLayout={animatedLayout}
          />
        ) : (
          <WorkoutStepCard
            key={item.id}
            step={item}
            sport={editor.sport}
            place={place}
            isEditing={editor.editingId === item.id}
            actions={actions}
            animatedLayout={animatedLayout}
          />
        );
      })}
      <HStack gap={2} vAlign="center" wrap="wrap">
        <Button label="Add Step" isDisabled={!canAddStep} onClick={actions.addStep} />
        <Button label="Add Repeat" isDisabled={!canAddRepeat} onClick={actions.addRepeat} />
        {!canAddRepeat && (
          <Text type="supporting" color="secondary">
            {STEP_LIMIT_MESSAGE}
          </Text>
        )}
      </HStack>
    </VStack>
  );
}
