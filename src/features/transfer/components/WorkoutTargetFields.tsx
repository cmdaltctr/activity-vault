// "Intensity Target" in the step editor: No Target, Pace (min/km range), Cadence (spm or
// rpm range), Heart Rate Zone (1 to 5, the watch's own zones) or Custom Heart Rate (bpm).
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Heading, Text } from '@astryxdesign/core/Text';

import { cadenceUnit, TARGET_CHOICES, targetForChoice, zoneText } from '../lib/workout-summary';
import type { WorkoutSport, WorkoutTarget } from '../lib/workout';
import { ClockInput } from './ClockInput';

interface WorkoutTargetFieldsProps {
  target: WorkoutTarget;
  sport: WorkoutSport;
  error: string | null;
  onChange: (target: WorkoutTarget) => void;
}

const ZONES = [1, 2, 3, 4, 5];

function RangeFields({
  labels,
  units,
  low,
  high,
  error,
  onChange,
}: {
  labels: [string, string];
  units: string;
  low: number;
  high: number;
  error: string | null;
  onChange: (low: number, high: number) => void;
}) {
  return (
    <HStack gap={2} vAlign="start" wrap="wrap">
      <NumberInput
        label={labels[0]}
        value={low}
        isIntegerOnly
        units={units}
        width={140}
        {...(error === null ? {} : { status: { type: 'error' as const } })}
        onChange={(value) => {
          onChange(value, high);
        }}
      />
      <NumberInput
        label={labels[1]}
        value={high}
        isIntegerOnly
        units={units}
        width={140}
        {...(error === null ? {} : { status: { type: 'error' as const, message: error } })}
        onChange={(value) => {
          onChange(low, value);
        }}
      />
    </HStack>
  );
}

function TargetValue({ target, sport, error, onChange }: WorkoutTargetFieldsProps) {
  switch (target.kind) {
    case 'open':
      return null;
    case 'pace':
      return (
        <HStack gap={2} vAlign="start" wrap="wrap">
          <ClockInput
            label="Pace from"
            description="m:ss per km"
            seconds={target.fastSecondsPerKm}
            error={null}
            onChange={(fastSecondsPerKm) => {
              onChange({ ...target, fastSecondsPerKm });
            }}
          />
          <ClockInput
            label="Pace to"
            description="m:ss per km"
            seconds={target.slowSecondsPerKm}
            error={error}
            onChange={(slowSecondsPerKm) => {
              onChange({ ...target, slowSecondsPerKm });
            }}
          />
        </HStack>
      );
    case 'cadence':
      return (
        <RangeFields
          labels={['Cadence from', 'Cadence to']}
          units={cadenceUnit(sport)}
          low={target.low}
          high={target.high}
          error={error}
          onChange={(low, high) => {
            onChange({ kind: 'cadence', low, high });
          }}
        />
      );
    case 'heart_rate_zone':
      return (
        <VStack gap={1}>
          <Selector
            label="Zone"
            value={String(target.zone)}
            width={220}
            options={ZONES.map((zone) => ({
              value: String(zone),
              label: `Heart Rate Zone ${String(zone)}`,
              description: zoneText(zone),
            }))}
            onChange={(value) => {
              onChange({ kind: 'heart_rate_zone', zone: Number(value) });
            }}
          />
          <Text type="supporting" color="secondary">
            Your watch uses its own heart rate zones for this target.
          </Text>
        </VStack>
      );
    case 'heart_rate':
      return (
        <RangeFields
          labels={['Heart rate from', 'Heart rate to']}
          units="bpm"
          low={target.lowBpm}
          high={target.highBpm}
          error={error}
          onChange={(lowBpm, highBpm) => {
            onChange({ kind: 'heart_rate', lowBpm, highBpm });
          }}
        />
      );
  }
}

export function WorkoutTargetFields(props: WorkoutTargetFieldsProps) {
  const { target, sport, onChange } = props;
  return (
    <VStack gap={2}>
      <Heading level={4}>Intensity Target</Heading>
      <HStack gap={3} vAlign="start" wrap="wrap">
        <Selector
          label="Target type"
          value={target.kind}
          width={200}
          options={TARGET_CHOICES.map((option) => ({ ...option }))}
          onChange={(value) => {
            const next = TARGET_CHOICES.find((option) => option.value === value)?.value;
            if (next !== undefined && next !== target.kind) onChange(targetForChoice(next, sport));
          }}
        />
        <TargetValue key={target.kind} {...props} />
      </HStack>
    </VStack>
  );
}
