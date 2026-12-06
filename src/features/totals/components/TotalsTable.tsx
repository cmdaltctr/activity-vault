// Totals per sport, one row each, numbers in tabular figures (spec activity-totals and
// spec appearance, "Readable numbers").
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Table, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';

import type { TotalsRow } from '../lib/rows';
import type { TotalsView } from '../lib/period';

const numeric = (key: keyof TotalsRow & string, header: string): TableColumn<TotalsRow> => ({
  key,
  header,
  align: 'end',
  renderCell: (row) => <Text hasTabularNumbers>{row[key]}</Text>,
});

const COLUMNS: TableColumn<TotalsRow>[] = [
  { key: 'sport', header: 'Sport' },
  numeric('count', 'Activities'),
  numeric('distance', 'Distance'),
  numeric('movingTime', 'Moving time'),
  numeric('ascent', 'Ascent'),
];

export function TotalsTable({ rows, view }: { rows: TotalsRow[]; view: TotalsView }) {
  return (
    <Table<TotalsRow>
      data={rows}
      columns={COLUMNS}
      idKey="id"
      density="compact"
      dividers="rows"
      emptyState={<EmptyState title={`No activities this ${view}`} isCompact />}
    />
  );
}
