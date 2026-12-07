// Totals per sport, one row each, numbers in tabular figures (spec activity-totals and
// spec appearance, "Readable numbers").
import { Badge } from '@astryxdesign/core/Badge';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Table, pixel, proportional, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';

import type { TotalsView } from '../lib/period';
import type { TotalsRow } from '../lib/rows';

const numeric = (
  key: keyof TotalsRow & string,
  header: string,
  width: number,
): TableColumn<TotalsRow> => ({
  key,
  header,
  align: 'end',
  width: pixel(width),
  renderCell: (row) => <Text hasTabularNumbers>{row[key]}</Text>,
});

const COLUMNS: TableColumn<TotalsRow>[] = [
  {
    key: 'sport',
    header: 'Sport',
    width: proportional(2),
    renderCell: (row) => <Badge label={row.sport} variant={row.badge} />,
  },
  numeric('count', 'Activities', 88),
  numeric('distance', 'Distance', 96),
  numeric('movingTime', 'Moving time', 108),
  numeric('ascent', 'Ascent', 88),
];

export function TotalsTable({ rows, view }: { rows: TotalsRow[]; view: TotalsView }) {
  return (
    <Table<TotalsRow>
      data={rows}
      columns={COLUMNS}
      idKey="id"
      density="compact"
      dividers="rows"
      emptyState={
        <EmptyState
          title={view === 'all' ? 'No activities yet' : `No activities this ${view}`}
          isCompact
        />
      }
    />
  );
}
