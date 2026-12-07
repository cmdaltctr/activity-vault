// Garmin Connect-style detailed Laps table with sortable lap order and pinned Summary row.
import {
  Table,
  pixel,
  proportional,
  useTableSortable,
  type TableColumn,
  type TableSortState,
} from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { useMemo, useState } from 'react';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import { lapTable, sortLapRows, type LapColumns, type LapRow } from '../lib/laps';

interface LapsTableProps {
  detail: ActivityDetail;
}

type LapSortKey = 'laps';

function metricColumn(key: keyof LapRow, header: string, minWidth: number): TableColumn<LapRow> {
  return {
    key,
    header,
    width: proportional(1, { minWidth }),
    align: 'end',
    renderCell: (row) => (
      <Text hasTabularNumbers {...(row.isSummary ? { weight: 'bold' as const } : {})}>
        {String(row[key])}
      </Text>
    ),
  };
}

function buildColumns(shown: LapColumns): TableColumn<LapRow>[] {
  return [
    {
      key: 'laps',
      header: 'Laps',
      width: pixel(88),
      align: 'start',
      sortable: true,
      renderCell: (row) => (
        <Text hasTabularNumbers {...(row.isSummary ? { weight: 'bold' as const } : {})}>
          {row.laps}
        </Text>
      ),
    },
    metricColumn('time', 'Time', 84),
    metricColumn('cumulativeTime', 'Cumulative Time', 112),
    ...(shown.distance ? [metricColumn('distance', 'Distance', 88)] : []),
    metricColumn('speed', shown.speedHeader, 112),
    metricColumn('avgGap', 'Avg GAP', 104),
    metricColumn('avgHr', 'Avg HR', 72),
    metricColumn('maxHr', 'Max HR', 72),
    metricColumn('ascent', 'Total Ascent', 96),
    metricColumn('descent', 'Total Descent', 104),
    metricColumn('avgPower', 'Avg Power', 88),
    metricColumn('avgCadence', 'Avg Cadence', 100),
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

  const columns = useMemo(() => buildColumns(table.columns), [table.columns]);

  if (table.rows.length === 0) {
    return <Text color="secondary">No laps recorded for this activity.</Text>;
  }

  return (
    <Table<LapRow>
      data={rows}
      columns={columns}
      idKey="id"
      density="compact"
      plugins={{ sort: sortPlugin }}
    />
  );
}
