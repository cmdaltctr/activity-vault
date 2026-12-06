// The activity list page (task 8.1, spec activity-list). Frame from the Astryx `table-page`
// template: Layout, LayoutContent with padding 0, then a padded VStack.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Layout, LayoutContent, VStack } from '@astryxdesign/core/Layout';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Heading } from '@astryxdesign/core/Text';

import { useActivityList, type ActivityList } from '../hooks/useActivityList';
import { ActivityFilters } from './ActivityFilters';
import { ActivityTable } from './ActivityTable';

interface ActivitiesPageProps {
  profileId: string;
  onOpen: (activityId: number) => void;
  /** Opens the folder or zip import. The empty state offers it when this is set. */
  onImport?: () => void;
}

interface ListBodyProps {
  list: ActivityList;
  onOpen: (activityId: number) => void;
  onImport: (() => void) | undefined;
}

/** The table, or the loading, error or empty state in its place. */
function ListBody({ list, onOpen, onImport }: ListBodyProps) {
  if (list.error !== null) {
    return (
      <Banner status="error" title="Activities could not load" description={list.error.message} />
    );
  }
  if (list.rows === undefined) return <Spinner label="Loading activities" />;
  if (list.rows.length > 0) return <ActivityTable rows={list.rows} onOpen={onOpen} />;
  if (list.isFiltered) {
    return (
      <EmptyState
        title="No matching activities"
        description="No activity matches the current filters."
        actions={<Button label="Clear filters" onClick={list.clearFilters} />}
      />
    );
  }
  return (
    <EmptyState
      title="No activities yet"
      description="Import a folder or zip of FIT files. A plugged-in watch is detected automatically."
      actions={
        onImport && <Button label="Import folder or zip" variant="primary" onClick={onImport} />
      }
    />
  );
}

export function ActivitiesPage({ profileId, onOpen, onImport }: ActivitiesPageProps) {
  const list = useActivityList(profileId);
  // A new profile shows only the empty state: there is nothing to filter yet.
  const hasFilters = list.isFiltered || (list.rows?.length ?? 0) > 0;
  return (
    <Layout
      height="fill"
      content={
        <LayoutContent role="main" padding={0}>
          <VStack padding={4} gap={8}>
            <Heading level={1}>Activities</Heading>
            {hasFilters && <ActivityFilters list={list} />}
            <ListBody list={list} onOpen={onOpen} onImport={onImport} />
          </VStack>
        </LayoutContent>
      }
    />
  );
}
