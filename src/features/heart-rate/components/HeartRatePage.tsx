// Heart Rate page: range switcher, date navigation, fallback notice or empty state,
// uPlot trend chart, and Avg Resting / Avg High summary tiles.
import { Banner } from '@astryxdesign/core/Banner';
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { Layout, LayoutContent, LayoutHeader, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useMemo, useState } from 'react';

import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import { formatHeartRate } from '../../../shared/lib/units';
import { useHeartRate } from '../hooks/use-heart-rate';
import { buildChartModel } from '../lib/chart';
import {
  canStepNext,
  expectedStartDate,
  formatRangeLabel,
  stepEndDate,
  todayIso,
} from '../lib/range';
import { HeartRateChart } from './HeartRateChart';
import { HeartRateControls } from './HeartRateControls';

const FALLBACK_NOTICE =
  'Showing heart rate from recorded activities. Import a watch or watch backup with GARMIN/MONITOR files to include 24/7 resting heart rate.';

export interface HeartRatePageProps {
  profileId: string;
}

export function HeartRatePage({ profileId }: HeartRatePageProps) {
  const [range, setRange] = useState<HealthRange>('year1');
  const [endDate, setEndDate] = useState<string>(() => todayIso());
  const today = todayIso();
  const canNext = canStepNext(endDate, today);

  const query = useHeartRate(profileId, range, endDate);
  const summary = query.data;
  const model = useMemo(
    () => (summary === undefined ? null : buildChartModel(summary, range)),
    [summary, range],
  );

  const startForLabel = summary?.startDate ?? expectedStartDate(endDate, range);
  const endForLabel = summary?.endDate ?? endDate;
  const dateLabel = formatRangeLabel(startForLabel, endForLabel, range);

  const handlePrevious = () => {
    setEndDate((current) => stepEndDate(current, range, -1, todayIso()));
  };
  const handleNext = () => {
    setEndDate((current) => stepEndDate(current, range, 1, todayIso()));
  };
  const handleToday = () => {
    setEndDate(todayIso());
  };

  return (
    <Layout
      height="fill"
      header={
        <LayoutHeader hasDivider padding={5}>
          <VStack gap={3}>
            <Heading level={1}>Heart Rate</Heading>
            <HeartRateControls
              range={range}
              dateLabel={dateLabel}
              canNext={canNext}
              onPrevious={handlePrevious}
              onNext={handleNext}
              onToday={handleToday}
              onRangeChange={setRange}
            />
          </VStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={6}>
          <VStack gap={5}>
            {query.error !== null && (
              <Banner status="error" collapsible={false} title={query.error.message} />
            )}
            {summary?.source === 'activities_fallback' && (
              <Banner status="info" collapsible={false} title={FALLBACK_NOTICE} />
            )}
            {summary?.source === 'empty' && (
              <Card variant="muted" padding={6}>
                <VStack gap={2} hAlign="center">
                  <Heading level={2}>No heart rate data in this period</Heading>
                  <Text color="secondary" justify="center">
                    Adjust the date range or import watch files to view heart rate trends.
                  </Text>
                </VStack>
              </Card>
            )}
            {summary !== undefined &&
              summary.source !== 'empty' &&
              (model !== null ? (
                <HeartRateChart model={model} range={range} />
              ) : (
                <Card variant="muted" padding={5}>
                  <VStack gap={1} hAlign="center">
                    <Text color="secondary" justify="center">
                      No chart samples recorded for this period.
                    </Text>
                  </VStack>
                </Card>
              ))}
            {summary !== undefined && (
              <Grid columns={{ minWidth: 220, max: 2 }} gap={4}>
                <Card elevation="low" padding={5}>
                  <VStack gap={1}>
                    <Text type="supporting" color="secondary" weight="medium">
                      Avg Resting
                    </Text>
                    <Text type="display-3" weight="bold" hasTabularNumbers>
                      {formatHeartRate(summary.avgResting)}
                    </Text>
                  </VStack>
                </Card>
                <Card elevation="low" padding={5}>
                  <VStack gap={1}>
                    <Text type="supporting" color="secondary" weight="medium">
                      Avg High
                    </Text>
                    <Text type="display-3" weight="bold" hasTabularNumbers>
                      {formatHeartRate(summary.avgHigh)}
                    </Text>
                  </VStack>
                </Card>
              </Grid>
            )}
          </VStack>
        </LayoutContent>
      }
    />
  );
}
