// Text for the Sleep page tiles, chart title and the 1 Day night card.
import type { HealthGranularity } from '../../../ipc/bindings/HealthGranularity';
import type { SleepNightDetail } from '../../../ipc/bindings/SleepNightDetail';
import type { SleepSummary } from '../../../ipc/bindings/SleepSummary';
import { formatDuration } from '../../../shared/lib/dates';
import { DASH } from '../../../shared/lib/units';

export interface SleepTile {
  label: string;
  value: string;
}

/** Average night and each stage as h:mm; a stage the watch never recorded is a dash. */
export function stageTiles(summary: SleepSummary): SleepTile[] {
  return [
    { label: 'Avg Sleep', value: formatDuration(summary.avgTotalS) },
    { label: 'Deep', value: formatDuration(summary.avgDeepS) },
    { label: 'Light', value: formatDuration(summary.avgLightS) },
    { label: 'REM', value: formatDuration(summary.avgRemS) },
    { label: 'Awake', value: formatDuration(summary.avgAwakeS) },
  ];
}

/** Chart heading for the bucket size the query returned. */
export function chartTitle(granularity: HealthGranularity): string {
  if (granularity === 'weekly') return 'Weekly Averages';
  if (granularity === 'monthly') return 'Monthly Averages';
  return 'Nightly Sleep';
}

/** Unix seconds as the Mac's local `HH:MM`, for display only (grouping uses calendar dates). */
function localClock(utcSeconds: number | null): string {
  if (utcSeconds === null) return DASH;
  const at = new Date(utcSeconds * 1000);
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
}

/** Bedtime, wake time and time in bed for the 1 Day view, or `null` without a night. */
export function nightTimes(
  night: SleepNightDetail | null,
): { bedtime: string; wake: string; inBed: string } | null {
  if (night === null) return null;
  const { sleepStartUtc: start, sleepEndUtc: end } = night;
  return {
    bedtime: localClock(start),
    wake: localClock(end),
    inBed: start === null || end === null || end < start ? DASH : formatDuration(end - start),
  };
}

/** Garmin's confirmation code in plain words (`ENHANCED_CONFIRMED_FINAL` → `Enhanced confirmed final`). */
export function confirmationLabel(code: string | null): string | null {
  const words = (code ?? '').trim().toLowerCase().replaceAll('_', ' ');
  return words === '' ? null : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}
