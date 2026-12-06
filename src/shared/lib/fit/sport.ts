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
