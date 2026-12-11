// Abnormal heart-rate alerts from Garmin Connect JSON (ADR-017): where their markers sit on
// the Heart Rate chart, how the canvas draws them, and the rows of the alerts card.
// Imports uPlot types only, so pure unit tests run without DOM `matchMedia`.
import type uPlot from 'uplot';

import type { AbnormalHrEventRow } from '../../../ipc/bindings/AbnormalHrEventRow';
import { softFill } from '../../../shared/lib/tokens';
import { formatHeartRate } from '../../../shared/lib/units';
import type { HeartRateChartModel } from './chart';
import { formatMinuteOfDay } from './chart';
import { addUtcDays, formatCalendarDate } from '../../../shared/lib/health-range';

/** Astryx token of the markers: the same colour as a `warning` StatusDot in the legend. */
export const ABNORMAL_TOKEN = '--color-icon-warning';

const MINUTES_PER_DAY = 1440;
const MARKER_SIZE = 5;
const LINE_ALPHA = 0.45;

/** Minutes east of UTC on this Mac at `eventUtc` (Unix seconds). */
export function macOffsetMinutes(eventUtc: number): number {
  return -new Date(eventUtc * 1000).getTimezoneOffset();
}

/** Minute of the local day (`0..1439`) of `eventUtc` at `offsetMinutes` east of UTC. */
export function localMinuteOfDay(eventUtc: number, offsetMinutes: number): number {
  const minutes = Math.floor(eventUtc / 60) + offsetMinutes;
  return ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
}

/** Index of the chart bucket (day, week or month) that holds `date`, or `null`. */
function bucketIndex(
  model: Extract<HeartRateChartModel, { kind: 'range' }>,
  date: string,
): number | null {
  const index = model.dates.findIndex((start) => {
    if (model.granularity === 'daily') return start === date;
    if (model.granularity === 'monthly') return start.slice(0, 7) === date.slice(0, 7);
    return start <= date && date < addUtcDays(start, 7);
  });
  return index < 0 ? null : index;
}

/**
 * X values of the markers: the local minute on `1 Day` (alerts of the shown day only), else
 * the index of the day, week or month that holds the alert's Garmin calendar date.
 */
export function abnormalMarkerXs(
  model: HeartRateChartModel,
  events: readonly AbnormalHrEventRow[],
  offsetAt: (eventUtc: number) => number = macOffsetMinutes,
): number[] {
  const xs = new Set<number>();
  for (const event of events) {
    if (model.kind === 'intraday') {
      if (event.calendarDate !== model.date) continue;
      xs.add(localMinuteOfDay(event.eventUtc, offsetAt(event.eventUtc)));
      continue;
    }
    const index = bucketIndex(model, event.calendarDate);
    if (index !== null) xs.add(index);
  }
  return [...xs].sort((a, b) => a - b);
}

/** One row of the "Abnormal Heart Rate Events" card. */
export interface AbnormalEventRow extends Record<string, unknown> {
  key: string;
  date: string;
  time: string;
  hr: string;
  threshold: string;
}

/** Card rows, newest first; a missing threshold is `DASH`. */
export function abnormalEventRows(
  events: readonly AbnormalHrEventRow[],
  offsetAt: (eventUtc: number) => number = macOffsetMinutes,
): AbnormalEventRow[] {
  return [...events]
    .sort((a, b) => b.eventUtc - a.eventUtc)
    .map((event) => ({
      key: `${String(event.eventUtc)}-${String(event.hrValue)}`,
      date: formatCalendarDate(event.calendarDate),
      time: formatMinuteOfDay(localMinuteOfDay(event.eventUtc, offsetAt(event.eventUtc))),
      hr: formatHeartRate(event.hrValue),
      threshold: formatHeartRate(event.thresholdValue),
    }));
}

/** The parts of a uPlot instance the marker hook draws with. */
export type MarkerPlot = Pick<uPlot, 'ctx' | 'valToPos'> & {
  bbox: Pick<uPlot.BBox, 'left' | 'top' | 'width' | 'height'>;
};

/**
 * A uPlot `draw` hook: a faint dashed line through the plot and a small triangle at the top
 * for each marker inside the plot. `pxRatio` is uPlot's canvas pixel ratio.
 */
export function abnormalMarkerHook(
  xs: readonly number[],
  colour: string,
  pxRatio = 1,
): (u: MarkerPlot) => void {
  return (u) => {
    if (xs.length === 0) return;
    const { ctx, bbox } = u;
    const right = bbox.left + bbox.width;
    const pixels = xs
      .map((x) => u.valToPos(x, 'x', true))
      .filter((px) => px >= bbox.left && px <= right);
    const size = MARKER_SIZE * pxRatio;
    ctx.save();
    ctx.strokeStyle = softFill(colour, LINE_ALPHA) ?? colour;
    ctx.fillStyle = colour;
    ctx.lineWidth = pxRatio;
    ctx.setLineDash([3 * pxRatio, 3 * pxRatio]);
    for (const px of pixels) {
      ctx.beginPath();
      ctx.moveTo(px, bbox.top);
      ctx.lineTo(px, bbox.top + bbox.height);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const px of pixels) {
      ctx.beginPath();
      ctx.moveTo(px - size, bbox.top);
      ctx.lineTo(px + size, bbox.top);
      ctx.lineTo(px, bbox.top + size * 1.4);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  };
}
