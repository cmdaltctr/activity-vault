// The card around a uPlot chart on the health pages: a heading with an optional hover
// readout, the plain mount element sized by its Astryx parent (AGENTS.md section 10), and a
// legend row.
import { Card } from '@astryxdesign/core/Card';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Heading, Text } from '@astryxdesign/core/Text';
import type { ComponentProps, ReactNode, RefObject } from 'react';

interface ChartCardProps {
  title: ReactNode;
  /** Shown beside the title while a sample is hovered. */
  readout: ReactNode;
  mount: RefObject<HTMLElement | null>;
  legend: ReactNode;
}

export function ChartCard({ title, readout, mount, legend }: ChartCardProps) {
  return (
    <Card elevation="low" padding={5}>
      <VStack gap={4}>
        <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
          <Heading level={2}>{title}</Heading>
          {readout}
        </HStack>
        <VStack ref={mount} width="100%" />
        {legend}
      </VStack>
    </Card>
  );
}

interface LegendDotProps {
  variant: ComponentProps<typeof StatusDot>['variant'];
  label: string;
  /** Accessible name of the dot; defaults to "<label> series". */
  dotLabel?: string;
}

/** One legend entry: a coloured dot that matches the series line, and its name. */
export function LegendDot({ variant, label, dotLabel = `${label} series` }: LegendDotProps) {
  return (
    <HStack vAlign="center" gap={2}>
      <StatusDot variant={variant} label={dotLabel} />
      <Text type="supporting" color="secondary">
        {label}
      </Text>
    </HStack>
  );
}
