// The laps table as display text (spec activity-detail, "Laps"). Each lap shows its number,
// distance, duration as m:ss (h:mm:ss from one hour), pace or speed as the summary shows it
// for the sport, and average heart rate. An activity with no distance has no distance or
// speed column.
import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import type { ActivityLap } from '../../../ipc/bindings/ActivityLap';
import { formatLapDuration } from '../../../shared/lib/dates';
import { sport } from '../../../shared/lib/sports';
import {
  formatHeartRate,
  formatPace,
  formatSpeed,
  formatSwimPace,
} from '../../../shared/lib/units';
import { formatSportDistance, hasDistance } from './summary';

/** One lap as display text. Missing values are a dash. */
export type LapRow = {
  id: number;
  number: string;
  distance: string;
  duration: string;
  speed: string;
  heartRate: string;
};

/** Which optional columns show, and the speed column's header. */
export interface LapColumns {
  distance: boolean;
  speed: 'Pace' | 'Speed' | null;
}

interface LapTable {
  columns: LapColumns;
  /** Every lap, in file order. Empty when the activity has no laps. */
  rows: LapRow[];
}

/** The speed column's header and formatter for a sport. */
function speedColumn(sportKey: string): [LapColumns['speed'], (speed: number | null) => string] {
  switch (sport(sportKey).speed) {
    case 'pace_and_speed':
      return ['Pace', formatPace];
    case 'swim_pace':
      return ['Pace', formatSwimPace];
    case 'speed':
      return ['Speed', formatSpeed];
  }
}

/**
 * The laps table of an activity. The duration is the lap's moving time (timer time when
 * the file has none), the time its pace is worked out from.
 */
export function lapTable(detail: ActivityDetail): LapTable {
  const [speedHeader, formatLapSpeed] = speedColumn(detail.sport);
  const withDistance = hasDistance(detail.distance);
  const toRow = (lap: ActivityLap): LapRow => ({
    id: lap.number,
    number: String(lap.number),
    distance: formatSportDistance(detail.sport, lap.distance),
    duration: formatLapDuration(lap.movingTime),
    speed: formatLapSpeed(lap.avgSpeed),
    heartRate: formatHeartRate(lap.avgHeartRate),
  });
  return {
    columns: { distance: withDistance, speed: withDistance ? speedHeader : null },
    rows: detail.laps.map(toRow),
  };
}
