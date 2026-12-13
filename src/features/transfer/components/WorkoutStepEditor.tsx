// The editor a step card opens below its header: Step Info (type and notes), Duration,
// Intensity Target, Reset and Done. Out-of-range values show a message next to their field.
// Reset puts the step back as it was when the panel opened (the panel stays mounted while open)
// and remounts the duration and target fields, so fields that keep typed text (time, pace)
// show the restored values.
import { Button } from '@astryxdesign/core/Button';
import { Divider } from '@astryxdesign/core/Divider';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { useState } from 'react';

import { charCount, hasStepProblem, stepProblems } from '../lib/workout-form';
import {
  MAX_STEP_NOTES_CHARS,
  stepTypeLabel,
  type WorkoutSport,
  type WorkoutStep,
  type WorkoutStepType,
} from '../lib/workout';
import { WorkoutDurationFields } from './WorkoutDurationFields';
import { WorkoutTargetFields } from './WorkoutTargetFields';

const STEP_TYPES: WorkoutStepType[] = ['warmup', 'active', 'recovery', 'rest', 'cooldown', 'other'];

interface WorkoutStepEditorProps {
  step: WorkoutStep;
  sport: WorkoutSport;
  onChange: (step: WorkoutStep) => void;
  onDone: () => void;
}

export function WorkoutStepEditor({ step, sport, onChange, onDone }: WorkoutStepEditorProps) {
  const [original] = useState(step);
  const [resetCount, setResetCount] = useState(0);
  const problems = stepProblems(step);
  const hasProblem = hasStepProblem(step);
  const isChanged = JSON.stringify(step) !== JSON.stringify(original);
  return (
    <VStack gap={4}>
      <VStack gap={2}>
        <Heading level={4}>Step Info</Heading>
        <Selector
          label="Step type"
          value={step.stepType}
          width={200}
          options={STEP_TYPES.map((value) => ({ value, label: stepTypeLabel(value, sport) }))}
          onChange={(value) => {
            const stepType = STEP_TYPES.find((type) => type === value);
            if (stepType !== undefined) onChange({ ...step, stepType });
          }}
        />
        <TextArea
          label="Notes"
          description={`${String(charCount(step.notes))}/${String(MAX_STEP_NOTES_CHARS)}`}
          value={step.notes}
          rows={2}
          width="100%"
          {...(problems.notes === null
            ? {}
            : { status: { type: 'error' as const, message: problems.notes } })}
          onChange={(notes) => {
            onChange({ ...step, notes });
          }}
        />
      </VStack>
      <Divider />
      <WorkoutDurationFields
        key={`duration-${String(resetCount)}`}
        duration={step.duration}
        error={problems.duration}
        onChange={(duration) => {
          onChange({ ...step, duration });
        }}
      />
      <Divider />
      <WorkoutTargetFields
        key={`target-${String(resetCount)}`}
        target={step.target}
        sport={sport}
        error={problems.target}
        onChange={(target) => {
          onChange({ ...step, target });
        }}
      />
      <HStack gap={3} vAlign="center" hAlign="end">
        {hasProblem && (
          <Text type="supporting" color="secondary">
            Fix the values above to finish this step.
          </Text>
        )}
        <Button
          label="Reset"
          tooltip="Undo the changes made since you started editing this step"
          isDisabled={!isChanged}
          onClick={() => {
            onChange(original);
            setResetCount((count) => count + 1);
          }}
        />
        <Button label="Done" variant="primary" isDisabled={hasProblem} onClick={onDone} />
      </HStack>
    </VStack>
  );
}
