// Rich laps table formatting, cumulative timing, sorting and summary aggregation.
import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import type { ActivityLap } from '../../../ipc/bindings/ActivityLap';
import {
  DASH,
  formatClock,
  formatElevation,
  formatPace,
  formatSpeed,
  formatSwimPace,
} from '../../../shared/lib/units';
import {
  defaultSpeedUnit,
  formatCadence,
  formatDetailedDistance,
  formatPower,
  isSwimSport,
} from './stats';
import { hasDistance } from './summary';

type LapSortDirection = 'ascending' | 'descending';

/** One lap row or the final Summary row as display text. Missing values are a dash. */
export type LapRow = {
  id: string;
  isSummary: boolean;
  lapNumber: number | null;
  laps: string;
  time: string;
  cumulativeTime: string;
  distance: string;
  speed: string;
  avgGap: string;
  avgHr: string;
  maxHr: string;
  ascent: string;
  descent: string;
  avgPower: string;
  avgCadence: string;
};

/** Optional columns and sport-appropriate speed/pace column heading. */
export interface LapColumns {
  distance: boolean;
  speedHeader: 'Avg Pace' | 'Avg Speed';
}

interface LapTableData {
  columns: LapColumns;
  /** Every lap row in file order (ascending). */
  rows: LapRow[];
  /** Aggregated footer row, always rendered last and never re-sorted. */
  summary: LapRow;
}

const whole = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });

/** Seconds formatted with tenths (`6:09.9` or `1:02:03.4`), or a dash. */
export function formatTenthsDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return DASH;
  const tenths = Math.round(seconds * 10);
  const wholeSeconds = Math.floor(tenths / 10);
  const frac = tenths % 10;
  return `${formatClock(wholeSeconds)}.${String(frac)}`;
}

function formatWholeBpm(bpm: number | null): string {
  if (bpm === null || bpm <= 0) return DASH;
  return whole.format(bpm);
}

function lapSpeedFormatter(sportKey: string): {
  header: 'Avg Pace' | 'Avg Speed';
  format: (speed: number | null) => string;
} {
  if (defaultSpeedUnit(sportKey) === 'speed') {
    return { header: 'Avg Speed', format: formatSpeed };
  }
  return {
    header: 'Avg Pace',
    format: isSwimSport(sportKey) ? formatSwimPace : formatPace,
  };
}

function lapDuration(lap: ActivityLap): number | null {
  return lap.timerTime ?? lap.movingTime;
}

function sumNullable(values: readonly (number | null)[]): number | null {
  let total = 0;
  let count = 0;
  for (const value of values) {
    if (value !== null) {
      total += value;
      count += 1;
    }
  }
  return count > 0 ? total : null;
}

function maxNullable(values: readonly (number | null)[]): number | null {
  let best: number | null = null;
  for (const value of values) {
    if (value !== null && (best === null || value > best)) best = value;
  }
  return best;
}

function weightedAverage(
  laps: readonly ActivityLap[],
  pick: (lap: ActivityLap) => number | null,
): number | null {
  let weightedSum = 0;
  let totalWeight = 0;
  for (const lap of laps) {
    const value = pick(lap);
    if (value === null || value <= 0) continue;
    const dur = lapDuration(lap);
    const weight = dur !== null && dur > 0 ? dur : 1;
    weightedSum += value * weight;
    totalWeight += weight;
  }
  return totalWeight > 0 ? weightedSum / totalWeight : null;
}

/** Sorts lap rows by lap number without mutating the input array. */
export function sortLapRows(rows: readonly LapRow[], direction: LapSortDirection): LapRow[] {
  const sign = direction === 'ascending' ? 1 : -1;
  return [...rows].sort((a, b) => sign * ((a.lapNumber ?? 0) - (b.lapNumber ?? 0)));
}

function buildLapRows(
  detail: ActivityDetail,
  formatLapSpeed: (speed: number | null) => string,
): { rows: LapRow[]; totalLapTime: number | null } {
  let cumulative = 0;
  let hasCumulative = false;
  const rows: LapRow[] = [];
  for (const lap of detail.laps) {
    const time = lapDuration(lap);
    if (time !== null) {
      cumulative += time;
      hasCumulative = true;
    }
    rows.push({
      id: String(lap.number),
      isSummary: false,
      lapNumber: lap.number,
      laps: String(lap.number),
      time: formatTenthsDuration(time),
      cumulativeTime: hasCumulative ? formatClock(cumulative) : DASH,
      distance: formatDetailedDistance(detail.sport, lap.distance),
      speed: formatLapSpeed(lap.avgSpeed),
      avgGap: formatPace(lap.avgGap),
      avgHr: formatWholeBpm(lap.avgHeartRate),
      maxHr: formatWholeBpm(lap.maxHeartRate),
      ascent: formatElevation(lap.ascent),
      descent: formatElevation(lap.descent),
      avgPower: formatPower(lap.avgPower),
      avgCadence: formatCadence(lap.avgCadence, detail.sport),
    });
  }
  return { rows, totalLapTime: hasCumulative ? cumulative : null };
}

function resolveTotalDistance(detail: ActivityDetail): number | null {
  if (detail.distance !== null && detail.distance > 0) return detail.distance;
  return sumNullable(detail.laps.map((l) => l.distance));
}

function resolveOverallSpeed(
  detail: ActivityDetail,
  totalDistance: number | null,
  totalTime: number | null,
): number | null {
  if (detail.avgSpeed !== null) return detail.avgSpeed;
  if (totalDistance !== null && totalDistance > 0 && totalTime !== null && totalTime > 0) {
    return totalDistance / totalTime;
  }
  return null;
}

function summaryPhysio(detail: ActivityDetail) {
  const { laps } = detail;
  return {
    avgHr: detail.avgHeartRate ?? weightedAverage(laps, (l) => l.avgHeartRate),
    maxHr: detail.maxHeartRate ?? maxNullable(laps.map((l) => l.maxHeartRate)),
    ascent: detail.ascent ?? sumNullable(laps.map((l) => l.ascent)),
    descent: detail.descent ?? sumNullable(laps.map((l) => l.descent)),
    avgPower: detail.avgPower ?? weightedAverage(laps, (l) => l.avgPower),
    avgCadence: detail.avgCadence ?? weightedAverage(laps, (l) => l.avgCadence),
  };
}

function buildSummaryRow(
  detail: ActivityDetail,
  lapTimeSum: number | null,
  formatLapSpeed: (speed: number | null) => string,
): LapRow {
  const totalTime = lapTimeSum ?? detail.timerTime ?? detail.movingTime;
  const totalDistance = resolveTotalDistance(detail);
  const overallSpeed = resolveOverallSpeed(detail, totalDistance, totalTime);
  const physio = summaryPhysio(detail);
  return {
    id: 'summary',
    isSummary: true,
    lapNumber: null,
    laps: 'Summary',
    time: formatTenthsDuration(totalTime),
    cumulativeTime: totalTime !== null ? formatClock(totalTime) : DASH,
    distance: formatDetailedDistance(detail.sport, totalDistance),
    speed: formatLapSpeed(overallSpeed),
    avgGap: DASH,
    avgHr: formatWholeBpm(physio.avgHr),
    maxHr: formatWholeBpm(physio.maxHr),
    ascent: formatElevation(physio.ascent),
    descent: formatElevation(physio.descent),
    avgPower: formatPower(physio.avgPower),
    avgCadence: formatCadence(physio.avgCadence, detail.sport),
  };
}

/** Builds all lap rows (with file-order cumulative time) and the Summary footer row. */
export function lapTable(detail: ActivityDetail): LapTableData {
  const speedCol = lapSpeedFormatter(detail.sport);
  const { rows, totalLapTime } = buildLapRows(detail, speedCol.format);
  return {
    columns: { distance: hasDistance(detail.distance), speedHeader: speedCol.header },
    rows,
    summary: buildSummaryRow(detail, totalLapTime, speedCol.format),
  };
}
