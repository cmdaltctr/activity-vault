// Totals per sport, one row each, numbers in tabular figures (spec activity-totals and
// spec appearance, "Readable numbers").
import { Badge } from '@astryxdesign/core/Badge';
import { Card } from '@astryxdesign/core/Card';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Table } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';

import {
  useResizableTable,
  type ResizableColumnSpec,
} from '../../../shared/lib/use-resizable-table';
import type { TotalsView } from '../lib/period';
import type { TotalsRow } from '../lib/rows';

const numeric = (
  key: keyof TotalsRow & string,
  header: string,
  defaultWidth: number,
  minWidth: number,
): ResizableColumnSpec<TotalsRow> => ({
  key,
  header,
  align: 'end',
  defaultWidth,
  minWidth,
  renderCell: (row) => <Text hasTabularNumbers>{row[key]}</Text>,
});

const COLUMNS: readonly ResizableColumnSpec<TotalsRow>[] = [
  {
    key: 'sport',
    header: 'Sport',
    defaultWidth: 180,
    minWidth: 96,
    renderCell: (row) => <Badge label={row.sport} variant={row.badge} />,
  },
  numeric('count', 'Activities', 96, 72),
  numeric('distance', 'Distance', 112, 76),
  numeric('movingTime', 'Moving time', 124, 84),
  numeric('ascent', 'Ascent', 96, 72),
];

export function TotalsTable({ rows, view }: { rows: TotalsRow[]; view: TotalsView }) {
  const { columns, plugin, cardWidth } = useResizableTable('totals', COLUMNS);

  return (
    <Card padding={0} elevation="low" width={cardWidth} maxWidth="100%">
      <Table<TotalsRow>
        data={rows}
        columns={columns}
        idKey="id"
        density="compact"
        dividers="rows"
        textOverflow="truncate"
        plugins={{ columnResize: plugin }}
        emptyState={
          <EmptyState
            title={view === 'all' ? 'No activities yet' : `No activities this ${view}`}
            isCompact
          />
        }
      />
    </Card>
  );
}
