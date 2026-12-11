// Sleep page: range controls, stacked sleep-stage chart, average night and stage tiles,
// the night's bed and wake times on 1 Day, and an empty state when no night is recorded.
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack, Layout, LayoutContent, LayoutHeader, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useMemo } from 'react';

import type { SleepSummary } from '../../../ipc/bindings/SleepSummary';
import { useHealthDateState } from '../../../shared/lib/use-health-date-state';
import {
  canStepNext,
  expectedStartDate,
  formatRangeLabel,
  stepEndDate,
  todayIso,
} from '../../../shared/lib/health-range';
import { useSleep } from '../hooks/use-sleep';
import { buildSleepModel } from '../lib/chart';
import { confirmationLabel, nightTimes, type SleepTile, stageTiles } from '../lib/summary';
import { SleepChart } from './SleepChart';
import { SleepControls } from './SleepControls';

function Tiles({ tiles }: { tiles: readonly SleepTile[] }) {
  return (
    <Grid columns={{ minWidth: 160, max: 5 }} gap={4}>
      {tiles.map((tile) => (
        <Card key={tile.label} elevation="low" padding={5}>
          <VStack gap={1}>
            <Text type="supporting" color="secondary" weight="medium">
              {tile.label}
            </Text>
            <Text type="display-3" weight="bold" hasTabularNumbers>
              {tile.value}
            </Text>
          </VStack>
        </Card>
      ))}
    </Grid>
  );
}

function NightCard({ summary }: { summary: SleepSummary }) {
  const times = nightTimes(summary.night);
  if (times === null) return null;
  const confirmation = confirmationLabel(summary.night?.confirmation ?? null);
  return (
    <VStack gap={3}>
      {confirmation !== null && (
        <HStack gap={2} vAlign="center">
          <Text type="supporting" color="secondary" weight="medium">
            Sleep window
          </Text>
          <Badge label={confirmation} variant="neutral" />
        </HStack>
      )}
      <Tiles
        tiles={[
          { label: 'Bedtime', value: times.bedtime },
          { label: 'Wake', value: times.wake },
          { label: 'Time in Bed', value: times.inBed },
        ]}
      />
    </VStack>
  );
}

function EmptyState() {
  return (
    <Card variant="muted" padding={6}>
      <VStack gap={2} hAlign="center">
        <Heading level={2}>No sleep data in this period</Heading>
        <Text color="secondary" justify="center">
          Choose another range or import a Garmin Connect export with DI-Connect-Wellness sleep
          files.
        </Text>
      </VStack>
    </Card>
  );
}

export function SleepPage({ profileId }: { profileId: string }) {
  const today = todayIso();
  const dateState = useHealthDateState(today, stepEndDate);
  const { range, startDate, endDate } = dateState;
  const query = useSleep(profileId, range, endDate, startDate);
  const summary = query.data;
  const model = useMemo(() => (summary === undefined ? null : buildSleepModel(summary)), [summary]);
  const dateLabel = formatRangeLabel(
    summary?.startDate ?? expectedStartDate(endDate, range),
    summary?.endDate ?? endDate,
    range,
  );

  return (
    <Layout
      height="fill"
      header={
        <LayoutHeader hasDivider padding={5}>
          <VStack gap={3}>
            <Heading level={1}>Sleep</Heading>
            <SleepControls
              dateState={dateState}
              dateLabel={dateLabel}
              canNext={canStepNext(endDate, today)}
              availableYears={summary?.availableYears ?? []}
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
            {summary?.nights === 0 && <EmptyState />}
            {model !== null && <SleepChart model={model} />}
            {summary !== undefined && summary.nights > 0 && (
              <>
                <Tiles tiles={stageTiles(summary)} />
                <NightCard summary={summary} />
              </>
            )}
          </VStack>
        </LayoutContent>
      }
    />
  );
}
