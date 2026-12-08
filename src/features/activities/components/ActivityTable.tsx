import { Badge } from '@astryxdesign/core/Badge';
import { Card } from '@astryxdesign/core/Card';
import { Link } from '@astryxdesign/core/Link';
import { Table } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { useMemo } from 'react';

import {
  useResizableTable,
  type ResizableColumnSpec,
} from '../../../shared/lib/use-resizable-table';
import type { ListRow } from '../lib/rows';

interface ActivityTableProps {
  rows: ListRow[];
  onOpen: (activityId: number) => void;
}

/** A right-aligned number that lines up with the rows above and below it. */
function Figure({
  children,
  weight,
  color,
}: {
  children: string;
  weight?: 'semibold';
  color?: 'secondary';
}) {
  return (
    <Text
      hasTabularNumbers
      {...(weight === undefined ? {} : { weight })}
      {...(color === undefined ? {} : { color })}
    >
      {children}
    </Text>
  );
}

function buildColumns(onOpen: (activityId: number) => void): ResizableColumnSpec<ListRow>[] {
  return [
    {
      key: 'date',
      header: 'Date',
      defaultWidth: 136,
      minWidth: 88,
      // Table has no row click. The date is a button that opens the activity, so the
      // row also opens from the keyboard.
      renderCell: (row) => (
        <Link
          label={`Open ${row.sport.name} on ${row.date}`}
          onClick={() => {
            onOpen(row.id);
          }}
        >
          {row.date}
        </Link>
      ),
    },
    {
      key: 'time',
      header: 'Start',
      defaultWidth: 84,
      minWidth: 64,
      renderCell: (row) => <Figure color="secondary">{row.time}</Figure>,
    },
    {
      key: 'sport',
      header: 'Sport',
      defaultWidth: 180,
      minWidth: 96,
      renderCell: (row) => <Badge label={row.sport.name} variant={row.sport.badge} />,
    },
    {
      key: 'distance',
      header: 'Distance',
      defaultWidth: 112,
      minWidth: 76,
      align: 'end',
      renderCell: (row) => <Figure weight="semibold">{row.distance}</Figure>,
    },
    {
      key: 'duration',
      header: 'Duration',
      defaultWidth: 104,
      minWidth: 76,
      align: 'end',
      renderCell: (row) => <Figure>{row.duration}</Figure>,
    },
    {
      key: 'heartRate',
      header: 'Avg HR',
      defaultWidth: 104,
      minWidth: 76,
      align: 'end',
      renderCell: (row) => <Figure color="secondary">{row.heartRate}</Figure>,
    },
  ];
}

/** The activity list, newest first as vault-core returns it. */
export function ActivityTable({ rows, onOpen }: ActivityTableProps) {
  const specs = useMemo(() => buildColumns(onOpen), [onOpen]);
  const { columns, plugin, cardWidth } = useResizableTable('activities', specs);

  return (
    <Card padding={0} elevation="low" width={cardWidth} maxWidth="100%">
      <Table<ListRow>
        data={rows}
        columns={columns}
        idKey="id"
        density="balanced"
        hasHover
        textOverflow="truncate"
        plugins={{ columnResize: plugin }}
      />
    </Card>
  );
}
