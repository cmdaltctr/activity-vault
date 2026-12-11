// Sleep page controls: step back and forward, the date range readout, Today, and the
// 1 Day / 7 Days / 4 Weeks / 1 Year switch.
import { HStack } from '@astryxdesign/core/Layout';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';

import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import type { HealthDateState } from '../../../shared/lib/use-health-date-state';
import { HealthPeriodStepper } from '../../../shared/ui/HealthPeriodStepper';

const PRESETS: readonly { value: HealthRange; label: string }[] = [
  { value: 'day1', label: '1 Day' },
  { value: 'days7', label: '7 Days' },
  { value: 'weeks4', label: '4 Weeks' },
  { value: 'year1', label: '1 Year' },
];

interface SleepControlsProps {
  dateState: HealthDateState;
  dateLabel: string;
  canNext: boolean;
}

export function SleepControls({ dateState, dateLabel, canNext }: SleepControlsProps) {
  return (
    <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
      <HealthPeriodStepper dateState={dateState} dateLabel={dateLabel} canNext={canNext} />
      <SegmentedControl
        label="Sleep range"
        size="sm"
        value={dateState.range}
        onChange={(value) => {
          const preset = PRESETS.find((p) => p.value === value);
          if (preset !== undefined) dateState.selectPreset(preset.value);
        }}
      >
        {PRESETS.map((p) => (
          <SegmentedControlItem key={p.value} value={p.value} label={p.label} />
        ))}
      </SegmentedControl>
    </HStack>
  );
}
