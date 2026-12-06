// The activity summary as label and value text (spec activity-detail, "Summary").
// How speed shows depends on the sport (`sports.ts`): walking, running and hiking show pace
// in min/km and speed; pool swims show pace in min/100 m and the pool length; every other
// sport shows speed only. With no distance, distance, speed and pace are hidden.
import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import { formatDuration, formatLocalDate, formatLocalTime } from '../../../shared/lib/dates';
import { sport } from '../../../shared/lib/sports';
import {
  DASH,
  formatCalories,
  formatDistance,
  formatElevation,
  formatHeartRate,
  formatPace,
  formatPoolDistance,
  formatSpeed,
  formatSwimPace,
} from '../../../shared/lib/units';

/** One line of the summary. */
interface SummaryItem {
  label: string;
  value: string;
}

/** One headline metric tile at the top of the activity page. */
interface HeroItem extends SummaryItem {
  isAccented?: boolean;
}

/** True when the activity covered some distance. A yoga session of 0 m has none. */
export function hasDistance(metres: number | null): boolean {
  return metres !== null && metres > 0;
}

/** A pool swim shows metres; every other sport shows kilometres. */
export function formatSportDistance(sportKey: string, metres: number | null): string {
  return sport(sportKey).speed === 'swim_pace'
    ? formatPoolDistance(metres)
    : formatDistance(metres);
}

/** Distance, pace and speed lines for the sport. Empty when there is no distance. */
function speedItems(detail: ActivityDetail): SummaryItem[] {
  if (!hasDistance(detail.distance)) return [];
  const distance = { label: 'Distance', value: formatSportDistance(detail.sport, detail.distance) };
  const speed = { label: 'Speed', value: formatSpeed(detail.avgSpeed) };
  switch (sport(detail.sport).speed) {
    case 'pace_and_speed':
      return [distance, { label: 'Pace', value: formatPace(detail.avgSpeed) }, speed];
    case 'swim_pace':
      return [distance, { label: 'Pace', value: formatSwimPace(detail.avgSpeed) }];
    case 'speed':
      return [distance, speed];
  }
}

/** The local start time, flagged when the offset comes from the home time zone (design D4). */
function startTime(detail: ActivityDetail): string {
  const time = formatLocalTime(detail.startTimeUtc, detail.utcOffsetS);
  return detail.offsetEstimated ? `${time} (estimated time zone)` : time;
}

/** Every summary line, in display order. Missing values are a dash. */
export function summaryItems(detail: ActivityDetail): SummaryItem[] {
  const [distance, ...speed] = speedItems(detail);
  const pool =
    sport(detail.sport).speed === 'swim_pace'
      ? [{ label: 'Pool', value: formatPoolDistance(detail.poolLength) }]
      : [];
  return [
    { label: 'Sport', value: sport(detail.sport).name },
    { label: 'Date', value: formatLocalDate(detail.startTimeUtc, detail.utcOffsetS) },
    { label: 'Start time', value: startTime(detail) },
    ...(distance === undefined ? [] : [distance]),
    { label: 'Elapsed time', value: formatDuration(detail.elapsedTime) },
    { label: 'Moving time', value: formatDuration(detail.movingTime) },
    ...speed,
    ...pool,
    { label: 'Ascent', value: formatElevation(detail.ascent) },
    { label: 'Descent', value: formatElevation(detail.descent) },
    { label: 'Avg heart rate', value: formatHeartRate(detail.avgHeartRate) },
    { label: 'Max heart rate', value: formatHeartRate(detail.maxHeartRate) },
    { label: 'Calories', value: formatCalories(detail.calories) },
    { label: 'Watch', value: detail.deviceProduct ?? DASH },
  ];
}

/** Up to four headline metrics for the Apple Fitness hero row. */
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

/** Remaining summary fields shown beneath the hero row without repeating hero metrics. */
export function detailItems(detail: ActivityDetail): SummaryItem[] {
  const shown = new Set(heroItems(detail).map((item) => item.label));
  return summaryItems(detail).filter((item) => !shown.has(item.label));
}

/** Concise subtitle for the activity header: local date, start time and recording watch. */
export function activitySubtitle(detail: ActivityDetail): string {
  const date = formatLocalDate(detail.startTimeUtc, detail.utcOffsetS);
  const parts = [date, startTime(detail)];
  if (detail.deviceProduct !== null) parts.push(detail.deviceProduct);
  return parts.join(' · ');
}
