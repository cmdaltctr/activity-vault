// Shared time/distance duration picker reused by WorkoutsPage and QuickWorkoutDialog.
import { HStack } from '@astryxdesign/core/Layout';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';

import type { DurationDraft, DurationMode } from '../lib/workout-form';

interface WorkoutDurationControlsProps {
  label: string;
  draft: DurationDraft;
  compact?: boolean;
  onChange: (next: DurationDraft) => void;
}

export function WorkoutDurationControls({
  label,
  draft,
  compact = false,
  onChange,
}: WorkoutDurationControlsProps) {
  const inputWidth = compact ? 140 : 150;
  return (
    <HStack gap={compact ? 2 : 3} vAlign="end" wrap="wrap">
      <SegmentedControl
        label={`${label} unit`}
        {...(compact ? { size: 'sm' as const } : {})}
        value={draft.mode}
        onChange={(value) => {
          onChange({ ...draft, mode: value as DurationMode });
        }}
      >
        <SegmentedControlItem value="time" label="Time" />
        <SegmentedControlItem value="distance" label="Distance" />
      </SegmentedControl>
      {draft.mode === 'time' ? (
        <NumberInput
          label={`${label} (minutes)`}
          value={draft.minutes}
          min={1}
          max={600}
          step={1}
          isIntegerOnly
          units="min"
          width={inputWidth}
          onChange={(minutes) => {
            onChange({ ...draft, minutes });
          }}
        />
      ) : (
        <NumberInput
          label={`${label} (metres)`}
          value={draft.metres}
          min={50}
          max={100000}
          step={50}
          isIntegerOnly
          units="m"
          width={inputWidth}
          onChange={(metres) => {
            onChange({ ...draft, metres });
          }}
        />
      )}
    </HStack>
  );
}
