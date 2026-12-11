// A row of value-over-label pairs ("1.00 km" over "Total Distance"), as Garmin Connect shows
// a step's summary and the workout estimate.
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import type { SummaryItem } from '../lib/workout-summary';

export function SummaryRow({ items }: { items: SummaryItem[] }) {
  return (
    <HStack gap={5} wrap="wrap">
      {items.map((item) => (
        <VStack key={item.label} gap={0}>
          <Text weight="semibold" hasTabularNumbers>
            {item.value}
          </Text>
          <Text type="supporting" color="secondary">
            {item.label}
          </Text>
        </VStack>
      ))}
    </HStack>
  );
}
