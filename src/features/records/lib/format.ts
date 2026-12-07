// Pure formatting, tab metadata and filtering helpers for Personal Records (ADR-014).
import type { PersonalRecordRow } from '../../../ipc/bindings/PersonalRecordRow';
import type { PersonalRecordTabCounts } from '../../../ipc/bindings/PersonalRecordTabCounts';
import type { RecordPeriod } from '../../../ipc/bindings/RecordPeriod';
import type { RecordSportGroup } from '../../../ipc/bindings/RecordSportGroup';
import { monthShort } from '../../../shared/lib/dates';
import { sportName } from '../../../shared/lib/sports';
import {
  formatClock,
  oneDecimal,
  paceSecondsPerKm,
  twoDecimals,
  whole,
} from '../../../shared/lib/units';

export type SportIconColor = 'green' | 'orange' | 'blue' | 'cyan' | 'red' | 'purple';

interface RecordTabSpec {
  readonly id: RecordSportGroup;
  readonly label: string;
  readonly countKey: keyof PersonalRecordTabCounts;
  readonly color: SportIconColor;
}

interface RecordPeriodSpec {
  readonly id: RecordPeriod;
  readonly label: string;
}

interface CategoryFilterOption {
  readonly value: string;
  readonly label: string;
}

export const RECORD_TABS: readonly RecordTabSpec[] = [
  { id: 'steps', label: 'Steps', countKey: 'steps', color: 'green' },
  { id: 'running', label: 'Running', countKey: 'running', color: 'orange' },
  { id: 'cycling', label: 'Cycling', countKey: 'cycling', color: 'blue' },
  { id: 'pool_swimming', label: 'Pool Swimming', countKey: 'poolSwimming', color: 'cyan' },
  { id: 'strength', label: 'Strength', countKey: 'strength', color: 'red' },
  { id: 'yoga', label: 'Yoga', countKey: 'yoga', color: 'purple' },
];

export const RECORD_PERIODS: readonly RecordPeriodSpec[] = [
  { id: 'weeks12', label: '12 Weeks' },
  { id: 'months6', label: '6 Months' },
  { id: 'year1', label: '1 Year' },
  { id: 'all_time', label: 'All Time' },
];

export const DEFAULT_SPORT_GROUP: RecordSportGroup = 'running';
export const DEFAULT_PERIOD: RecordPeriod = 'all_time';
export const CATEGORY_FILTER_ALL = 'all';
export const CATEGORY_FILTER_ACHIEVED = 'achieved';

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const pad = (value: number): string => String(value).padStart(2, '0');

/** Type guard for sport-group tab values from Astryx TabList. */
export function isRecordSportGroup(value: string): value is RecordSportGroup {
  return RECORD_TABS.some((tab) => tab.id === value);
}

/** Type guard for period values from Astryx SegmentedControl. */
export function isRecordPeriod(value: string): value is RecordPeriod {
  return RECORD_PERIODS.some((period) => period.id === value);
}

/** Local calendar date in `YYYY-MM-DD` form for personal-record window queries. */
export function todayLocalDate(now: Date = new Date()): string {
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Achieved record count for `group`, or 0 before the first query resolves. */
export function tabCount(
  counts: PersonalRecordTabCounts | undefined,
  group: RecordSportGroup,
): number {
  if (counts === undefined) return 0;
  const spec = RECORD_TABS.find((tab) => tab.id === group);
  return spec === undefined ? 0 : counts[spec.countKey];
}

/** Sport tabs that have at least one achieved record in this profile. */
export function visibleRecordTabs(
  counts: PersonalRecordTabCounts | undefined,
): readonly (typeof RECORD_TABS)[number][] {
  if (counts === undefined) return [];
  return RECORD_TABS.filter((tab) => counts[tab.countKey] > 0);
}

/** Categorical colour matching the sport family in `src/shared/lib/sports.ts`. */
export function sportGroupColor(group: RecordSportGroup): SportIconColor {
  return RECORD_TABS.find((tab) => tab.id === group)?.color ?? 'orange';
}

/** Column heading for pace/speed, or `null` when the tab omits that column. */
export function paceColumnHeader(group: RecordSportGroup): string | null {
  if (group === 'running' || group === 'pool_swimming') return 'Pace';
  if (group === 'cycling') return 'Speed';
  return null;
}

/** Formats a record's primary value, or returns an empty string when unachieved. */
export function formatRecordValue(row: PersonalRecordRow): string {
  if (row.value === null) return '';
  switch (row.unit) {
    case 'duration':
      return formatClock(Math.max(0, row.value));
    case 'distance_km':
      return `${twoDecimals.format(row.value / 1000)} km`;
    case 'distance_m':
    case 'elevation_m':
      return `${whole.format(Math.round(row.value))} m`;
    case 'steps': {
      const count = Math.round(row.value);
      if (row.category === 'longest_streak') {
        return `${whole.format(count)} ${count === 1 ? 'day' : 'days'}`;
      }
      return `${whole.format(count)} ${count === 1 ? 'step' : 'steps'}`;
    }
    case 'calories':
      return `${whole.format(Math.round(row.value))} kcal`;
    case 'days': {
      const count = Math.round(row.value);
      return `${whole.format(count)} ${count === 1 ? 'day' : 'days'}`;
    }
    case 'sessions': {
      const count = Math.round(row.value);
      return `${whole.format(count)} ${count === 1 ? 'session' : 'sessions'}`;
    }
  }
}

/** Formats pace or speed for the active sport tab, or empty string when absent. */
export function formatRecordPaceOrSpeed(
  group: RecordSportGroup,
  paceSpeedMps: number | null,
): string {
  if (paceSpeedMps === null || paceSpeedMps <= 0) return '';
  if (group === 'running') {
    const seconds = paceSecondsPerKm(paceSpeedMps);
    return seconds === null ? '' : `${formatClock(seconds)} /km`;
  }
  if (group === 'pool_swimming') {
    return `${formatClock(100 / paceSpeedMps)} /100 m`;
  }
  if (group === 'cycling') {
    return `${oneDecimal.format(paceSpeedMps * 3.6)} km/h`;
  }
  return '';
}

/** Formats a `YYYY-MM-DD` local date as e.g. `18 Nov 2025`, or empty string when missing. */
export function formatRecordDate(localDate: string | null): string {
  if (localDate === null || localDate === '') return '';
  const match = ISO_DATE_RE.exec(localDate);
  if (match === null) return localDate;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return localDate;
  return `${String(day)} ${monthShort(month)} ${String(year)}`;
}

/** Category filter dropdown options: All Categories, Achieved only, plus each canonical row. */
export function buildCategoryFilterOptions(
  records: readonly PersonalRecordRow[],
): CategoryFilterOption[] {
  return [
    { value: CATEGORY_FILTER_ALL, label: 'All Categories' },
    { value: CATEGORY_FILTER_ACHIEVED, label: 'Achieved only' },
    ...records.map((row) => ({ value: row.category, label: row.label })),
  ];
}

/** Filters canonical record rows by the active category filter selection. */
export function filterRecords(
  records: readonly PersonalRecordRow[],
  filter: string,
): PersonalRecordRow[] {
  if (filter === CATEGORY_FILTER_ALL) return [...records];
  if (filter === CATEGORY_FILTER_ACHIEVED) return records.filter((row) => row.value !== null);
  return records.filter((row) => row.category === filter);
}

/** Display label for the Activity column when a row is achieved. */
export function activityLabel(row: PersonalRecordRow, group: RecordSportGroup): string {
  if (row.activityId !== null) return sportName(row.activitySport ?? '');
  if (row.value === null) return '';
  if (group === 'steps') return 'Daily total';
  if (row.category === 'most_sessions_month') return 'Monthly total';
  if (row.category === 'longest_streak') return 'Daily streak';
  return '';
}
