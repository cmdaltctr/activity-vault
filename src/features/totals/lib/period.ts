// Which month or year the totals page shows (spec activity-totals, "Month and year
// navigation"). The page never moves past the current month in the month view or the
// current year in the year view. "Current" comes from the Mac's local clock, read on each
// call, so a page left open over midnight on the last day of a month can move on.
import type { TotalsPeriod } from '../../../ipc/bindings/TotalsPeriod';
import { formatMonthYear } from '../../../shared/lib/dates';

export type TotalsView = 'month' | 'year' | 'all';

/**
 * The selected view and period. The year view uses `year` only, but keeps `month`, so
 * switching back to the month view returns to the same month.
 */
export interface PeriodState {
  view: TotalsView;
  year: number;
  /** 1 to 12. */
  month: number;
}

/** The current local year and month (1 to 12). */
function now(): { year: number; month: number } {
  const date = new Date();
  return { year: date.getFullYear(), month: date.getMonth() + 1 };
}

/** Months since year 0, so two months compare as plain numbers. */
const monthIndex = (year: number, month: number): number => year * 12 + month - 1;

/** The current local month in the month view: what the page opens on. */
export function currentState(): PeriodState {
  return { view: 'month', ...now() };
}

/** True when "next" may move: the state is before the current month or year. */
export function canStepNext(state: PeriodState): boolean {
  if (state.view === 'all') return false;
  const today = now();
  if (state.view === 'year') return state.year < today.year;
  return monthIndex(state.year, state.month) < monthIndex(today.year, today.month);
}

/**
 * One month (month view) or one year (year view) back (`-1`) or on (`1`). A step past the
 * current month or year returns the state unchanged. A step into the current year pulls a
 * later month back to the current month, so the month view never opens in the future.
 */
export function step(state: PeriodState, delta: 1 | -1): PeriodState {
  if (state.view === 'all') return state;
  if (delta === 1 && !canStepNext(state)) return state;
  if (state.view === 'year') {
    const today = now();
    const year = state.year + delta;
    const month = year === today.year ? Math.min(state.month, today.month) : state.month;
    return { view: 'year', year, month };
  }
  const index = monthIndex(state.year, state.month) + delta;
  return { view: 'month', year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** The same period in the other view. */
export function setView(state: PeriodState, view: TotalsView): PeriodState {
  return { ...state, view };
}

/** The `get_totals` input for the state. */
export function toPeriod(state: PeriodState): TotalsPeriod {
  if (state.view === 'all') return { kind: 'range', from: '1970-01-01', to: '2099-12-31' };
  if (state.view === 'year') return { kind: 'year', year: state.year };
  return { kind: 'month', year: state.year, month: state.month };
}

/** Page title: "March 2019" in the month view, "2019" in the year view, or "All time". */
export function periodTitle(state: PeriodState): string {
  if (state.view === 'all') return 'All time';
  return state.view === 'year' ? String(state.year) : formatMonthYear(state.year, state.month);
}
