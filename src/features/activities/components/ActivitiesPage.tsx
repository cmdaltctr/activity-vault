// The activity list page (task 8.1, spec activity-list). Frame from the Astryx `table-page`
// template: Layout with header, then filters and an elevated Table card.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack, Layout, LayoutContent, LayoutHeader, VStack } from '@astryxdesign/core/Layout';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Heading, Text } from '@astryxdesign/core/Text';

import { PulseIcon } from '../../../shared/lib/icons';
import { useActivityList, type ActivityList } from '../hooks/useActivityList';
import { ActivityFilters } from './ActivityFilters';
import { ActivityTable } from './ActivityTable';
import { ActivityPaginationBar, ActivitySortAndSizeBar } from './ActivityTableControls';

interface ActivitiesPageProps {
  profileId: string;
  onOpen: (activityId: number) => void;
  /** Opens the folder or zip import. The empty state offers it when this is set. */
  onImport?: () => void;
  /** Table keys of the open multisport groups, kept by the profile frame across pages. */
  expandedGroups: ReadonlySet<string>;
  onExpandedGroupsChange: (keys: ReadonlySet<string>) => void;
}

type ListBodyProps = Omit<ActivitiesPageProps, 'profileId' | 'onImport'> & {
  list: ActivityList;
  onImport: (() => void) | undefined;
};

function countLabel(count: number): string {
  return `${count.toLocaleString('en-GB')} ${count === 1 ? 'activity' : 'activities'}`;
}

/** The table, or the loading, error or empty state in its place. */
function ListBody({
  list,
  onOpen,
  onImport,
  expandedGroups,
  onExpandedGroupsChange,
}: ListBodyProps) {
  if (list.error !== null) {
    return (
      <Banner status="error" title="Activities could not load" description={list.error.message} />
    );
  }
  if (list.rows === undefined) return <Spinner label="Loading activities" />;
  if (list.rows.length > 0) {
    return (
      <VStack gap={3}>
        <ActivityTable
          rows={list.rows}
          onOpen={onOpen}
          expandedGroups={expandedGroups}
          onExpandedGroupsChange={onExpandedGroupsChange}
        />
        <ActivityPaginationBar list={list} />
      </VStack>
    );
  }
  if (list.isFiltered) {
    return (
      <Card padding={8} elevation="low">
        <EmptyState
          icon={<Icon icon="search" size="lg" color="secondary" />}
          title="No matching activities"
          description="No activity matches the current filters."
          actions={<Button label="Clear filters" onClick={list.clearFilters} />}
        />
      </Card>
    );
  }
  return (
    <Card padding={8} elevation="low">
      <EmptyState
        icon={<Icon icon={PulseIcon} size="lg" color="secondary" />}
        title="No activities yet"
        description="Import a folder or zip of FIT files. A plugged-in watch is detected automatically."
        actions={
          onImport && <Button label="Import folder or zip" variant="primary" onClick={onImport} />
        }
      />
    </Card>
  );
}

export function ActivitiesPage({
  profileId,
  onOpen,
  onImport,
  expandedGroups,
  onExpandedGroupsChange,
}: ActivitiesPageProps) {
  const list = useActivityList(profileId);
  // A new profile shows only the empty state: there is nothing to filter yet.
  const hasFilters = list.isFiltered || list.totalCount > 0;
  return (
    <Layout
      height="fill"
      header={
        <LayoutHeader hasDivider padding={5}>
          <HStack hAlign="between" vAlign="center" gap={4}>
            <Heading level={1}>Activities</Heading>
            {list.totalCount > 0 && (
              <Text type="supporting" color="secondary" hasTabularNumbers>
                {countLabel(list.totalCount)}
              </Text>
            )}
          </HStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={6}>
          <VStack gap={5}>
            {hasFilters && (
              <HStack hAlign="between" vAlign="end" gap={4} wrap="wrap">
                <ActivityFilters list={list} />
                <ActivitySortAndSizeBar list={list} />
              </HStack>
            )}
            <ListBody
              list={list}
              onOpen={onOpen}
              onImport={onImport}
              expandedGroups={expandedGroups}
              onExpandedGroupsChange={onExpandedGroupsChange}
            />
          </VStack>
        </LayoutContent>
      }
    />
  );
}
