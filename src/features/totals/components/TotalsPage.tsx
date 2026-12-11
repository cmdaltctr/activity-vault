// Totals page (task 9.1, spec activity-totals), from the Astryx dashboard template: a
// header with the period switcher, headline KPI tiles, totals table, and monthly chart.
import { Banner } from '@astryxdesign/core/Banner';
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack, Layout, LayoutContent, LayoutHeader, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';

import { HydrationCard } from '../../hydration/components/HydrationCard';

import { usePeriod } from '../hooks/use-period';
import { useMonthlyDistance, useTotals } from '../hooks/use-totals';
import { toPeriod } from '../lib/period';
import { periodSummary, totalsRows } from '../lib/rows';
import { MonthlyChart } from './MonthlyChart';
import { PeriodBar } from './PeriodBar';
import { TotalsTable } from './TotalsTable';

interface TotalsPageProps {
  profileId: string;
}

export function TotalsPage({ profileId }: TotalsPageProps) {
  const period = usePeriod();
  const totals = useTotals(profileId, toPeriod(period.state));
  const monthly = useMonthlyDistance(profileId, period.state.year);
  const error = totals.error ?? monthly.error;
  const summary = totals.data === undefined ? [] : periodSummary(totals.data);

  return (
    <Layout
      height="fill"
      header={
        <LayoutHeader hasDivider padding={5}>
          <HStack hAlign="between" vAlign="center" gap={4} wrap="wrap">
            <Heading level={1}>Overview</Heading>
            <PeriodBar
              state={period.state}
              canNext={period.canNext}
              onPrevious={period.previous}
              onNext={period.next}
              onView={period.changeView}
            />
          </HStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={6}>
          <VStack gap={5}>
            {error !== null && <Banner status="error" title={error.message} />}
            {summary.length > 0 && (
              <Grid columns={{ minWidth: 165, max: 4 }} gap={3}>
                {summary.map((item) => (
                  <Card key={item.label} elevation="low" padding={4}>
                    <VStack gap={1}>
                      <Text type="supporting" color="secondary" weight="medium">
                        {item.label}
                      </Text>
                      <Text type="display-3" weight="bold" hasTabularNumbers>
                        {item.value}
                      </Text>
                    </VStack>
                  </Card>
                ))}
              </Grid>
            )}
            {totals.data !== undefined && (
              <TotalsTable rows={totalsRows(totals.data)} view={period.state.view} />
            )}
            {period.state.view !== 'all' && monthly.data !== undefined && (
              <MonthlyChart year={period.state.year} rows={monthly.data} />
            )}
            <HydrationCard profileId={profileId} />
          </VStack>
        </LayoutContent>
      }
    />
  );
}
