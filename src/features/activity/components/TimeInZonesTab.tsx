// Garmin Connect-style Heart Rate Zones tab (Zone 5 descending to Zone 1).
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Heading, Text } from '@astryxdesign/core/Text';

import type { HrZones } from '../../../ipc/bindings/HrZones';
import { buildHrZonesView } from '../lib/zones';

interface TimeInZonesTabProps {
  hrZones: HrZones | null;
}

export function TimeInZonesTab({ hrZones }: TimeInZonesTabProps) {
  const view = buildHrZonesView(hrZones);

  return (
    <VStack gap={4}>
      <Heading level={3}>Heart Rate Zones</Heading>
      {view === null ? (
        <Text color="secondary">No heart rate zone data for this activity.</Text>
      ) : (
        <VStack gap={3}>
          {view.rows.map((row) => (
            <VStack key={row.zone} gap={1.5}>
              <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
                <HStack gap={2} vAlign="center" wrap="wrap">
                  <Text weight="semibold">{row.label}</Text>
                  <Text type="supporting" color="secondary" hasTabularNumbers>
                    {row.rangeLabel}
                  </Text>
                </HStack>
                <HStack gap={3} vAlign="center">
                  <Text weight="medium" hasTabularNumbers>
                    {row.duration}
                  </Text>
                  <Text type="supporting" color="secondary" hasTabularNumbers>
                    {row.percentLabel}
                  </Text>
                </HStack>
              </HStack>
              <ProgressBar
                label={`${row.label} ${row.name}`}
                value={row.percent}
                max={100}
                variant={row.variant}
                isLabelHidden
              />
            </VStack>
          ))}
          {view.sourceNote !== null && (
            <Text type="supporting" color="secondary">
              {view.sourceNote}
            </Text>
          )}
        </VStack>
      )}
    </VStack>
  );
}
