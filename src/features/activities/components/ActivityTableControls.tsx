// Sort, rows-per-page (default 10, increments of 5 or custom), and pagination controls.
import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/Layout';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';

import type { ActivityList } from '../hooks/useActivityList';
import {
  CUSTOM_PAGE_SIZE,
  MAX_PAGE_SIZE,
  PAGE_SIZE_OPTIONS,
  SORT_OPTIONS,
} from '../lib/sort-and-page';

interface ActivityControlsProps {
  list: ActivityList;
}

function directionLabel(field: ActivityList['sort']['field'], direction: 'asc' | 'desc'): string {
  if (field === 'date') return direction === 'desc' ? 'Newest first' : 'Oldest first';
  if (field === 'sport') return direction === 'asc' ? 'A to Z' : 'Z to A';
  return direction === 'desc' ? 'High to low' : 'Low to high';
}

export function ActivitySortAndSizeBar({ list }: ActivityControlsProps) {
  return (
    <HStack gap={3} vAlign="end" wrap="wrap">
      <Selector
        label="Sort by"
        options={SORT_OPTIONS}
        value={list.sort.field}
        onChange={list.setSortField}
      />
      <Button
        label={directionLabel(list.sort.field, list.sort.direction)}
        size="sm"
        variant="secondary"
        onClick={list.toggleSortDirection}
      />
      <Selector
        label="Show"
        options={PAGE_SIZE_OPTIONS}
        value={list.pageSizeMode}
        onChange={list.setPageSizeMode}
      />
      {list.pageSizeMode === CUSTOM_PAGE_SIZE && (
        <NumberInput
          label="Rows per page"
          value={list.customPageSize}
          min={1}
          max={MAX_PAGE_SIZE}
          step={5}
          isIntegerOnly
          width={120}
          onChange={list.setCustomPageSize}
        />
      )}
    </HStack>
  );
}

export function ActivityPaginationBar({ list }: ActivityControlsProps) {
  if (list.totalCount === 0) return null;
  return (
    <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
      <Text type="supporting" color="secondary" hasTabularNumbers>
        {`Showing ${String(list.start)} to ${String(list.end)} of ${list.totalCount.toLocaleString('en-GB')}`}
      </Text>
      {list.totalPages > 1 && (
        <HStack gap={2} vAlign="center">
          <Button
            label="Previous"
            size="sm"
            isDisabled={list.page <= 1}
            onClick={() => {
              list.setPage(list.page - 1);
            }}
          />
          <Text type="supporting" color="secondary" hasTabularNumbers>
            {`Page ${String(list.page)} of ${String(list.totalPages)}`}
          </Text>
          <Button
            label="Next"
            size="sm"
            isDisabled={list.page >= list.totalPages}
            onClick={() => {
              list.setPage(list.page + 1);
            }}
          />
        </HStack>
      )}
    </HStack>
  );
}
