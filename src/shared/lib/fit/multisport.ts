// The multisport kind of a file with several sessions (design D9). Pure: no I/O.
import type { MultisportKind } from '../../../ipc/bindings/MultisportKind';
import { fitSportName } from './sport';

const TRIATHLON = ['swimming', 'cycling', 'running'] as const;
const DUATHLON = ['running', 'cycling', 'running'] as const;

function sameSports(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((sport, i) => sport === b[i]);
}

/**
 * The kind from the legs' FIT sports in start-time order: each entry is a session's `sport`
 * as decoded (or already passed through `fitSportName`). `transition` legs are ignored.
 *
 * - swimming, cycling, running: `triathlon`; running, cycling, running: `duathlon`.
 * - Any other set of two or more sessions: `multisport`.
 * - A single session (or none): null.
 */
export function multisportKind(sports: readonly unknown[]): MultisportKind | null {
  if (sports.length < 2) return null;
  const legs = sports.map(fitSportName).filter((sport) => sport !== 'transition');
  if (sameSports(legs, TRIATHLON)) return 'triathlon';
  if (sameSports(legs, DUATHLON)) return 'duathlon';
  return 'multisport';
}
