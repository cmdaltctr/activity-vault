// The Weekly Reports tab: Garmin Connect's weekly training reports, newest week first.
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
import { useWeeklyReports } from '../hooks/use-training-fitness';
import { type WeeklyTableRow, weeklyRows } from '../lib/library';

const numeric = (
  key: keyof WeeklyTableRow & string,
  header: string,
  width: number,
): ResizableColumnSpec<WeeklyTableRow> => ({
  key,
  header,
  align: 'end',
  defaultWidth: width,
  minWidth: 72,
  renderCell: (row) => <Text hasTabularNumbers>{String(row[key])}</Text>,
});

const COLUMNS: readonly ResizableColumnSpec<WeeklyTableRow>[] = [
  {
    key: 'week',
    header: 'Week',
    defaultWidth: 230,
    minWidth: 120,
    renderCell: (row) => <Text hasTabularNumbers>{row.week}</Text>,
  },
  numeric('activities', 'Activities', 100),
  numeric('distance', 'Distance', 110),
  numeric('duration', 'Time', 100),
  numeric('calories', 'Calories', 120),
];

export function WeeklyReportsTab({ profileId }: { profileId: string }) {
  const query = useWeeklyReports(profileId);
  const rows = useMemo(() => weeklyRows(query.data ?? []), [query.data]);
  const { columns, plugin, cardWidth } = useResizableTable('training-weekly', COLUMNS);
  if (query.error !== null) {
    return <Banner status="error" collapsible={false} title={query.error.message} />;
  }
  return (
    <Card padding={0} elevation="low" width={cardWidth} maxWidth="100%">
      <Table<WeeklyTableRow>
        data={rows}
        columns={columns}
        idKey="id"
        density="compact"
        dividers="rows"
        textOverflow="truncate"
        plugins={{ columnResize: plugin }}
        emptyState={
          <EmptyState
            title="No weekly reports yet"
            description="Weekly reports come from DI-Connect-Fitness in a Garmin Connect export."
            isCompact
          />
        }
      />
    </Card>
  );
}
