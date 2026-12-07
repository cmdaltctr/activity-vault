// Pure formatting and grouping helpers for the activity detail Stats tab.
import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import { formatLapDuration } from '../../../shared/lib/dates';
import { sport } from '../../../shared/lib/sports';
import {
  DASH,
  formatCalories,
  formatElevation,
  formatHeartRate,
  formatPace,
  formatPoolDistance,
  formatSpeed,
  formatSwimPace,
} from '../../../shared/lib/units';

export type HrUnit = 'bpm' | 'pct' | 'zone';
export type SpeedUnit = 'pace' | 'speed';

export interface StatEntry {
  label: string;
  value: string;
}

interface StatsColumns {
  overview: StatEntry[];
  trainingEffect: StatEntry[];
  heartRate: StatEntry[];
  timing: StatEntry[];
  elevation: StatEntry[];
  pool: StatEntry[] | null;
  paceSpeed: StatEntry[];
  cadence: StatEntry[];
  power: StatEntry[] | null;
}

const oneDecimal = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const twoDecimals = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const whole = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });

/** True for walking, running and hiking sports whose cadence is measured in steps/min. */
function isFootSport(sportKey: string): boolean {
  return sport(sportKey).speed === 'pace_and_speed';
}

/** True for pool and open-water swimming sports whose pace is min/100 m. */
export function isSwimSport(sportKey: string): boolean {
  return (
    sport(sportKey).speed === 'swim_pace' || sportKey === 'swimming' || sportKey === 'open_water'
  );
}

/** Default Pace/Speed mode: Pace for walking, running, hiking and swimming; Speed otherwise. */
export function defaultSpeedUnit(sportKey: string): SpeedUnit {
  return isFootSport(sportKey) || isSwimSport(sportKey) ? 'pace' : 'speed';
}

/** Distance with Garmin-style precision: whole metres for pool swims, 2-decimal km otherwise. */
export function formatDetailedDistance(sportKey: string, metres: number | null): string {
  if (metres === null || metres <= 0) return DASH;
  if (sport(sportKey).speed === 'swim_pace') return formatPoolDistance(metres);
  return `${twoDecimals.format(metres / 1000)} km`;
}

/** Garmin Training Effect rating on the 0.0 to 5.0 scale. */
export function formatTrainingEffect(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return DASH;
  let label = 'Overreaching';
  if (value < 1.0) label = 'No Benefit';
  else if (value < 2.0) label = 'Minor';
  else if (value < 3.0) label = 'Maintaining';
  else if (value < 4.0) label = 'Improving';
  else if (value < 5.0) label = 'Highly Improving';
  return `${oneDecimal.format(value)} ${label}`;
}

/** Maximum heart rate used for % of Max and fallback zone boundaries. */
export function resolveMaxHeartRate(
  detail: Pick<ActivityDetail, 'hrZones' | 'maxHeartRate'>,
): number {
  const zonedMax = detail.hrZones?.maxHeartRate;
  if (zonedMax !== null && zonedMax !== undefined && zonedMax > 0) return zonedMax;
  return Math.max(detail.maxHeartRate ?? 0, 190);
}

function zoneNumberForBpm(
  bpm: number,
  detail: Pick<ActivityDetail, 'hrZones' | 'maxHeartRate'>,
): string {
  const zones = detail.hrZones?.zones ?? [];
  const boundaries =
    zones.length > 0
      ? [...zones].sort((a, b) => a.zone - b.zone).map((z) => ({ zone: z.zone, minBpm: z.minBpm }))
      : [0.5, 0.6, 0.7, 0.8, 0.9].map((ratio, index) => ({
          zone: index + 1,
          minBpm: Math.round(resolveMaxHeartRate(detail) * ratio),
        }));
  const first = boundaries[0];
  if (first === undefined || bpm < first.minBpm) return '< Z1';
  let matched = first.zone;
  for (const bound of boundaries) {
    if (bpm >= bound.minBpm) matched = bound.zone;
  }
  return `Z${String(matched)}`;
}

/** Heart rate formatted as bpm, % of max HR, or HR zone (`Z1`–`Z5`). */
export function formatHeartRateByUnit(
  bpm: number | null,
  unit: HrUnit,
  detail: Pick<ActivityDetail, 'hrZones' | 'maxHeartRate'>,
): string {
  if (bpm === null || bpm <= 0) return DASH;
  if (unit === 'bpm') return formatHeartRate(bpm);
  if (unit === 'pct') {
    const pct = Math.round((bpm / resolveMaxHeartRate(detail)) * 100);
    return `${String(pct)}%`;
  }
  return zoneNumberForBpm(bpm, detail);
}

/** Speed formatted as Pace (min/km or min/100 m for swims) or Speed (km/h). */
export function formatSpeedMetric(
  metresPerSecond: number | null,
  unit: SpeedUnit,
  sportKey: string,
): string {
  if (unit === 'speed') return formatSpeed(metresPerSecond);
  return isSwimSport(sportKey) ? formatSwimPace(metresPerSecond) : formatPace(metresPerSecond);
}

/** Cadence formatted as `spm` for foot sports or `rpm` for cycling and other sports. */
export function formatCadence(value: number | null, sportKey: string): string {
  if (value === null || value <= 0) return DASH;
  const suffix = isFootSport(sportKey) ? 'spm' : 'rpm';
  return `${whole.format(value)} ${suffix}`;
}

/** Whole step count with thousand separators, or a dash. */
export function formatSteps(steps: number | null): string {
  if (steps === null || steps <= 0) return DASH;
  return whole.format(steps);
}

/** Power in whole watts, or a dash. */
export function formatPower(watts: number | null): string {
  if (watts === null || watts <= 0) return DASH;
  return `${whole.format(watts)} W`;
}

/** Builds all four grouped columns for the Garmin Connect-style Stats tab. */
export function buildStatsColumns(
  detail: ActivityDetail,
  hrUnit: HrUnit,
  speedUnit: SpeedUnit,
): StatsColumns {
  const movingSpeed =
    detail.distance !== null &&
    detail.distance > 0 &&
    detail.movingTime !== null &&
    detail.movingTime > 0
      ? detail.distance / detail.movingTime
      : detail.avgSpeed;

  const isPool =
    sport(detail.sport).speed === 'swim_pace' ||
    detail.poolLength !== null ||
    detail.numLengths !== null;
  const hasPower = detail.avgPower !== null || detail.maxPower !== null;

  return {
    overview: [
      { label: 'Distance', value: formatDetailedDistance(detail.sport, detail.distance) },
      { label: 'Calories', value: formatCalories(detail.calories) },
    ],
    trainingEffect: [
      { label: 'Aerobic', value: formatTrainingEffect(detail.aerobicTrainingEffect) },
      { label: 'Anaerobic', value: formatTrainingEffect(detail.anaerobicTrainingEffect) },
    ],
    heartRate: [
      { label: 'Avg HR', value: formatHeartRateByUnit(detail.avgHeartRate, hrUnit, detail) },
      { label: 'Max HR', value: formatHeartRateByUnit(detail.maxHeartRate, hrUnit, detail) },
    ],
    timing: [
      { label: 'Time', value: formatLapDuration(detail.timerTime ?? detail.movingTime) },
      { label: 'Moving Time', value: formatLapDuration(detail.movingTime) },
      { label: 'Elapsed Time', value: formatLapDuration(detail.elapsedTime) },
    ],
    elevation: [
      { label: 'Ascent', value: formatElevation(detail.ascent) },
      { label: 'Total Descent', value: formatElevation(detail.descent) },
      { label: 'Min Elev', value: formatElevation(detail.minAltitude) },
      { label: 'Max Elev', value: formatElevation(detail.maxAltitude) },
    ],
    pool: isPool
      ? [
          { label: 'Pool', value: formatPoolDistance(detail.poolLength) },
          {
            label: 'Lengths',
            value: detail.numLengths !== null ? whole.format(detail.numLengths) : DASH,
          },
        ]
      : null,
    paceSpeed:
      speedUnit === 'pace'
        ? [
            { label: 'Avg Pace', value: formatSpeedMetric(detail.avgSpeed, 'pace', detail.sport) },
            {
              label: 'Avg Moving Pace',
              value: formatSpeedMetric(movingSpeed, 'pace', detail.sport),
            },
            { label: 'Best Pace', value: formatSpeedMetric(detail.maxSpeed, 'pace', detail.sport) },
          ]
        : [
            {
              label: 'Avg Speed',
              value: formatSpeedMetric(detail.avgSpeed, 'speed', detail.sport),
            },
            {
              label: 'Avg Moving Speed',
              value: formatSpeedMetric(movingSpeed, 'speed', detail.sport),
            },
            {
              label: 'Max Speed',
              value: formatSpeedMetric(detail.maxSpeed, 'speed', detail.sport),
            },
          ],
    cadence: [
      { label: 'Avg Cadence', value: formatCadence(detail.avgCadence, detail.sport) },
      { label: 'Max Cadence', value: formatCadence(detail.maxCadence, detail.sport) },
      { label: 'Steps', value: formatSteps(detail.steps) },
    ],
    power: hasPower
      ? [
          { label: 'Avg Power', value: formatPower(detail.avgPower) },
          { label: 'Max Power', value: formatPower(detail.maxPower) },
        ]
      : null,
  };
}
