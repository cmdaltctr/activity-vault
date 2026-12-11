// The Overview & Load tab: controls, four summary tiles, the VO2 Max trend and weekly load
// against the optimal load tunnel.
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Card } from '@astryxdesign/core/Card';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import { useMemo, useState } from 'react';

import type { TrainingFitnessSummary } from '../../../ipc/bindings/TrainingFitnessSummary';
import { badgeVariant, sport as sportOf } from '../../../shared/lib/sports';
import { useHealthDateState } from '../../../shared/lib/use-health-date-state';
import {
  canStepNext,
  formatRangeLabel,
  stepEndDate,
  todayIso,
} from '../../../shared/lib/health-range';
import { useTrainingFitness } from '../hooks/use-training-fitness';
import { buildLoadChart, buildVo2Chart } from '../lib/builders';
import { buildLoadModel, buildVo2Model, loadReadout, vo2Readout } from '../lib/chart';
import { type LoadZone, sportLabel, summaryTiles } from '../lib/summary';
import { TrainingFitnessControls } from './TrainingFitnessControls';
import { TrendChartCard } from './TrendChartCard';

const ZONE_BADGE: Record<LoadZone, { label: string; variant: 'warning' | 'success' | 'error' }> = {
  low: { label: 'Below tunnel', variant: 'warning' },
  optimal: { label: 'In tunnel', variant: 'success' },
  high: { label: 'Above tunnel', variant: 'error' },
};

const LOAD_LEGEND = [
  { label: 'Weekly load', variant: 'blue' },
  { label: 'Optimal load tunnel', variant: 'green' },
] as const;

type SummaryTile = ReturnType<typeof summaryTiles>[number];

function SummaryTiles({ tiles }: { tiles: readonly SummaryTile[] }) {
  if (tiles.length === 0) return null;
  return (
    <Grid columns={{ minWidth: 200, max: 4 }} gap={4}>
      {tiles.map((tile) => (
        <Card key={tile.label} elevation="low" padding={5}>
          <VStack gap={1}>
            <Text type="supporting" color="secondary" weight="medium">
              {tile.label}
            </Text>
            <HStack vAlign="center" gap={2} wrap="wrap">
              <Text type="display-3" weight="bold" hasTabularNumbers>
                {tile.value}
              </Text>
              {tile.zone !== null && <Badge {...ZONE_BADGE[tile.zone]} />}
            </HStack>
            <Text type="supporting" color="secondary" hasTabularNumbers>
              {tile.detail}
            </Text>
          </VStack>
        </Card>
      ))}
    </Grid>
  );
}

function NoTrainingData() {
  return (
    <Card variant="muted" padding={6}>
      <EmptyState
        title="No training data yet"
        description="Import a Garmin Connect export with DI-Connect-Metrics files to see VO2 Max, fitness age, training status and load."
      />
    </Card>
  );
}

function NoChartsInPeriod() {
  return (
    <Card variant="muted" padding={5}>
      <Text color="secondary" justify="center">
        No VO2 Max or training load in this period.
      </Text>
    </Card>
  );
}

/** The VO2 Max and load chart models, and the VO2 Max legend, for one summary. */
function useOverviewCharts(summary: TrainingFitnessSummary | undefined) {
  const vo2 = useMemo(() => buildVo2Model(summary?.vo2MaxPoints ?? []), [summary]);
  const load = useMemo(() => buildLoadModel(summary?.loadPoints ?? []), [summary]);
  const vo2Legend = useMemo(
    () =>
      (vo2?.series ?? []).map((s) => ({
        label: sportLabel(s.sport),
        variant: badgeVariant(sportOf(s.sport).colour),
      })),
    [vo2],
  );
  return { vo2, load, vo2Legend };
}

function OverviewCharts({ summary }: { summary: TrainingFitnessSummary }) {
  const { vo2, load, vo2Legend } = useOverviewCharts(summary);
  if (summary.sports.length === 0) return <NoTrainingData />;
  return (
    <>
      <SummaryTiles tiles={summaryTiles(summary)} />
      {vo2 !== null && (
        <TrendChartCard
          title="VO2 Max"
          model={vo2}
          build={buildVo2Chart}
          readout={vo2Readout}
          legend={vo2Legend}
        />
      )}
      {load !== null && (
        <TrendChartCard
          title="Weekly Training Load"
          model={load}
          build={buildLoadChart}
          readout={loadReadout}
          legend={LOAD_LEGEND}
        />
      )}
      {vo2 === null && load === null && <NoChartsInPeriod />}
    </>
  );
}

export function OverviewLoadTab({ profileId }: { profileId: string }) {
  const today = todayIso();
  const dateState = useHealthDateState(today, stepEndDate);
  const [sport, setSport] = useState<string | null>(null);
  const query = useTrainingFitness(
    profileId,
    sport,
    dateState.range,
    dateState.endDate,
    dateState.startDate,
  );
  const summary = query.data;
  const dateLabel =
    summary === undefined
      ? ''
      : formatRangeLabel(summary.startDate, summary.endDate, dateState.range);

  return (
    <VStack gap={5}>
      <TrainingFitnessControls
        sports={summary?.sports ?? []}
        sport={sport}
        onSport={setSport}
        dateState={dateState}
        dateLabel={dateLabel}
        canNext={canStepNext(dateState.endDate, today)}
        availableYears={summary?.availableYears ?? []}
      />
      {query.error !== null && (
        <Banner status="error" collapsible={false} title={query.error.message} />
      )}
      {summary !== undefined && <OverviewCharts summary={summary} />}
    </VStack>
  );
}
