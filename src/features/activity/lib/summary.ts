// Headline metrics and subtitle for the activity header (spec activity-detail, "Summary").
import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import { formatDuration, formatLocalDate, formatLocalTime } from '../../../shared/lib/dates';
import { sport } from '../../../shared/lib/sports';
import {
  formatCalories,
  formatDistance,
  formatHeartRate,
  formatPace,
  formatPoolDistance,
  formatSpeed,
  formatSwimPace,
} from '../../../shared/lib/units';

/** One headline metric tile at the top of the activity page. */
interface HeroItem {
  label: string;
  value: string;
  isAccented?: boolean;
}

/** True when the activity covered some distance. A yoga session of 0 m has none. */
export function hasDistance(metres: number | null): boolean {
  return metres !== null && metres > 0;
}

/** A pool swim shows metres; every other sport shows kilometres. */
function formatSportDistance(sportKey: string, metres: number | null): string {
  return sport(sportKey).speed === 'swim_pace'
    ? formatPoolDistance(metres)
    : formatDistance(metres);
}

/** The local start time, flagged when the offset comes from the home time zone (design D4). */
function startTime(detail: ActivityDetail): string {
  const time = formatLocalTime(detail.startTimeUtc, detail.utcOffsetS);
  return detail.offsetEstimated ? `${time} (estimated time zone)` : time;
}

/** Up to four headline metrics for the top hero row. */
export function heroItems(detail: ActivityDetail): HeroItem[] {
  if (!hasDistance(detail.distance)) {
    return [
      { label: 'Moving time', value: formatDuration(detail.movingTime), isAccented: true },
      { label: 'Elapsed time', value: formatDuration(detail.elapsedTime) },
      { label: 'Avg heart rate', value: formatHeartRate(detail.avgHeartRate) },
      { label: 'Calories', value: formatCalories(detail.calories) },
    ];
  }
  const speed = sport(detail.sport).speed;
  const primarySpeed =
    speed === 'swim_pace'
      ? { label: 'Pace', value: formatSwimPace(detail.avgSpeed) }
      : speed === 'pace_and_speed'
        ? { label: 'Pace', value: formatPace(detail.avgSpeed) }
        : { label: 'Speed', value: formatSpeed(detail.avgSpeed) };
  return [
    {
      label: 'Distance',
      value: formatSportDistance(detail.sport, detail.distance),
      isAccented: true,
    },
    { label: 'Moving time', value: formatDuration(detail.movingTime) },
    primarySpeed,
    { label: 'Avg heart rate', value: formatHeartRate(detail.avgHeartRate) },
  ];
}

/** Concise subtitle for the activity header: local date, start time and recording watch. */
export function activitySubtitle(detail: ActivityDetail): string {
  const date = formatLocalDate(detail.startTimeUtc, detail.utcOffsetS);
  const parts = [date, startTime(detail)];
  if (detail.deviceProduct !== null) parts.push(detail.deviceProduct);
  return parts.join(' · ');
}
