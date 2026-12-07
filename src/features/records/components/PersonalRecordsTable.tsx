// Personal records table rendered with Astryx Table (ADR-014).
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { HStack } from '@astryxdesign/core/Layout';
import { Link } from '@astryxdesign/core/Link';
import { Table, pixel, proportional, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';

import type { PersonalRecordRow } from '../../../ipc/bindings/PersonalRecordRow';
import type { RecordSportGroup } from '../../../ipc/bindings/RecordSportGroup';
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
): TableColumn<PersonalRecordRow>[] {
  const iconColor = sportGroupColor(sportGroup);
  const paceHeader = paceColumnHeader(sportGroup);

  const columns: TableColumn<PersonalRecordRow>[] = [
    {
      key: 'category',
      header: 'Category',
      width: proportional(3),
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
      width: pixel(140),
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
      width: pixel(130),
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
      width: proportional(2),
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
      width: pixel(130),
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
  return (
    <Table<PersonalRecordRow>
      data={rows}
      columns={buildColumns(sportGroup, onOpenActivity)}
      idKey="category"
      density="balanced"
      hasHover
      textOverflow="truncate"
      emptyState={
        <EmptyState
          title="No achieved records"
          description="No personal records match the current filter in this time period."
          isCompact
        />
      }
    />
  );
}
