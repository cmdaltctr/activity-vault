// Number formats for the UI (AGENTS.md section 10; specs activity-list "Units",
// activity-detail "Summary" and "Laps", activity-totals). Values arrive in SI units:
// metres, metres per second, seconds, beats per minute, kilocalories.

/** The one mark for a missing value in every table and summary (an en dash). */
export const DASH = '–';

/** Below this speed in m/s there is no pace: a gap, not a huge number (design D9). */
export const MIN_PACE_SPEED = 0.5;

export const oneDecimal = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
export const twoDecimals = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
export const whole = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });

const pad = (value: number): string => String(value).padStart(2, '0');

/**
 * Seconds as m:ss, or h:mm:ss from one hour, rounded to the nearest second ("5:23",
 * "1:02:03"). Used for paces and lap durations.
 */
export function formatClock(seconds: number): string {
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const rest = pad(total % 60);
  if (hours === 0) return `${String(minutes)}:${rest}`;
  return `${String(hours)}:${pad(minutes)}:${rest}`;
}

/** Distance in kilometres with one decimal ("12.3 km"). Missing or 0 m is a dash. */
export function formatDistance(metres: number | null): string {
  if (metres === null || metres <= 0) return DASH;
  return `${oneDecimal.format(metres / 1000)} km`;
}

/** Pool swim distance in whole metres ("630 m"). Missing or 0 m is a dash. */
export function formatPoolDistance(metres: number | null): string {
  if (metres === null || metres <= 0) return DASH;
  return `${whole.format(metres)} m`;
}

/** Speed in km/h with one decimal ("25.3 km/h"). Missing or 0 is a dash. */
export function formatSpeed(metresPerSecond: number | null): string {
  if (metresPerSecond === null || metresPerSecond <= 0) return DASH;
  return `${oneDecimal.format(metresPerSecond * 3.6)} km/h`;
}

/**
 * Pace in seconds per kilometre, for pace charts and the summary. `null` (a gap) when the
 * speed is missing or below `MIN_PACE_SPEED`.
 */
export function paceSecondsPerKm(metresPerSecond: number | null): number | null {
  if (metresPerSecond === null || metresPerSecond < MIN_PACE_SPEED) return null;
  return 1000 / metresPerSecond;
}

/** Pace in min/km ("5:23 min/km"). Missing or below 0.5 m/s is a dash. */
export function formatPace(metresPerSecond: number | null): string {
  const seconds = paceSecondsPerKm(metresPerSecond);
  if (seconds === null) return DASH;
  return `${formatClock(seconds)} min/km`;
}

/** Pool swim pace in min/100 m ("2:05 min/100 m"). Missing or 0 is a dash. */
export function formatSwimPace(metresPerSecond: number | null): string {
  if (metresPerSecond === null || metresPerSecond <= 0) return DASH;
  return `${formatClock(100 / metresPerSecond)} min/100 m`;
}

/** Ascent, descent or altitude in whole metres ("1,235 m"). 0 m is a real value. */
export function formatElevation(metres: number | null): string {
  if (metres === null) return DASH;
  return `${whole.format(metres)} m`;
}

/** Heart rate in whole beats per minute ("142 bpm"). Missing or 0 is a dash, not zero. */
export function formatHeartRate(bpm: number | null): string {
  if (bpm === null || bpm <= 0) return DASH;
  return `${whole.format(bpm)} bpm`;
}

/** Energy in whole kilocalories ("1,234 kcal"). */
export function formatCalories(kilocalories: number | null): string {
  if (kilocalories === null) return DASH;
  return `${whole.format(kilocalories)} kcal`;
}
