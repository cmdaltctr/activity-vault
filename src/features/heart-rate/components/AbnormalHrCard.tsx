// "Abnormal Heart Rate Events" card: the Garmin Connect alerts in the shown window, newest
// first. The page renders it only when there is at least one alert (task 2.4).
import { Card } from '@astryxdesign/core/Card';
import { VStack } from '@astryxdesign/core/Layout';
import { Table } from '@astryxdesign/core/Table';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useMemo } from 'react';

import type { AbnormalHrEventRow } from '../../../ipc/bindings/AbnormalHrEventRow';
import {
  type ResizableColumnSpec,
  useResizableTable,
} from '../../../shared/lib/use-resizable-table';
import { type AbnormalEventRow, abnormalEventRows } from '../lib/abnormal';

function column(
  key: keyof AbnormalEventRow & string,
  header: string,
  defaultWidth: number,
): ResizableColumnSpec<AbnormalEventRow> {
  return {
    key,
    header,
    defaultWidth,
    minWidth: 72,
    align: key === 'date' ? 'start' : 'end',
    renderCell: (row) => <Text hasTabularNumbers>{String(row[key])}</Text>,
  };
}

const SPECS = [
  column('date', 'Date', 140),
  column('time', 'Time', 96),
  column('hr', 'Heart Rate', 120),
  column('threshold', 'Alert Threshold', 140),
];

interface AbnormalHrCardProps {
  events: readonly AbnormalHrEventRow[];
}

export function AbnormalHrCard({ events }: AbnormalHrCardProps) {
  const rows = useMemo(() => abnormalEventRows(events), [events]);
  const { columns, plugin, cardWidth } = useResizableTable('abnormal-hr', SPECS);
  return (
    <Card elevation="low" padding={5} width={cardWidth} maxWidth="100%">
      <VStack gap={3}>
        <Heading level={2}>Abnormal Heart Rate Events</Heading>
        <Text type="supporting" color="secondary">
          Alerts your watch raised when your heart rate stayed above the alert threshold while you
          were inactive. Times use this Mac&apos;s time zone.
        </Text>
        <Table<AbnormalEventRow>
          data={rows}
          columns={columns}
          idKey="key"
          density="balanced"
          textOverflow="truncate"
          plugins={{ columnResize: plugin }}
        />
      </VStack>
    </Card>
  );
}
