// Start and end dates picked separately (flight-picker style) for the Activities, Heart Rate
// and Steps filters. A missing side means "no limit on that side".
import type { ISODateString } from '@astryxdesign/core/Calendar';

/** Local days, both included (`YYYY-MM-DD`). `null` leaves that side open. */
export interface DateBounds {
  start: ISODateString | null;
  end: ISODateString | null;
}

export const NO_DATE_BOUNDS: DateBounds = { start: null, end: null };

/** True when the user picked a start date, an end date or both. */
export function hasDateBounds(bounds: DateBounds): boolean {
  return bounds.start !== null || bounds.end !== null;
}

/**
 * A new start date. If it falls after the current end date, the end date is cleared so the
 * user picks it again, as in a flight picker. ISO dates compare correctly as strings.
 */
export function withStart(bounds: DateBounds, start: ISODateString | null): DateBounds {
  const end = start !== null && bounds.end !== null && bounds.end < start ? null : bounds.end;
  return { start, end };
}

/** `YYYY-MM-DD` as `DD/MM/YY`, the text shown in the Start date and End date inputs. */
export function formatDayMonthYear(value: ISODateString): string {
  const [year, month, day] = value.split('-');
  return `${day ?? ''}/${month ?? ''}/${(year ?? '').slice(-2)}`;
}

/** A new end date. The End date input stops the user picking one before the start date. */
export function withEnd(bounds: DateBounds, end: ISODateString | null): DateBounds {
  return { start: bounds.start, end };
}
