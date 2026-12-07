// Garmin Connect-style 4-column grouped Stats tab for an activity.
import { Divider } from '@astryxdesign/core/Divider';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Text } from '@astryxdesign/core/Text';
import { useState, type ReactNode } from 'react';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import {
  buildStatsColumns,
  defaultSpeedUnit,
  type HrUnit,
  type SpeedUnit,
  type StatEntry,
} from '../lib/stats';

interface StatsTabProps {
  detail: ActivityDetail;
}

function asHrUnit(value: string): HrUnit {
  return value === 'pct' || value === 'zone' ? value : 'bpm';
}

function asSpeedUnit(value: string): SpeedUnit {
  return value === 'speed' ? 'speed' : 'pace';
}

function StatGroup({
  title,
  control,
  items,
}: {
  title: string;
  control?: ReactNode;
  items: readonly StatEntry[];
}) {
  return (
    <VStack gap={2}>
      <VStack gap={2}>
        <Text type="label" weight="semibold" color="secondary">
          {title}
        </Text>
        {control}
      </VStack>
      <VStack gap={2}>
        {items.map((item) => (
          <HStack key={item.label} hAlign="between" vAlign="center" gap={2}>
            <Text type="supporting" color="secondary">
              {item.label}
            </Text>
            <Text weight="medium" hasTabularNumbers>
              {item.value}
            </Text>
          </HStack>
        ))}
      </VStack>
    </VStack>
  );
}

export function StatsTab({ detail }: StatsTabProps) {
  const [hrUnit, setHrUnit] = useState<HrUnit>('bpm');
  const [speedUnit, setSpeedUnit] = useState<SpeedUnit>(() => defaultSpeedUnit(detail.sport));
  const cols = buildStatsColumns(detail, hrUnit, speedUnit);

  return (
    <Grid columns={{ minWidth: 200, max: 4 }} gap={5} align="start">
      <VStack gap={4}>
        <StatGroup title="Overview" items={cols.overview} />
        <Divider />
        <StatGroup title="Training Effect" items={cols.trainingEffect} />
      </VStack>

      <VStack gap={4}>
        <StatGroup
          title="Heart Rate"
          control={
            <SegmentedControl
              label="Heart rate unit"
              size="sm"
              value={hrUnit}
              onChange={(value) => {
                setHrUnit(asHrUnit(value));
              }}
            >
              <SegmentedControlItem value="bpm" label="bpm" />
              <SegmentedControlItem value="pct" label="% of Max" />
              <SegmentedControlItem value="zone" label="Zones" />
            </SegmentedControl>
          }
          items={cols.heartRate}
        />
        <Divider />
        <StatGroup title="Timing" items={cols.timing} />
      </VStack>

      <VStack gap={4}>
        <StatGroup title="Elevation" items={cols.elevation} />
        {cols.pool !== null && (
          <>
            <Divider />
            <StatGroup title="Pool Swim" items={cols.pool} />
          </>
        )}
      </VStack>

      <VStack gap={4}>
        <StatGroup
          title="Pace/Speed"
          control={
            <SegmentedControl
              label="Pace or speed"
              size="sm"
              value={speedUnit}
              onChange={(value) => {
                setSpeedUnit(asSpeedUnit(value));
              }}
            >
              <SegmentedControlItem value="pace" label="Pace" />
              <SegmentedControlItem value="speed" label="Speed" />
            </SegmentedControl>
          }
          items={cols.paceSpeed}
        />
        <Divider />
        <StatGroup title="Cadence" items={cols.cadence} />
        {cols.power !== null && (
          <>
            <Divider />
            <StatGroup title="Power" items={cols.power} />
          </>
        )}
      </VStack>
    </Grid>
  );
}
