// Month or year switch, the period title, and previous and next (spec activity-totals,
// "Month and year navigation").
import { Button } from '@astryxdesign/core/Button';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';

import { periodTitle, type PeriodState, type TotalsView } from '../lib/period';

interface PeriodBarProps {
  state: PeriodState;
  canNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  onView: (view: TotalsView) => void;
}

export function PeriodBar({ state, canNext, onPrevious, onNext, onView }: PeriodBarProps) {
  const unit = state.view === 'year' ? 'year' : 'month';
  return (
    <HStack hAlign="between" vAlign="center" gap={4} wrap="wrap">
      <Heading level={3} accessibilityLevel={2}>
        {periodTitle(state)}
      </Heading>
      <HStack gap={2} vAlign="center">
        <SegmentedControl
          label="Totals period"
          value={state.view}
          onChange={(value) => {
            onView(value === 'year' ? 'year' : 'month');
          }}
        >
          <SegmentedControlItem value="month" label="Month" />
          <SegmentedControlItem value="year" label="Year" />
        </SegmentedControl>
        <Button label={`Previous ${unit}`} onClick={onPrevious} />
        <Button
          label={`Next ${unit}`}
          onClick={onNext}
          isDisabled={!canNext}
          {...(canNext ? {} : { tooltip: `This is the current ${unit}.` })}
        />
      </HStack>
    </HStack>
  );
}
