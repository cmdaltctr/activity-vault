// Garmin Connect-style detailed Laps table with sortable lap order and pinned Summary row.
import { Table, useTableSortable, type TableSortState } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { useMemo, useState } from 'react';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import {
  useResizableTable,
  type ResizableColumnSpec,
} from '../../../shared/lib/use-resizable-table';
import { lapTable, sortLapRows, type LapColumns, type LapRow } from '../lib/laps';

interface LapsTableProps {
  detail: ActivityDetail;
}

type LapSortKey = 'laps';

function metricColumn(
  key: keyof LapRow,
  header: string,
  defaultWidth: number,
  minWidth: number,
): ResizableColumnSpec<LapRow> {
  return {
    key,
    header,
    defaultWidth,
    minWidth,
    align: 'end',
    renderCell: (row) => (
      <Text hasTabularNumbers {...(row.isSummary ? { weight: 'bold' as const } : {})}>
        {String(row[key])}
      </Text>
    ),
  };
}

function buildColumns(shown: LapColumns): ResizableColumnSpec<LapRow>[] {
  return [
    {
      key: 'laps',
      header: 'Laps',
      defaultWidth: 92,
      minWidth: 68,
      align: 'start',
      sortable: true,
      renderCell: (row) => (
        <Text hasTabularNumbers {...(row.isSummary ? { weight: 'bold' as const } : {})}>
          {row.laps}
        </Text>
      ),
    },
    metricColumn('time', 'Time', 88, 68),
    metricColumn('cumulativeTime', 'Cumulative Time', 132, 84),
    ...(shown.distance ? [metricColumn('distance', 'Distance', 96, 72)] : []),
    metricColumn('speed', shown.speedHeader, 116, 80),
    metricColumn('avgGap', 'Avg GAP', 104, 76),
    metricColumn('avgHr', 'Avg HR', 84, 64),
    metricColumn('maxHr', 'Max HR', 84, 64),
    metricColumn('ascent', 'Total Ascent', 104, 76),
    metricColumn('descent', 'Total Descent', 112, 76),
    metricColumn('avgPower', 'Avg Power', 96, 72),
    metricColumn('avgCadence', 'Avg Cadence', 108, 76),
  ];
}

export function LapsTable({ detail }: LapsTableProps) {
  const [sort, setSort] = useState<TableSortState<LapSortKey>>([
    { sortKey: 'laps', direction: 'ascending' },
  ]);
  const table = useMemo(() => lapTable(detail), [detail]);
  const sortPlugin = useTableSortable<LapRow, LapSortKey>({
    sort,
    onSortChange: setSort,
    allowUnsortedState: false,
  });

  const rows = useMemo(() => {
    const direction = sort[0]?.direction ?? 'ascending';
    return [...sortLapRows(table.rows, direction), table.summary];
  }, [table, sort]);

  const specs = useMemo(() => buildColumns(table.columns), [table.columns]);
  const { columns, plugin: columnResize } = useResizableTable('laps', specs);

  if (table.rows.length === 0) {
    return <Text color="secondary">No laps recorded for this activity.</Text>;
  }

  return (
    <Table<LapRow>
      data={rows}
      columns={columns}
      idKey="id"
      density="compact"
      textOverflow="truncate"
      plugins={{ sort: sortPlugin, columnResize }}
    />
  );
}
