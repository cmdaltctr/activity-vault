// Where the calendar is: its view (Week, Month, Year) and the date it shows. The profile
// frame holds it, so it outlives the calendar page: opening an activity and going back
// returns to the same month or year. It is not saved, so a restart shows the current month.
import { useState } from 'react';

import type { CalendarViewMode } from '../lib/dates';

export interface CalendarPosition {
  view: CalendarViewMode;
  /** A local date (YYYY-MM-DD) inside the period on screen. */
  anchor: string;
}

/** `null` until the user moves the calendar, so it opens on today's month. */
export function useCalendarPosition() {
  return useState<CalendarPosition | null>(null);
}
