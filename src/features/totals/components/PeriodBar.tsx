// Month or year switch, the period title, and previous and next (spec activity-totals,
// "Month and year navigation").
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack } from '@astryxdesign/core/Layout';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Text } from '@astryxdesign/core/Text';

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
    <HStack gap={3} vAlign="center" wrap="wrap">
      <SegmentedControl
        label="Overview period"
        size="sm"
        value={state.view}
        onChange={(value) => {
          onView(value === 'year' || value === 'all' ? value : 'month');
        }}
      >
        <SegmentedControlItem value="month" label="Month" />
        <SegmentedControlItem value="year" label="Year" />
        <SegmentedControlItem value="all" label="All time" />
      </SegmentedControl>
      {state.view !== 'all' && (
        <HStack gap={2} vAlign="center">
          <Button
            label={`Previous ${unit}`}
            isIconOnly
            size="sm"
            icon={<Icon icon="chevronLeft" size="sm" />}
            onClick={onPrevious}
          />
          <Text weight="semibold" hasTabularNumbers>
            {periodTitle(state)}
          </Text>
          <Button
            label={`Next ${unit}`}
            isIconOnly
            size="sm"
            icon={<Icon icon="chevronRight" size="sm" />}
            onClick={onNext}
            isDisabled={!canNext}
            {...(canNext ? {} : { tooltip: `This is the current ${unit}.` })}
          />
        </HStack>
      )}
    </HStack>
  );
}
