// Heart Rate page: range switcher, Year/Dates pickers, date navigation, fallback notice or
// empty state, uPlot trend chart with abnormal-alert markers, Avg Resting / Avg High summary
// tiles, and the Abnormal Heart Rate Events card when Garmin Connect alerts exist in range.
import { Banner } from '@astryxdesign/core/Banner';
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { Layout, LayoutContent, LayoutHeader, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useMemo } from 'react';

import type { AbnormalHrEventRow } from '../../../ipc/bindings/AbnormalHrEventRow';
import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import type { HeartRateSummary } from '../../../ipc/bindings/HeartRateSummary';
import { formatHeartRate } from '../../../shared/lib/units';
import { useHealthDateState } from '../../../shared/lib/use-health-date-state';
import { useAbnormalHr } from '../hooks/use-abnormal-hr';
import { useHeartRate } from '../hooks/use-heart-rate';
import { abnormalMarkerXs } from '../lib/abnormal';
import { buildChartModel, type HeartRateChartModel } from '../lib/chart';
import {
  canStepNext,
  expectedStartDate,
  formatRangeLabel,
  stepEndDate,
  todayIso,
} from '../../../shared/lib/health-range';
import { AbnormalHrCard } from './AbnormalHrCard';
import { HeartRateChart } from './HeartRateChart';
import { HeartRateControls } from './HeartRateControls';

const FALLBACK_NOTICE =
  'Showing heart rate from recorded activities. Import a watch or watch backup with GARMIN/MONITOR files to include 24/7 resting heart rate.';

// Shared empty arrays, so loading an empty alert list does not rebuild the chart.
const NO_EVENTS: readonly AbnormalHrEventRow[] = [];
const NO_MARKERS: readonly number[] = [];

interface HeartRatePageProps {
  profileId: string;
}

/** The abnormal alerts in the summary's window, and their chart x positions. */
function useAbnormalMarkers(
  profileId: string,
  summary: HeartRateSummary | undefined,
  model: HeartRateChartModel | null,
) {
  const abnormal = useAbnormalHr(
    profileId,
    summary?.startDate ?? null,
    summary?.endDate ?? null,
  ).data;
  const events = abnormal ?? NO_EVENTS;
  const markers = useMemo(
    () => (model === null || events.length === 0 ? NO_MARKERS : abnormalMarkerXs(model, events)),
    [model, events],
  );
  return { events, markers };
}

/** The range readout: the summary's dates once loaded, else the dates asked for. */
function rangeLabel(
  summary: HeartRateSummary | undefined,
  startDate: string | null,
  endDate: string,
  range: HealthRange,
): string {
  const start = summary?.startDate ?? startDate ?? expectedStartDate(endDate, range);
  return formatRangeLabel(start, summary?.endDate ?? endDate, range);
}

/** The page's data: date state, summary, chart model and abnormal-alert markers. */
function useHeartRatePage(profileId: string) {
  const today = todayIso();
  const dateState = useHealthDateState(today, stepEndDate);
  const { range, startDate, endDate } = dateState;
  const query = useHeartRate(profileId, range, endDate, startDate);
  const summary = query.data;
  const model = useMemo(
    () => (summary === undefined ? null : buildChartModel(summary, range)),
    [summary, range],
  );
  const { events, markers } = useAbnormalMarkers(profileId, summary, model);
  return {
    dateState,
    dateLabel: rangeLabel(summary, startDate, endDate, range),
    canNext: canStepNext(endDate, today),
    error: query.error,
    summary,
    model,
    events,
    markers,
  };
}

function EmptyPeriod() {
  return (
    <Card variant="muted" padding={6}>
      <VStack gap={2} hAlign="center">
        <Heading level={2}>No heart rate data in this period</Heading>
        <Text color="secondary" justify="center">
          Adjust the date range or import watch files to view heart rate trends.
        </Text>
      </VStack>
    </Card>
  );
}

interface ChartSectionProps {
  model: HeartRateChartModel | null;
  range: HealthRange;
  markers: readonly number[];
}

function ChartSection({ model, range, markers }: ChartSectionProps) {
  if (model !== null) return <HeartRateChart model={model} range={range} markers={markers} />;
  return (
    <Card variant="muted" padding={5}>
      <VStack gap={1} hAlign="center">
        <Text color="secondary" justify="center">
          No chart samples recorded for this period.
        </Text>
      </VStack>
    </Card>
  );
}

function SummaryTile({ label, value }: { label: string; value: string }) {
  return (
    <Card elevation="low" padding={5}>
      <VStack gap={1}>
        <Text type="supporting" color="secondary" weight="medium">
          {label}
        </Text>
        <Text type="display-3" weight="bold" hasTabularNumbers>
          {value}
        </Text>
      </VStack>
    </Card>
  );
}

function SummaryTiles({ summary }: { summary: HeartRateSummary }) {
  return (
    <Grid columns={{ minWidth: 220, max: 2 }} gap={4}>
      <SummaryTile label="Avg Resting" value={formatHeartRate(summary.avgResting)} />
      <SummaryTile label="Avg High" value={formatHeartRate(summary.avgHigh)} />
    </Grid>
  );
}

export function HeartRatePage({ profileId }: HeartRatePageProps) {
  const page = useHeartRatePage(profileId);
  const { summary } = page;
  return (
    <Layout
      height="fill"
      header={
        <LayoutHeader hasDivider padding={5}>
          <VStack gap={3}>
            <Heading level={1}>Heart Rate</Heading>
            <HeartRateControls
              dateState={page.dateState}
              dateLabel={page.dateLabel}
              canNext={page.canNext}
              availableYears={summary?.availableYears ?? []}
            />
          </VStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={6}>
          <VStack gap={5}>
            {page.error !== null && (
              <Banner status="error" collapsible={false} title={page.error.message} />
            )}
            {summary?.source === 'activities_fallback' && (
              <Banner status="info" collapsible={false} title={FALLBACK_NOTICE} />
            )}
            {summary?.source === 'empty' && <EmptyPeriod />}
            {summary !== undefined && summary.source !== 'empty' && (
              <ChartSection
                model={page.model}
                range={page.dateState.range}
                markers={page.markers}
              />
            )}
            {summary !== undefined && <SummaryTiles summary={summary} />}
            {page.events.length > 0 && <AbnormalHrCard events={page.events} />}
          </VStack>
        </LayoutContent>
      }
    />
  );
}
