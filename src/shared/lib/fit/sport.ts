// Sport key rule (spec activity-list "Sport names"; contract in vault-core domain/activity.rs).

/**
 * Converts a FIT profile name from the decoder (camelCase, for example `lapSwimming`) to
 * snake_case (`lap_swimming`). Profile sport and sub-sport names are `[a-z][A-Za-z0-9]*`.
 */
export function snakeCase(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

/**
 * The grouping key and display sub-sport for a session.
 *
 * - A sub-sport that is present and not `generic` is the key (`training/yoga` is `yoga`).
 * - Otherwise the sport is the key (`cycling/generic` is `cycling`).
 * - A missing sport, or a number the SDK has no name for, is `generic` (FIT sport 0), so
 *   the key is never empty.
 */
export function sportNames(
  sport: unknown,
  subSport: unknown,
): { sport: string; subSport: string | null } {
  const sub = typeof subSport === 'string' && subSport !== 'generic' ? snakeCase(subSport) : null;
  const main = typeof sport === 'string' ? snakeCase(sport) : 'generic';
  return { sport: sub ?? main, subSport: sub };
}

const FOOT_SPORTS = new Set([
  'running',
  'walking',
  'hiking',
  'trail_running',
  'treadmill',
  'trail',
  'track',
]);

/** True for foot sports where FIT stores stride cycles/min and the UI shows steps/min (x2). */
export function isFootSport(sport: string, subSport: string | null): boolean {
  return FOOT_SPORTS.has(sport) || (subSport !== null && FOOT_SPORTS.has(subSport));
}

/** Converts a FIT cadence field to steps/min for foot sports or raw rpm otherwise. */
export function normaliseCadence(value: unknown, foot: boolean): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  const scaled = foot ? value * 2 : value;
  return Math.min(65535, Math.round(scaled));
}
