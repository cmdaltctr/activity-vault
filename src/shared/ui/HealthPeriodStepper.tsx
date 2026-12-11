// Previous and next period buttons, the shown date range and an optional Today jump, shared
// by the health pages (Heart Rate, Sleep, Training & Fitness). Hidden buttons for a range
// that cannot step (All, custom dates).
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import { rangeStepUnit } from '../lib/health-range';
import type { HealthDateState } from '../lib/use-health-date-state';

interface HealthPeriodStepperProps {
  dateState: HealthDateState;
  dateLabel: string;
  canNext: boolean;
  /** Show "Today" when a later period exists. */
  hasToday?: boolean;
}

export function HealthPeriodStepper({
  dateState,
  dateLabel,
  canNext,
  hasToday = true,
}: HealthPeriodStepperProps) {
  const unit = rangeStepUnit(dateState.range);
  const steppable = dateState.isSteppable;
  return (
    <HStack vAlign="center" gap={2} wrap="wrap">
      {steppable && (
        <>
          <Button
            label={`Previous ${unit}`}
            variant="ghost"
            isIconOnly
            size="sm"
            icon={<Icon icon="chevronLeft" size="sm" />}
            onClick={dateState.stepBackward}
          />
          <Button
            label={`Next ${unit}`}
            variant="ghost"
            isIconOnly
            size="sm"
            icon={<Icon icon="chevronRight" size="sm" />}
            onClick={dateState.stepForward}
            isDisabled={!canNext}
            {...(canNext ? {} : { tooltip: 'Already showing the latest period.' })}
          />
        </>
      )}
      <Text weight="semibold" hasTabularNumbers>
        {dateLabel}
      </Text>
      {hasToday && steppable && canNext && (
        <Button label="Today" variant="ghost" size="sm" onClick={dateState.resetToToday} />
      )}
    </HStack>
  );
}
