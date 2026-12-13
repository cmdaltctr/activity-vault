// Shared types for the FIT decoder and normaliser.
import type { ParsedActivity } from '../../../ipc/bindings/ParsedActivity';
import type { ParsedMonitoring } from '../../../ipc/bindings/ParsedMonitoring';

/**
 * One decoded FIT message as the `@garmin/fitsdk` Decoder returns it with default options:
 * enums as camelCase strings, `date_time` fields as `Date`, `local_date_time` as FIT-epoch
 * seconds, scale and offset applied, absent fields left out. The SDK's own types declare
 * enums as numbers, so the normaliser checks each value at run time instead.
 */
export type FitMesg = Readonly<Record<string, unknown>>;

/** The message lists the normaliser reads. */
export interface DecodedMessages {
  readonly fileIdMesgs?: readonly FitMesg[];
  readonly activityMesgs?: readonly FitMesg[];
  readonly sessionMesgs?: readonly FitMesg[];
  readonly lapMesgs?: readonly FitMesg[];
  readonly recordMesgs?: readonly FitMesg[];
  readonly timeInZoneMesgs?: readonly FitMesg[];
  readonly zonesTargetMesgs?: readonly FitMesg[];
  readonly monitoringInfoMesgs?: readonly FitMesg[];
  readonly monitoringMesgs?: readonly FitMesg[];
  readonly monitoringHrDataMesgs?: readonly FitMesg[];
}

/**
 * What decoding one file gives: an activity or monitoring payload to save, a file to skip, or
 * damage. An activity file gives one `ParsedActivity` per session (leg), in start-time order:
 * a single-session file gives a list of one (design D1).
 */
export type DecodeResult =
  | { kind: 'activity'; activities: ParsedActivity[] }
  | { kind: 'monitoring'; monitoring: ParsedMonitoring }
  | { kind: 'not_activity' }
  | { kind: 'damaged'; reason: string };

/** A decoded activity that lacks data the app needs. The normaliser reports it as damaged. */
export class FitDataError extends Error {}

/** Finite numbers pass; anything else (absent, string, NaN) is null. */
export function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
