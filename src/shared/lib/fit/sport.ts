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
  return { sport: sub ?? fitSportName(sport), subSport: sub };
}

/**
 * The FIT sport of a session in snake_case (`running`, `fitness_equipment`), or `generic`
 * when it is missing or a number the SDK has no name for. Unlike the grouping key, it keeps
 * the parent sport when a sub-sport is set.
 */
export function fitSportName(sport: unknown): string {
  return typeof sport === 'string' ? snakeCase(sport) : 'generic';
}

// FIT sports done on foot (FIT SDK 21.223 profile). Mountaineering is on foot too, and the
// sport map already shows it with hiking (pace and steps/min).
const FOOT_SPORTS = new Set(['running', 'walking', 'hiking', 'mountaineering']);

// FIT sports that do not say how the body moves, so the sub-sport decides: a treadmill run
// can be written as `fitness_equipment/treadmill`.
const OPEN_SPORTS = new Set(['generic', 'fitness_equipment']);

// Sub-sports the FIT profile lists for running, and for walking.
const RUN_SUB_SPORTS = new Set([
  'treadmill',
  'street',
  'trail',
  'track',
  'indoor_running',
  'obstacle',
  'ultra',
]);
const WALK_SUB_SPORTS = new Set(['indoor_walking', 'casual_walking', 'speed_walking']);

function openSubSportIn(
  set: ReadonlySet<string>,
  fitSport: string,
  subSport: string | null,
): boolean {
  return subSport !== null && OPEN_SPORTS.has(fitSport) && set.has(subSport);
}

/**
 * True for a run. `fitSport` is the FIT sport from `fitSportName`, not the grouping key, so
 * `running/indoor_running` and `running/virtual_activity` are runs and
 * `cycling/virtual_activity` is not.
 */
export function isRunSport(fitSport: string, subSport: string | null): boolean {
  return fitSport === 'running' || openSubSportIn(RUN_SUB_SPORTS, fitSport, subSport);
}

/**
 * True for foot sports, where FIT stores stride cycles/min and the UI shows steps/min (x2).
 * `fitSport` is the FIT sport from `fitSportName`, not the grouping key.
 */
export function isFootSport(fitSport: string, subSport: string | null): boolean {
  return (
    FOOT_SPORTS.has(fitSport) ||
    isRunSport(fitSport, subSport) ||
    openSubSportIn(WALK_SUB_SPORTS, fitSport, subSport)
  );
}

/** Converts a FIT cadence field to steps/min for foot sports or raw rpm otherwise. */
export function normaliseCadence(value: unknown, foot: boolean): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  const scaled = foot ? value * 2 : value;
  return Math.min(65535, Math.round(scaled));
}
