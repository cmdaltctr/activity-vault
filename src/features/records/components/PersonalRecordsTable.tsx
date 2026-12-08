// Personal records table rendered with Astryx Table (ADR-014).
import { Card } from '@astryxdesign/core/Card';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { HStack } from '@astryxdesign/core/Layout';
import { Link } from '@astryxdesign/core/Link';
import { Table } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { useMemo } from 'react';

import type { PersonalRecordRow } from '../../../ipc/bindings/PersonalRecordRow';
import type { RecordSportGroup } from '../../../ipc/bindings/RecordSportGroup';
import {
  useResizableTable,
  type ResizableColumnSpec,
} from '../../../shared/lib/use-resizable-table';
import {
  activityLabel,
  formatRecordDate,
  formatRecordPaceOrSpeed,
  formatRecordValue,
  paceColumnHeader,
  sportGroupColor,
} from '../lib/format';
import { SportIcon } from './SportIcons';

interface PersonalRecordsTableProps {
  sportGroup: RecordSportGroup;
  rows: PersonalRecordRow[];
  onOpenActivity: (activityId: number) => void;
}

function buildColumns(
  sportGroup: RecordSportGroup,
  onOpenActivity: (activityId: number) => void,
): ResizableColumnSpec<PersonalRecordRow>[] {
  const iconColor = sportGroupColor(sportGroup);
  const paceHeader = paceColumnHeader(sportGroup);

  const columns: ResizableColumnSpec<PersonalRecordRow>[] = [
    {
      key: 'category',
      header: 'Category',
      defaultWidth: 216,
      minWidth: 112,
      renderCell: (row) => {
        const achieved = row.value !== null;
        return (
          <HStack gap={2} vAlign="center">
            <SportIcon group={sportGroup} color={achieved ? iconColor : 'tertiary'} />
            <Text
              weight={achieved ? 'medium' : 'normal'}
              color={achieved ? 'primary' : 'secondary'}
            >
              {row.label}
            </Text>
          </HStack>
        );
      },
    },
    {
      key: 'record',
      header: 'Record',
      defaultWidth: 132,
      minWidth: 84,
      align: 'end',
      renderCell: (row) => {
        const formatted = formatRecordValue(row);
        if (formatted === '') return null;
        return (
          <Text weight="bold" hasTabularNumbers>
            {formatted}
          </Text>
        );
      },
    },
  ];

  if (paceHeader !== null) {
    columns.push({
      key: 'paceSpeed',
      header: paceHeader,
      defaultWidth: 116,
      minWidth: 80,
      align: 'end',
      renderCell: (row) => {
        const formatted = formatRecordPaceOrSpeed(sportGroup, row.paceSpeedMps);
        if (formatted === '') return null;
        return (
          <Text color="secondary" hasTabularNumbers>
            {formatted}
          </Text>
        );
      },
    });
  }

  columns.push(
    {
      key: 'activity',
      header: 'Activity',
      defaultWidth: 160,
      minWidth: 92,
      renderCell: (row) => {
        const label = activityLabel(row, sportGroup);
        if (label === '') return null;
        const { activityId } = row;
        if (activityId === null) {
          return <Text color="secondary">{label}</Text>;
        }
        return (
          <Link
            label={`Open ${label} activity for ${row.label}`}
            onClick={() => {
              onOpenActivity(activityId);
            }}
          >
            {label}
          </Link>
        );
      },
    },
    {
      key: 'date',
      header: 'Date',
      defaultWidth: 128,
      minWidth: 88,
      align: 'end',
      renderCell: (row) => {
        const formatted = formatRecordDate(row.localDate);
        if (formatted === '') return null;
        return (
          <Text color="secondary" hasTabularNumbers>
            {formatted}
          </Text>
        );
      },
    },
  );

  return columns;
}

/** Canonical personal records table for one sport group. */
export function PersonalRecordsTable({
  sportGroup,
  rows,
  onOpenActivity,
}: PersonalRecordsTableProps) {
  const specs = useMemo(
    () => buildColumns(sportGroup, onOpenActivity),
    [sportGroup, onOpenActivity],
  );
  const { columns, plugin, cardWidth } = useResizableTable('records', specs);

  return (
    <Card padding={0} elevation="low" width={cardWidth} maxWidth="100%">
      <Table<PersonalRecordRow>
        data={rows}
        columns={columns}
        idKey="category"
        density="balanced"
        hasHover
        textOverflow="truncate"
        plugins={{ columnResize: plugin }}
        emptyState={
          <EmptyState
            title="No achieved records"
            description="No personal records match the current filter in this time period."
            isCompact
          />
        }
      />
    </Card>
  );
}
