// Personal Records page (ADR-014): sport tabs with achieved-count badges, category filter,
// time-period selector and canonical records table.
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { HStack, Layout, LayoutContent, LayoutHeader, VStack } from '@astryxdesign/core/Layout';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Selector } from '@astryxdesign/core/Selector';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useId, useState } from 'react';

import type { PersonalRecordRow } from '../../../ipc/bindings/PersonalRecordRow';
import type { RecordPeriod } from '../../../ipc/bindings/RecordPeriod';
import type { RecordSportGroup } from '../../../ipc/bindings/RecordSportGroup';
import { usePersonalRecords } from '../hooks/use-personal-records';
import {
  CATEGORY_FILTER_ALL,
  DEFAULT_PERIOD,
  DEFAULT_SPORT_GROUP,
  RECORD_PERIODS,
  buildCategoryFilterOptions,
  filterRecords,
  isRecordPeriod,
  isRecordSportGroup,
  tabCount,
  visibleRecordTabs,
} from '../lib/format';
import { PersonalRecordsTable } from './PersonalRecordsTable';

interface PersonalRecordsPageProps {
  profileId: string;
  onOpenActivity: (activityId: number) => void;
}

interface RecordsBodyProps {
  sportGroup: RecordSportGroup;
  records: PersonalRecordRow[] | undefined;
  categoryFilter: string;
  error: Error | null;
  onOpenActivity: (activityId: number) => void;
}

function RecordsBody({
  sportGroup,
  records,
  categoryFilter,
  error,
  onOpenActivity,
}: RecordsBodyProps) {
  if (error !== null) {
    return (
      <Banner status="error" title="Personal records could not load" description={error.message} />
    );
  }
  if (records === undefined) {
    return <Spinner label="Loading personal records" />;
  }
  const filtered = filterRecords(records, categoryFilter);
  return (
    <Card padding={0} elevation="low">
      <PersonalRecordsTable
        sportGroup={sportGroup}
        rows={filtered}
        onOpenActivity={onOpenActivity}
      />
    </Card>
  );
}

/** Read-only Personal Records view grouped by sport and time period. */
export function PersonalRecordsPage({ profileId, onOpenActivity }: PersonalRecordsPageProps) {
  const panelId = useId();
  const [sportGroup, setSportGroup] = useState<RecordSportGroup>(DEFAULT_SPORT_GROUP);
  const [period, setPeriod] = useState<RecordPeriod>(DEFAULT_PERIOD);
  const [categoryFilter, setCategoryFilter] = useState<string>(CATEGORY_FILTER_ALL);

  // All-time counts determine which sports exist in this profile so empty sports stay hidden
  // and switching to a shorter time period never hides an active tab.
  const allTimeQuery = usePersonalRecords(profileId, DEFAULT_SPORT_GROUP, DEFAULT_PERIOD);
  const visibleTabs = visibleRecordTabs(allTimeQuery.data);
  const activeSportGroup =
    visibleTabs.length > 0 && !visibleTabs.some((tab) => tab.id === sportGroup)
      ? (visibleTabs[0]?.id ?? DEFAULT_SPORT_GROUP)
      : sportGroup;

  const query = usePersonalRecords(profileId, activeSportGroup, period);
  const categoryOptions = buildCategoryFilterOptions(query.data?.records ?? []);

  const handleSportChange = (value: string) => {
    if (!isRecordSportGroup(value)) return;
    setSportGroup(value);
    setCategoryFilter(CATEGORY_FILTER_ALL);
  };

  const handlePeriodChange = (value: string) => {
    if (!isRecordPeriod(value)) return;
    setPeriod(value);
  };

  const handleCategoryChange = (value: string | null) => {
    setCategoryFilter(value ?? CATEGORY_FILTER_ALL);
  };

  const hasNoRecords = allTimeQuery.isSuccess && visibleTabs.length === 0;

  return (
    <Layout
      height="fill"
      header={
        <LayoutHeader hasDivider padding={5}>
          <Heading level={1}>Personal Records</Heading>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={6}>
          {hasNoRecords ? (
            <Card variant="muted" padding={6}>
              <VStack gap={1} hAlign="center">
                <Text weight="semibold">No personal records yet</Text>
                <Text type="supporting" color="secondary">
                  Import activities or watch monitoring files to populate personal records for your
                  sports.
                </Text>
              </VStack>
            </Card>
          ) : (
            <VStack gap={5}>
              {visibleTabs.length > 0 && (
                <VStack gap={3}>
                  <HStack role="tablist" aria-label="Personal record sports" gap={2} wrap="wrap">
                    {visibleTabs.map((tab) => {
                      const isSelected = tab.id === activeSportGroup;
                      const count = tabCount(query.data, tab.id);
                      return (
                        <Button
                          key={tab.id}
                          role="tab"
                          aria-selected={isSelected}
                          aria-controls={panelId}
                          label={tab.label}
                          size="sm"
                          variant={isSelected ? 'primary' : 'secondary'}
                          {...(count > 0
                            ? { endContent: <Badge variant="neutral" label={String(count)} /> }
                            : {})}
                          onClick={() => {
                            handleSportChange(tab.id);
                          }}
                        />
                      );
                    })}
                  </HStack>
                  <Divider />
                </VStack>
              )}
              <VStack id={panelId} role="tabpanel" gap={5}>
                <HStack hAlign="between" vAlign="center" gap={4} wrap="wrap">
                  <Selector
                    label="Category"
                    isLabelHidden
                    size="sm"
                    options={categoryOptions}
                    value={categoryFilter}
                    onChange={handleCategoryChange}
                  />
                  <SegmentedControl
                    label="Time period"
                    size="sm"
                    value={period}
                    onChange={handlePeriodChange}
                  >
                    {RECORD_PERIODS.map((item) => (
                      <SegmentedControlItem key={item.id} value={item.id} label={item.label} />
                    ))}
                  </SegmentedControl>
                </HStack>
                <RecordsBody
                  sportGroup={activeSportGroup}
                  records={query.data?.records}
                  categoryFilter={categoryFilter}
                  error={query.error}
                  onOpenActivity={onOpenActivity}
                />
              </VStack>
            </VStack>
          )}
        </LayoutContent>
      }
    />
  );
}
