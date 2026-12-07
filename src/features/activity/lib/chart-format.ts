// Labels for chart axes and cursor values (spec activity-detail "Linked cursor").
import {
  DASH,
  formatClock,
  formatElevation,
  formatHeartRate,
  formatSpeed,
} from '../../../shared/lib/units';
import type { Axis, ChartKind } from './chart-data';

/** An x-axis label: km with one decimal, or elapsed m:ss (h:mm:ss from one hour). */
export function formatAxisValue(axis: Axis, value: number): string {
  return axis === 'time' ? formatClock(value) : `${value.toFixed(1)} km`;
}

/** A chart value at the cursor in its unit (`ChartSeries` units), or the dash for a gap. */
export function formatChartValue(kind: ChartKind, value: number | null): string {
  if (value === null) return DASH;
  switch (kind) {
    case 'heartRate':
      return formatHeartRate(value);
    case 'elevation':
      return formatElevation(value);
    case 'speed':
      return formatSpeed(value / 3.6);
    case 'pace':
      return `${formatClock(value)} min/km`;
  }
}
