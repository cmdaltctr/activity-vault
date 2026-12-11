// "Duration" in the step editor: how the step ends (Time, Distance in km or m, Lap Button
// Press, Calories, or Heart Rate above or below a bpm value).
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Heading } from '@astryxdesign/core/Text';
import { useState } from 'react';

import { DURATION_CHOICES, durationChoice, durationForChoice } from '../lib/workout-summary';
import type { WorkoutDuration } from '../lib/workout';
import { ClockInput } from './ClockInput';

interface WorkoutDurationFieldsProps {
  duration: WorkoutDuration;
  error: string | null;
  onChange: (duration: WorkoutDuration) => void;
}

type FieldProps<K extends WorkoutDuration['kind']> = {
  duration: Extract<WorkoutDuration, { kind: K }>;
  status: { status?: { type: 'error'; message: string } };
  onChange: (duration: WorkoutDuration) => void;
};

function DistanceField({ duration, status, onChange }: FieldProps<'distance'>) {
  const [unit, setUnit] = useState<'km' | 'm'>(duration.metres >= 1000 ? 'km' : 'm');
  const scale = unit === 'km' ? 1000 : 1;
  return (
    <HStack gap={2} vAlign="start" wrap="wrap">
      <NumberInput
        label="Distance"
        value={duration.metres / scale}
        width={140}
        {...status}
        onChange={(value) => {
          onChange({ kind: 'distance', metres: Math.round(value * scale) });
        }}
      />
      <Selector
        label="Distance unit"
        value={unit}
        width={100}
        options={[
          { value: 'km', label: 'km' },
          { value: 'm', label: 'm' },
        ]}
        onChange={(value) => {
          setUnit(value === 'm' ? 'm' : 'km');
        }}
      />
    </HStack>
  );
}

function HeartRateField({
  duration,
  status,
  onChange,
}: FieldProps<'heart_rate_above' | 'heart_rate_below'>) {
  return (
    <HStack gap={2} vAlign="start" wrap="wrap">
      <Selector
        label="Heart rate is"
        value={duration.kind === 'heart_rate_above' ? 'above' : 'below'}
        width={120}
        options={[
          { value: 'above', label: 'Above' },
          { value: 'below', label: 'Below' },
        ]}
        onChange={(value) => {
          const kind = value === 'below' ? 'heart_rate_below' : 'heart_rate_above';
          onChange({ kind, bpm: duration.bpm });
        }}
      />
      <NumberInput
        label="Heart rate"
        value={duration.bpm}
        isIntegerOnly
        units="bpm"
        width={140}
        {...status}
        onChange={(bpm) => {
          onChange({ kind: duration.kind, bpm });
        }}
      />
    </HStack>
  );
}

function DurationValue({ duration, error, onChange }: WorkoutDurationFieldsProps) {
  const status = error === null ? {} : { status: { type: 'error' as const, message: error } };
  switch (duration.kind) {
    case 'time':
      return (
        <ClockInput
          label="Time"
          description="h:mm:ss or m:ss"
          seconds={duration.seconds}
          error={error}
          onChange={(seconds) => {
            onChange({ kind: 'time', seconds });
          }}
        />
      );
    case 'distance':
      return <DistanceField duration={duration} status={status} onChange={onChange} />;
    case 'open':
      return null;
    case 'calories':
      return (
        <NumberInput
          label="Calories"
          value={duration.kcal}
          isIntegerOnly
          units="kcal"
          width={140}
          {...status}
          onChange={(kcal) => {
            onChange({ kind: 'calories', kcal });
          }}
        />
      );
    case 'heart_rate_above':
    case 'heart_rate_below':
      return <HeartRateField duration={duration} status={status} onChange={onChange} />;
  }
}

export function WorkoutDurationFields({ duration, error, onChange }: WorkoutDurationFieldsProps) {
  const choice = durationChoice(duration);
  return (
    <VStack gap={2}>
      <Heading level={4}>Duration</Heading>
      <HStack gap={3} vAlign="start" wrap="wrap">
        <Selector
          label="Duration type"
          value={choice}
          width={200}
          options={DURATION_CHOICES.map((option) => ({ ...option }))}
          onChange={(value) => {
            const next = DURATION_CHOICES.find((option) => option.value === value)?.value;
            if (next !== undefined && next !== choice) onChange(durationForChoice(next));
          }}
        />
        <DurationValue key={choice} duration={duration} error={error} onChange={onChange} />
      </HStack>
    </VStack>
  );
}
