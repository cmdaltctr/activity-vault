// Shared state hook for Heart Rate and Steps preset ranges, Year selector, and Dates range picker.
import type { DateRange } from '@astryxdesign/core/DateRangeInput';
import { useState } from 'react';

import type { HealthRange } from '../../ipc/bindings/HealthRange';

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
  dateRange: DateRange | null;
  isSteppable: boolean;
  selectPreset: (preset: HealthRange) => void;
  selectYear: (value: string | null) => void;
  selectDateRange: (next: DateRange | null) => void;
  stepBackward: () => void;
  stepForward: () => void;
  resetToToday: () => void;
}

type StepDateFn = (current: string, range: HealthRange, direction: -1 | 1, today: string) => string;

/** Manages preset range (`1 Day`..`All`), `Year` selector, and `Dates` range picker together. */
export function useHealthDateState(today: string, stepDate: StepDateFn): HealthDateState {
  const [range, setRange] = useState<HealthRange>('year1');
  const [startDate, setStartDate] = useState<string | null>(null);
  const [endDate, setEndDate] = useState<string>(today);
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [dateRange, setDateRange] = useState<DateRange | null>(null);

  const selectPreset = (preset: HealthRange) => {
    setSelectedYear(null);
    setDateRange(null);
    setStartDate(null);
    if (range === 'custom' || range === 'all' || preset === 'all') {
      setEndDate(today);
    }
    setRange(preset);
  };

  const selectYear = (value: string | null) => {
    setDateRange(null);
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

  const selectDateRange = (next: DateRange | null) => {
    setSelectedYear(null);
    setDateRange(next);
    if (next === null) {
      setStartDate(null);
      setEndDate(today);
      setRange('year1');
      return;
    }
    setStartDate(next.start);
    setEndDate(next.end);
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
