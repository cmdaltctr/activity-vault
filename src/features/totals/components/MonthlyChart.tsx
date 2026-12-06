// Stacked bar chart of distance per month for one year (spec activity-totals, "Monthly
// chart"). uPlot's legend under the chart shows each sport's distance for the month under
// the cursor. The mount element is a plain element sized by its Astryx parent (AGENTS.md
// section 10 exception).
import 'uplot/dist/uPlot.min.css';

import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { VStack } from '@astryxdesign/core/VStack';
import { useMemo } from 'react';

import type { SportMonthlyDistance } from '../../../ipc/bindings/SportMonthlyDistance';
import { useMonthlyChart } from '../hooks/use-monthly-chart';
import { stackMonthly } from '../lib/chart';

export function MonthlyChart({ year, rows }: { year: number; rows: SportMonthlyDistance[] }) {
  const stack = useMemo(() => stackMonthly(rows), [rows]);
  const mount = useMonthlyChart(stack);
  if (stack.sports.length === 0) return null;
  return (
    <Card>
      <VStack gap={4}>
        <Heading level={4} accessibilityLevel={3}>
          {`Distance per month, ${String(year)}`}
        </Heading>
        <div ref={mount} />
      </VStack>
    </Card>
  );
}
