// The activity list table. A multisport group is a tree row from Astryx's tree plugin: its
// chevron is a real button named "Expand Triathlon on <date>" with `aria-expanded`, a click
// anywhere on the row also toggles it, and its legs are child rows (add-multisport-activities
// D9). Groups start collapsed; the open ones are kept by the caller, so they stay open after
// a leg's page and Back.
import { Badge } from '@astryxdesign/core/Badge';
import { Card } from '@astryxdesign/core/Card';
import { HStack } from '@astryxdesign/core/Layout';
import { Link } from '@astryxdesign/core/Link';
import { Table, useTableTreeData, useTableTreeState } from '@astryxdesign/core/Table';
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
  /** Table keys of the open multisport groups. */
  expandedGroups: ReadonlySet<string>;
  onExpandedGroupsChange: (keys: ReadonlySet<string>) => void;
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
      // row also opens from the keyboard. A group has no page: its chevron expands it.
      renderCell: (row) => {
        const { id } = row;
        if (id === null) return <Text>{row.date}</Text>;
        return (
          <Link
            label={`Open ${row.sport.name} on ${row.date}`}
            onClick={() => {
              onOpen(id);
            }}
          >
            {row.date}
          </Link>
        );
      },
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
      renderCell: (row) =>
        row.multisport === null ? (
          <Badge label={row.sport.name} variant={row.sport.badge} />
        ) : (
          // A lone leg of a multisport file: its sport, then the race it belongs to.
          <HStack gap={1} vAlign="center">
            <Badge label={row.sport.name} variant={row.sport.badge} />
            <Badge label={row.multisport} variant="neutral" />
          </HStack>
        ),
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
export function ActivityTable({
  rows,
  onOpen,
  expandedGroups,
  onExpandedGroupsChange,
}: ActivityTableProps) {
  const specs = useMemo(() => buildColumns(onOpen), [onOpen]);
  const { columns, plugin, cardWidth } = useResizableTable('activities', specs);
  const { visibleData, treeConfig } = useTableTreeState({
    data: rows,
    idKey: 'key',
    expandedIds: expandedGroups,
    onExpandedIdsChange: onExpandedGroupsChange,
  });
  const tree = useTableTreeData({
    ...treeConfig,
    getRowLabel: (row) => `${row.sport.name} on ${row.date}`,
    hasRowClickExpansion: true,
  });

  return (
    <Card padding={0} elevation="low" width={cardWidth} maxWidth="100%">
      <Table<ListRow>
        data={visibleData}
        columns={columns}
        idKey="key"
        density="balanced"
        hasHover
        textOverflow="truncate"
        plugins={{ tree, columnResize: plugin }}
      />
    </Card>
  );
}
