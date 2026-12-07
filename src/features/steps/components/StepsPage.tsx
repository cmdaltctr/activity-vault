// Steps monitoring page: period switcher, weekly/monthly grouping toggle on 1 Year,
// data-source notice, vertical bar chart and four bottom KPI cards.
import { Banner } from '@astryxdesign/core/Banner';
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack, Layout, LayoutContent, LayoutHeader, VStack } from '@astryxdesign/core/Layout';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useState } from 'react';

import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import { useSteps } from '../hooks/use-steps';
import { summaryMetrics } from '../lib/chart';
import {
  canStepNext,
  defaultRangeStart,
  effectiveGrouping,
  formatDateRangeLabel,
  isInPast,
  stepEndDate,
  todayIso,
  type YearStepsGrouping,
} from '../lib/range';
import { StepsChart } from './StepsChart';
import { StepsControls } from './StepsControls';

const FALLBACK_NOTICE =
  'Showing steps from recorded foot activities. Import a watch or watch backup with GARMIN/MONITOR files to include all-day steps.';

export interface StepsPageProps {
  profileId: string;
}

export function StepsPage({ profileId }: StepsPageProps) {
  const today = todayIso();
  const [range, setRange] = useState<HealthRange>('year1');
  const [endDate, setEndDate] = useState<string>(today);
  const [yearGrouping, setYearGrouping] = useState<YearStepsGrouping>('weekly');

  const grouping = effectiveGrouping(range, yearGrouping);
  const query = useSteps(profileId, range, endDate, grouping);
  const summary = query.data;

  const displayStart = summary?.startDate ?? defaultRangeStart(endDate, range, grouping);
  const displayEnd = summary?.endDate ?? endDate;
  const rangeLabel = formatDateRangeLabel(range, displayStart, displayEnd);
  const metrics =
    summary !== undefined && summary.source !== 'empty' ? summaryMetrics(summary) : [];

  return (
    <Layout
      height="fill"
      header={
        <LayoutHeader hasDivider padding={5}>
          <VStack gap={3}>
            <Heading level={1}>Steps</Heading>
            <StepsControls
              range={range}
              rangeLabel={rangeLabel}
              canNext={canStepNext(endDate, today)}
              showToday={isInPast(endDate, today)}
              onPrevious={() => {
                setEndDate((current) => stepEndDate(current, range, -1, today));
              }}
              onNext={() => {
                setEndDate((current) => stepEndDate(current, range, 1, today));
              }}
              onToday={() => {
                setEndDate(today);
              }}
              onRangeChange={setRange}
            />
          </VStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={6}>
          <VStack gap={5}>
            {query.error !== null && <Banner status="error" title={query.error.message} />}
            {summary?.source === 'activities_fallback' && (
              <Banner status="info" title={FALLBACK_NOTICE} />
            )}
            {range === 'year1' && (
              <HStack hAlign="center">
                <SegmentedControl
                  label="Steps grouping"
                  size="sm"
                  value={yearGrouping}
                  onChange={(value) => {
                    setYearGrouping(value === 'monthly' ? 'monthly' : 'weekly');
                  }}
                >
                  <SegmentedControlItem value="weekly" label="Weekly Totals" />
                  <SegmentedControlItem value="monthly" label="Monthly Totals" />
                </SegmentedControl>
              </HStack>
            )}
            {summary?.source === 'empty' && (
              <Card variant="muted" padding={6}>
                <VStack gap={1} hAlign="center">
                  <Text weight="semibold">No step data for this period</Text>
                  <Text type="supporting" color="secondary">
                    No recorded steps were found for {rangeLabel}.
                  </Text>
                </VStack>
              </Card>
            )}
            {summary !== undefined && summary.source !== 'empty' && (
              <>
                <StepsChart
                  key={`${range}-${grouping}-${summary.startDate}-${summary.endDate}`}
                  buckets={summary.buckets}
                  range={range}
                  grouping={grouping}
                />
                <Grid columns={{ minWidth: 165, max: 4 }} gap={3}>
                  {metrics.map((metric) => (
                    <Card key={metric.label} elevation="low" padding={4}>
                      <VStack gap={1}>
                        <Text type="supporting" color="secondary" weight="medium">
                          {metric.label}
                        </Text>
                        <Text type="display-3" weight="bold" hasTabularNumbers>
                          {metric.value}
                        </Text>
                      </VStack>
                    </Card>
                  ))}
                </Grid>
              </>
            )}
          </VStack>
        </LayoutContent>
      }
    />
  );
}
