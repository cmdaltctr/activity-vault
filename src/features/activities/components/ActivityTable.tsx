import { Badge } from '@astryxdesign/core/Badge';
import { Link } from '@astryxdesign/core/Link';
import { Table, pixel, proportional, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';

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

function columns(onOpen: (activityId: number) => void): TableColumn<ListRow>[] {
  return [
    {
      key: 'date',
      header: 'Date',
      width: proportional(2),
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
      width: pixel(80),
      renderCell: (row) => <Figure color="secondary">{row.time}</Figure>,
    },
    {
      key: 'sport',
      header: 'Sport',
      width: proportional(2),
      renderCell: (row) => <Badge label={row.sport.name} variant={row.sport.badge} />,
    },
    {
      key: 'distance',
      header: 'Distance',
      width: pixel(110),
      align: 'end',
      renderCell: (row) => <Figure weight="semibold">{row.distance}</Figure>,
    },
    {
      key: 'duration',
      header: 'Duration',
      width: pixel(100),
      align: 'end',
      renderCell: (row) => <Figure>{row.duration}</Figure>,
    },
    {
      key: 'heartRate',
      header: 'Avg HR',
      width: pixel(100),
      align: 'end',
      renderCell: (row) => <Figure color="secondary">{row.heartRate}</Figure>,
    },
  ];
}

/** The activity list, newest first as vault-core returns it. */
export function ActivityTable({ rows, onOpen }: ActivityTableProps) {
  return (
    <Table<ListRow>
      data={rows}
      columns={columns(onOpen)}
      idKey="id"
      density="balanced"
      hasHover
      textOverflow="truncate"
    />
  );
}
