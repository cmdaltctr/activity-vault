// Shared state hook for Heart Rate and Steps preset ranges, Year selector, and Start/End date pickers.
import { useState } from 'react';

import type { HealthRange } from '../../ipc/bindings/HealthRange';
import { hasDateBounds, NO_DATE_BOUNDS, type DateBounds } from './date-bounds';

/** Selector value for "All years" across Heart Rate and Steps filters. */
export const ALL_HEALTH_YEARS = 'all';

/** Type guard for preset `HealthRange` values selectable in the segmented control. */
export function isHealthRange(value: string): value is HealthRange {
  return (
    value === 'day1' ||
    value === 'days7' ||
    value === 'weeks4' ||
    value === 'year1' ||
    value === 'all'
  );
}

export interface HealthDateState {
  range: HealthRange;
  startDate: string | null;
  endDate: string;
  selectedYear: number | null;
  dateRange: DateBounds;
  isSteppable: boolean;
  selectPreset: (preset: HealthRange) => void;
  selectYear: (value: string | null) => void;
  /** `earliestYear` is the first year with data; an open start date begins on its 1 January. */
  selectDateRange: (next: DateBounds, earliestYear: number | null) => void;
  stepBackward: () => void;
  stepForward: () => void;
  resetToToday: () => void;
}

/**
 * Fills the open sides of a Start/End pick: no end date runs to today (or to the start date when
 * it is in the future); no start date begins on 1 January of the first year with data.
 */
export function resolveOpenBounds(
  bounds: DateBounds,
  today: string,
  earliestYear: number | null,
): { start: string; end: string } {
  const end = bounds.end ?? (bounds.start !== null && bounds.start > today ? bounds.start : today);
  if (bounds.start !== null) return { start: bounds.start, end };
  const firstDay = earliestYear === null ? end : `${String(earliestYear).padStart(4, '0')}-01-01`;
  return { start: firstDay < end ? firstDay : end, end };
}

type StepDateFn = (current: string, range: HealthRange, direction: -1 | 1, today: string) => string;

/** Manages preset range (`1 Day`..`All`), `Year` selector, and Start/End date pickers together. */
export function useHealthDateState(today: string, stepDate: StepDateFn): HealthDateState {
  const [range, setRange] = useState<HealthRange>('year1');
  const [startDate, setStartDate] = useState<string | null>(null);
  const [endDate, setEndDate] = useState<string>(today);
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [dateRange, setDateRange] = useState<DateBounds>(NO_DATE_BOUNDS);

  const selectPreset = (preset: HealthRange) => {
    setSelectedYear(null);
    setDateRange(NO_DATE_BOUNDS);
    setStartDate(null);
    if (range === 'custom' || range === 'all' || preset === 'all') {
      setEndDate(today);
    }
    setRange(preset);
  };

  const selectYear = (value: string | null) => {
    setDateRange(NO_DATE_BOUNDS);
    if (value === null || value === ALL_HEALTH_YEARS) {
      setSelectedYear(null);
      setStartDate(null);
      setEndDate(today);
      setRange('all');
      return;
    }
    const year = Number(value);
    if (!Number.isInteger(year)) return;
    const yearStart = `${String(year).padStart(4, '0')}-01-01`;
    const yearEnd = `${String(year).padStart(4, '0')}-12-31`;
    setSelectedYear(year);
    setStartDate(yearStart);
    setEndDate(yearEnd > today ? today : yearEnd);
    setRange('custom');
  };

  const selectDateRange = (next: DateBounds, earliestYear: number | null) => {
    setSelectedYear(null);
    setDateRange(next);
    if (!hasDateBounds(next)) {
      setStartDate(null);
      setEndDate(today);
      setRange('year1');
      return;
    }
    const { start, end } = resolveOpenBounds(next, today, earliestYear);
    setStartDate(start);
    setEndDate(end);
    setRange('custom');
  };

  return {
    range,
    startDate,
    endDate,
    selectedYear,
    dateRange,
    isSteppable: range !== 'all' && range !== 'custom',
    selectPreset,
    selectYear,
    selectDateRange,
    stepBackward: () => {
      setEndDate((current) => stepDate(current, range, -1, today));
    },
    stepForward: () => {
      setEndDate((current) => stepDate(current, range, 1, today));
    },
    resetToToday: () => {
      setEndDate(today);
    },
  };
}
