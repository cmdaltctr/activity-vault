// Totals page (task 9.1, spec activity-totals), from the Astryx dashboard template: the
// period bar, the totals table, then the monthly chart of the selected year.
import { Banner } from '@astryxdesign/core/Banner';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { VisuallyHidden } from '@astryxdesign/core/VisuallyHidden';
import { VStack } from '@astryxdesign/core/VStack';

import { usePeriod } from '../hooks/use-period';
import { useMonthlyDistance, useTotals } from '../hooks/use-totals';
import { toPeriod } from '../lib/period';
import { totalsRows } from '../lib/rows';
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

  return (
    <Layout
      height="fill"
      content={
        <LayoutContent role="main" padding={6}>
          <VisuallyHidden as="h1">Totals</VisuallyHidden>
          <VStack gap={6}>
            <PeriodBar
              state={period.state}
              canNext={period.canNext}
              onPrevious={period.previous}
              onNext={period.next}
              onView={period.changeView}
            />
            {error !== null && <Banner status="error" title={error.message} />}
            {totals.data !== undefined && (
              <TotalsTable rows={totalsRows(totals.data)} view={period.state.view} />
            )}
            {monthly.data !== undefined && (
              <MonthlyChart year={period.state.year} rows={monthly.data} />
            )}
          </VStack>
        </LayoutContent>
      }
    />
  );
}
