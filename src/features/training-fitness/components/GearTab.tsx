// The Gear tab: every shoe, bike and other item from Garmin Connect.
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Card } from '@astryxdesign/core/Card';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Table } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { useMemo } from 'react';

import {
  type ResizableColumnSpec,
  useResizableTable,
} from '../../../shared/lib/use-resizable-table';
import { useGear } from '../hooks/use-training-fitness';
import { type GearTableRow, gearRows } from '../lib/library';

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
  numeric('activities', 'Activities', 100),
];

export function GearTab({ profileId }: { profileId: string }) {
  const query = useGear(profileId);
  const rows = useMemo(() => gearRows(query.data ?? []), [query.data]);
  const { columns, plugin, cardWidth } = useResizableTable('training-gear', COLUMNS);
  if (query.error !== null) {
    return <Banner status="error" collapsible={false} title={query.error.message} />;
  }
  return (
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
  );
}
