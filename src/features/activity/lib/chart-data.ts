// Turns an activity series into uPlot chart data (design D9, spec activity-detail
// "Time-series charts"). Pure functions, so the axis and gap rules are tested without a canvas.
import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import type { Series } from '../../../ipc/bindings/Series';
import { sport } from '../../../shared/lib/sports';
import { paceSecondsPerKm } from '../../../shared/lib/units';

/** The chart x-axis: cumulative distance in km, or elapsed time in seconds. */
export type Axis = 'distance' | 'time';

/** One chart per data type the activity has. */
export type ChartKind = 'heartRate' | 'elevation' | 'speed' | 'pace';

/** The y values of one chart, one per sample; `null` is a gap. */
interface ChartSeries {
  kind: ChartKind;
  values: (number | null)[];
}

const positive = (value: number | null): boolean => value !== null && value > 0;

/** True when any sample has a distance above 0 m. Without it the x-axis is time only. */
export function hasDistance(series: Pick<Series, 'distance'>): boolean {
  return series.distance.some(positive);
}

/** The axis the charts use: the user's choice, or time when there is no distance. */
export function effectiveAxis(choice: Axis, distanceAvailable: boolean): Axis {
  return distanceAvailable ? choice : 'time';
}

/**
 * The x value of each sample. Distance is in km; a missing sample keeps the last value,
 * and the axis never goes backwards, because uPlot finds the cursor sample by binary search.
 */
export function xValues(series: Pick<Series, 'time' | 'distance'>, axis: Axis): number[] {
  if (axis === 'time') return series.time;
  let km = 0;
  return series.distance.map((metres) => {
    if (metres !== null) km = Math.max(km, metres / 1000);
    return km;
  });
}

/**
 * The charts for this activity, in page order: heart rate, elevation, then speed in km/h
 * or, for walking, running and hiking, pace in seconds per km. A data type with no value
 * gives no chart. Pace is a gap below `MIN_PACE_SPEED`.
 */
export function chartSeries(series: Series, sportKey: string): ChartSeries[] {
  const charts: ChartSeries[] = [];
  if (series.heartRate.some(positive)) {
    charts.push({ kind: 'heartRate', values: series.heartRate });
  }
  if (series.altitude.some((value) => value !== null)) {
    charts.push({ kind: 'elevation', values: series.altitude });
  }
  if (series.speed.some(positive)) {
    charts.push(
      sport(sportKey).speed === 'pace_and_speed'
        ? { kind: 'pace', values: series.speed.map(paceSecondsPerKm) }
        : { kind: 'speed', values: series.speed.map((v) => (v === null ? null : v * 3.6)) },
    );
  }
  return charts;
}

/** Arithmetic mean of finite non-null values, or `null` when none exist. */
export function meanValue(values: (number | null)[]): number | null {
  let sum = 0;
  let count = 0;
  for (const value of values) {
    if (value !== null && Number.isFinite(value)) {
      sum += value;
      count += 1;
    }
  }
  return count === 0 ? null : sum / count;
}

/** Idle average for the bottom legend of an activity chart in display units. */
export function chartAverage(
  kind: ChartKind,
  values: (number | null)[],
  detail: Pick<ActivityDetail, 'avgHeartRate' | 'avgSpeed'>,
): number | null {
  switch (kind) {
    case 'heartRate':
      return detail.avgHeartRate ?? meanValue(values);
    case 'speed':
      return detail.avgSpeed !== null ? detail.avgSpeed * 3.6 : meanValue(values);
    case 'pace':
      return detail.avgSpeed !== null ? paceSecondsPerKm(detail.avgSpeed) : meanValue(values);
    case 'elevation':
      return meanValue(values);
  }
}
