import { Button } from '@astryxdesign/core/Button';
import { DateRangeInput } from '@astryxdesign/core/DateRangeInput';
import { HStack } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';

import type { ActivityList } from '../hooks/useActivityList';
import { ALL } from '../lib/filters';

interface ActivityFiltersProps {
  list: ActivityList;
}

/** Sport, year and date range filters for the activity list (spec activity-list). */
export function ActivityFilters({ list }: ActivityFiltersProps) {
  const { filters } = list;
  return (
    <HStack gap={3} vAlign="end" wrap="wrap">
      <Selector
        label="Sport"
        options={list.sportOptions}
        value={filters.sport ?? ALL}
        onChange={list.setSport}
      />
      <Selector
        label="Year"
        options={list.yearOptions}
        value={filters.year === null ? ALL : String(filters.year)}
        onChange={list.setYear}
      />
      <DateRangeInput
        label="Dates"
        value={filters.range}
        onChange={list.setRange}
        weekStartsOn="mon"
        hasClear
      />
      {list.isFiltered && (
        <Button label="Clear filters" variant="ghost" onClick={list.clearFilters} />
      )}
    </HStack>
  );
}
