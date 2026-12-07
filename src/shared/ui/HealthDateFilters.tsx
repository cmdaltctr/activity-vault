// Shared range segmented control and Year + Dates picker controls for Heart Rate and Steps pages.
import { DateRangeInput } from '@astryxdesign/core/DateRangeInput';
import { HStack } from '@astryxdesign/core/Layout';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Selector } from '@astryxdesign/core/Selector';

import type { HealthRange } from '../../ipc/bindings/HealthRange';
import {
  ALL_HEALTH_YEARS,
  isHealthRange,
  type HealthDateState,
} from '../lib/use-health-date-state';

interface HealthRangeSwitchProps {
  label: string;
  range: HealthRange;
  onSelect: (range: HealthRange) => void;
}

/** Shared `1 Day | 7 Days | 4 Weeks | 1 Year | All` segmented control. */
export function HealthRangeSwitch({ label, range, onSelect }: HealthRangeSwitchProps) {
  return (
    <SegmentedControl
      label={label}
      size="sm"
      value={range === 'custom' ? '' : range}
      onChange={(value) => {
        if (isHealthRange(value)) onSelect(value);
      }}
    >
      <SegmentedControlItem value="day1" label="1 Day" />
      <SegmentedControlItem value="days7" label="7 Days" />
      <SegmentedControlItem value="weeks4" label="4 Weeks" />
      <SegmentedControlItem value="year1" label="1 Year" />
      <SegmentedControlItem value="all" label="All" />
    </SegmentedControl>
  );
}

interface HealthDateFiltersProps {
  availableYears: readonly number[];
  dateState: HealthDateState;
}

/** Shared `Year` (`All years`) and `Dates` (`Select date range`) pickers. */
export function HealthDateFilters({ availableYears, dateState }: HealthDateFiltersProps) {
  const years = [...availableYears].sort((a, b) => b - a);
  const yearOptions = [
    { value: ALL_HEALTH_YEARS, label: 'All years' },
    ...years.map((year) => ({ value: String(year), label: String(year) })),
  ];

  return (
    <HStack gap={3} vAlign="end" wrap="wrap">
      <Selector
        label="Year"
        size="sm"
        options={yearOptions}
        value={dateState.selectedYear === null ? ALL_HEALTH_YEARS : String(dateState.selectedYear)}
        onChange={dateState.selectYear}
      />
      <DateRangeInput
        label="Dates"
        size="sm"
        value={dateState.dateRange}
        onChange={dateState.selectDateRange}
        weekStartsOn="mon"
        hasClear
      />
    </HStack>
  );
}
