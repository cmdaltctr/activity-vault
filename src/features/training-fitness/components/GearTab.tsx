// The Gear tab: every shoe, bike and other item from Garmin Connect.
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Card } from '@astryxdesign/core/Card';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { VStack } from '@astryxdesign/core/Layout';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Table } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { useMemo, useState } from 'react';

import {
  type ResizableColumnSpec,
  useResizableTable,
} from '../../../shared/lib/use-resizable-table';
import { useGear } from '../hooks/use-training-fitness';
import { DASH } from '../../../shared/lib/units';
import { type GearFilter, type GearTableRow, filterGear, gearRows } from '../lib/library';

const plain = (key: keyof GearTableRow & string, header: string, width: number) => ({
  key,
  header,
  defaultWidth: width,
  minWidth: 72,
  renderCell: (row: GearTableRow) => <Text>{String(row[key])}</Text>,
});

const numeric = (key: keyof GearTableRow & string, header: string, width: number) => ({
  ...plain(key, header, width),
  align: 'end' as const,
  renderCell: (row: GearTableRow) => <Text hasTabularNumbers>{String(row[key])}</Text>,
});

const COLUMNS: readonly ResizableColumnSpec<GearTableRow>[] = [
  plain('name', 'Name', 200),
  plain('type', 'Type', 110),
  plain('makeModel', 'Make and model', 180),
  {
    key: 'retired',
    header: 'Status',
    defaultWidth: 110,
    minWidth: 80,
    renderCell: (row) => (
      <Badge
        label={row.retired ? 'Retired' : 'Active'}
        variant={row.retired ? 'neutral' : 'green'}
      />
    ),
  },
  numeric('since', 'Since', 120),
  numeric('until', 'Until', 120),
  numeric('distance', 'Distance', 110),
  numeric('limit', 'Limit', 110),
  {
    key: 'progress',
    header: 'Toward limit',
    defaultWidth: 160,
    minWidth: 100,
    renderCell: (row) => <LimitProgress row={row} />,
  },
  numeric('activities', 'Activities', 100),
];

const FILTERS: readonly { value: GearFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'retired', label: 'Retired' },
];

function LimitProgress({ row }: { row: GearTableRow }) {
  if (row.progress === null) return <Text>{DASH}</Text>;
  const percent = Math.round(row.progress * 100);
  return (
    <ProgressBar
      label={`${row.name}: ${String(percent)}% of the distance limit`}
      isLabelHidden
      value={Math.min(percent, 100)}
      hasValueLabel
      formatValueLabel={() => `${String(percent)}%`}
      variant={percent >= 100 ? 'warning' : 'accent'}
    />
  );
}

export function GearTab({ profileId }: { profileId: string }) {
  const query = useGear(profileId);
  const [filter, setFilter] = useState<GearFilter>('all');
  const allRows = useMemo(() => gearRows(query.data ?? []), [query.data]);
  const rows = useMemo(() => filterGear(allRows, filter), [allRows, filter]);
  const { columns, plugin, cardWidth } = useResizableTable('training-gear', COLUMNS);
  if (query.error !== null) {
    return <Banner status="error" collapsible={false} title={query.error.message} />;
  }
  return (
    <VStack gap={4} hAlign="start">
      <SegmentedControl
        label="Gear status"
        size="sm"
        value={filter}
        onChange={(value) => {
          const next = FILTERS.find((f) => f.value === value);
          if (next !== undefined) setFilter(next.value);
        }}
      >
        {FILTERS.map((f) => (
          <SegmentedControlItem key={f.value} value={f.value} label={f.label} />
        ))}
      </SegmentedControl>
      <Card padding={0} elevation="low" width={cardWidth} maxWidth="100%">
        <Table<GearTableRow>
          data={rows}
          columns={columns}
          idKey="id"
          density="compact"
          dividers="rows"
          textOverflow="truncate"
          plugins={{ columnResize: plugin }}
          emptyState={
            <EmptyState
              title="No gear yet"
              description="Gear comes from DI-Connect-Fitness in a Garmin Connect export."
              isCompact
            />
          }
        />
      </Card>
    </VStack>
  );
}
