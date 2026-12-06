// The laps table (task 8.5, spec activity-detail "Laps"). Renders nothing when the activity
// has no laps, so the page shows no laps section. The rules live in `lib/laps.ts`.
import { Card } from '@astryxdesign/core/Card';
import { VStack } from '@astryxdesign/core/Layout';
import { Table, pixel, proportional, type TableColumn } from '@astryxdesign/core/Table';
import { Heading, Text } from '@astryxdesign/core/Text';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import { lapTable, type LapColumns, type LapRow } from '../lib/laps';

interface LapsTableProps {
  detail: ActivityDetail;
}

/** A right-aligned number column. */
function figure(key: keyof LapRow, header: string): TableColumn<LapRow> {
  return {
    key,
    header,
    width: proportional(1),
    align: 'end',
    renderCell: (row) => <Text hasTabularNumbers>{String(row[key])}</Text>,
  };
}

function columns(shown: LapColumns): TableColumn<LapRow>[] {
  return [
    { ...figure('number', 'Lap'), width: pixel(64), align: 'start' },
    ...(shown.distance ? [figure('distance', 'Distance')] : []),
    figure('duration', 'Duration'),
    ...(shown.speed === null ? [] : [figure('speed', shown.speed)]),
    figure('heartRate', 'Avg HR'),
  ];
}

export function LapsTable({ detail }: LapsTableProps) {
  const table = lapTable(detail);
  if (table.rows.length === 0) return null;
  return (
    <VStack gap={3}>
      <Heading level={2}>Laps</Heading>
      <Card padding={0} elevation="low">
        <Table<LapRow>
          data={table.rows}
          columns={columns(table.columns)}
          idKey="id"
          density="compact"
        />
      </Card>
    </VStack>
  );
}
