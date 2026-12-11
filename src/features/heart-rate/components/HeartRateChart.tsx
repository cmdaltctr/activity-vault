// Heart Rate chart card with uPlot canvas, Astryx hover readout, and centred dot legend.
import { HStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import type { HealthRange } from '../../../ipc/bindings/HealthRange';
import { rangeSubtitle } from '../../../shared/lib/health-range';
import { useChartHover } from '../../../shared/lib/use-chart-hover';
import { ChartCard, LegendDot } from '../../../shared/ui/ChartCard';
import { useHeartRateChart } from '../hooks/use-heart-rate-chart';
import { type HeartRateChartModel, hoverReadout } from '../lib/chart';

interface HeartRateChartProps {
  model: HeartRateChartModel;
  range: HealthRange;
  /** X values of abnormal heart-rate alert markers (stable array). */
  markers: readonly number[];
}

function Readout({ readout }: { readout: ReturnType<typeof hoverReadout> }) {
  if (readout === null) return null;
  return (
    <HStack vAlign="center" gap={4} wrap="wrap">
      <Text type="supporting" color="secondary" hasTabularNumbers>
        {readout.period}
      </Text>
      {readout.kind === 'intraday' ? (
        <Text type="label" weight="semibold" hasTabularNumbers>
          {readout.value}
        </Text>
      ) : (
        <>
          <Text type="supporting" color="secondary" hasTabularNumbers>
            {`Resting ${readout.resting}`}
          </Text>
          <Text type="supporting" color="secondary" hasTabularNumbers>
            {`High ${readout.high}`}
          </Text>
        </>
      )}
    </HStack>
  );
}

export function HeartRateChart({ model, range, markers }: HeartRateChartProps) {
  const hover = useChartHover(model);
  const mount = useHeartRateChart(model, markers, hover.onCursor);
  return (
    <ChartCard
      title={rangeSubtitle(range, model.kind === 'intraday' ? 'intraday' : model.granularity)}
      readout={<Readout readout={hoverReadout(model, hover.index)} />}
      mount={mount}
      legend={
        <HStack hAlign="center" vAlign="center" gap={6}>
          {model.kind === 'range' ? (
            <>
              <LegendDot variant="accent" label="Resting" dotLabel="Resting heart rate series" />
              <LegendDot variant="error" label="High" dotLabel="High heart rate series" />
            </>
          ) : (
            <LegendDot variant="error" label="Heart Rate" dotLabel="Heart rate series" />
          )}
          {markers.length > 0 && (
            <LegendDot
              variant="warning"
              label="Abnormal alert"
              dotLabel="Abnormal heart rate alert markers"
            />
          )}
        </HStack>
      }
    />
  );
}
