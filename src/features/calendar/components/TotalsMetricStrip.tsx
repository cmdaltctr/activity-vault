// Shared metric strip (Activities, Distance, Time, Calories) for Month and Week summary bars.
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import { DASH, formatCalories, formatDistance, whole } from '../../../shared/lib/units';
import { formatCalendarDuration, type CalendarTotalsSummary } from '../lib/grid';

interface TotalsMetricStripProps {
  totals: CalendarTotalsSummary;
}

function MetricPair({ label, value }: { label: string; value: string }) {
  return (
    <VStack gap={0.5}>
      <Text type="supporting" color="secondary">
        {label}
      </Text>
      <Text type="label" weight="bold" hasTabularNumbers>
        {value}
      </Text>
    </VStack>
  );
}

export function TotalsMetricStrip({ totals }: TotalsMetricStripProps) {
  const distanceValue = totals.distanceM > 0 ? formatDistance(totals.distanceM) : DASH;
  const durationValue = formatCalendarDuration(totals.durationS);
  const caloriesValue = totals.hasCalories ? formatCalories(totals.calories) : DASH;

  return (
    <HStack gap={5} vAlign="center" wrap="wrap">
      <MetricPair label="Activities" value={whole.format(totals.activities)} />
      <MetricPair label="Distance" value={distanceValue} />
      <MetricPair label="Time" value={durationValue} />
      <MetricPair label="Calories" value={caloriesValue} />
    </HStack>
  );
}
