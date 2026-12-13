// Splits a decoded activity file into one group of messages per session (design D1). Pure: no I/O.
import { dateToUnixSeconds } from './time';
import { FitDataError, numberOrNull, type DecodedMessages, type FitMesg } from './types';

/** One session (leg) of an activity file and the messages that belong to it. */
export interface SessionGroup {
  /** The session message: sport, totals and summary fields of this leg. */
  readonly session: FitMesg;
  /** Position in start-time order, from 0. File order breaks ties. */
  readonly sessionIndex: number;
  /** The session start in Unix seconds. */
  readonly startTimeUtc: number;
  /**
   * The `referenceIndex` of this leg's own session `time_in_zone` message: the session's
   * `messageIndex`, or its position in `sessionMesgs` when absent. Null for a single-session
   * file, where any `time_in_zone` message may be used (pass it to `buildHrZones`).
   */
  readonly zoneReference: number | null;
  /** This leg's lap messages, in decoded order. */
  readonly laps: readonly FitMesg[];
  /** This leg's record messages, in decoded order. */
  readonly records: readonly FitMesg[];
}

interface Leg {
  readonly session: FitMesg;
  readonly position: number;
  readonly start: number;
}

/** A leg's time span. `nextStart` is the next leg's start, or Infinity for the last leg. */
interface Span {
  readonly start: number;
  readonly end: number;
  readonly nextStart: number;
}

interface LapRange {
  readonly first: number;
  readonly count: number;
}

/** Sessions sorted by start time, ties in file order. Throws when one has no start time. */
function sortedLegs(sessions: readonly FitMesg[]): Leg[] {
  const legs = sessions.map((session, position) => {
    const start = dateToUnixSeconds(session.startTime);
    if (start === null) throw new FitDataError('The activity has no start time.');
    return { session, position, start };
  });
  // Array.prototype.sort is stable, so equal start times keep file order.
  return legs.sort((a, b) => a.start - b.start);
}

/**
 * End: start + elapsed time rounded up to the whole second, else the summary timestamp, else
 * the next start. Record times are whole seconds but the elapsed time has milliseconds: in a
 * real Fenix 3 HR file the last record sat 0.076 s after the unrounded end (docs/research.md).
 */
function legEnd(leg: Leg, nextStart: number): number {
  const elapsed = numberOrNull(leg.session.totalElapsedTime);
  if (elapsed !== null) return leg.start + Math.ceil(elapsed);
  return dateToUnixSeconds(leg.session.timestamp) ?? nextStart;
}

function legSpans(legs: readonly Leg[]): Span[] {
  return legs.map((leg, i) => {
    const nextStart = legs[i + 1]?.start ?? Infinity;
    return { start: leg.start, end: legEnd(leg, nextStart), nextStart };
  });
}

/** A time on a boundary belongs to the leg that starts there; an overlap goes to the later leg. */
function inSpan(t: number | null, span: Span): boolean {
  return t !== null && span.start <= t && t <= span.end && t < span.nextStart;
}

/** Messages per leg by their time; a message outside every span belongs to no leg. */
function placeByTime(
  mesgs: readonly FitMesg[],
  timeOf: (mesg: FitMesg) => number | null,
  spans: readonly Span[],
): FitMesg[][] {
  const timed = mesgs.map((mesg) => ({ mesg, t: timeOf(mesg) }));
  return spans.map((span) => timed.filter(({ t }) => inSpan(t, span)).map(({ mesg }) => mesg));
}

function lapStartTime(lap: FitMesg): number {
  const start = dateToUnixSeconds(lap.startTime);
  if (start === null) throw new FitDataError('A lap in the file has no start time.');
  return start;
}

function isWholeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

/** The session's lap range, or null when an index is missing, not whole, or outside the list. */
function lapRange(session: FitMesg, lapCount: number): LapRange | null {
  const first = session.firstLapIndex;
  const count = session.numLaps;
  if (!isWholeNumber(first) || !isWholeNumber(count)) return null;
  if (first < 0 || count < 0 || first + count > lapCount) return null;
  return { first, count };
}

function overlaps(a: LapRange, b: LapRange): boolean {
  return a.first < b.first + b.count && b.first < a.first + a.count;
}

/** Every leg's lap range when all are valid and none overlap (Garmin's Skip/Take), else null. */
function lapRanges(legs: readonly Leg[], lapCount: number): LapRange[] | null {
  const ranges: LapRange[] = [];
  for (const leg of legs) {
    const range = lapRange(leg.session, lapCount);
    if (range === null) return null;
    ranges.push(range);
  }
  const clash = ranges.some((a, i) => ranges.slice(i + 1).some((b) => overlaps(a, b)));
  return clash ? null : ranges;
}

/** Laps per leg: by index when every session has a valid range, else by start time. */
function lapsPerLeg(
  legs: readonly Leg[],
  laps: readonly FitMesg[],
  spans: readonly Span[],
): FitMesg[][] {
  const ranges = lapRanges(legs, laps.length);
  if (ranges === null) return placeByTime(laps, lapStartTime, spans);
  return ranges.map(({ first, count }) => laps.slice(first, first + count));
}

/**
 * Splits an activity file into one group per session, in start-time order (design D1).
 *
 * - One session: it gets every record and lap, as before the split existed.
 * - Several sessions: a record or lap (by start time) at `t` belongs to leg `i` when
 *   `start_i <= t <= end_i` and `t < start_{i+1}`. Laps go by `firstLapIndex`/`numLaps`
 *   instead when every session has a valid, non-overlapping range.
 *
 * Throws a FitDataError when the file has no session, a session has no start time, or a lap
 * that must be placed by time has no start time.
 */
export function splitSessions(messages: DecodedMessages): SessionGroup[] {
  const sessions = messages.sessionMesgs ?? [];
  if (sessions.length === 0) throw new FitDataError('The activity file has no session.');
  const legs = sortedLegs(sessions);
  const laps = messages.lapMesgs ?? [];
  const records = messages.recordMesgs ?? [];
  const [only] = legs;
  if (legs.length === 1 && only !== undefined) {
    return [
      {
        session: only.session,
        sessionIndex: 0,
        startTimeUtc: only.start,
        zoneReference: null,
        laps,
        records,
      },
    ];
  }
  const spans = legSpans(legs);
  const lapGroups = lapsPerLeg(legs, laps, spans);
  const recordGroups = placeByTime(records, (r) => dateToUnixSeconds(r.timestamp), spans);
  return legs.map((leg, i) => ({
    session: leg.session,
    sessionIndex: i,
    startTimeUtc: leg.start,
    zoneReference: numberOrNull(leg.session.messageIndex) ?? leg.position,
    laps: lapGroups[i] ?? [],
    records: recordGroups[i] ?? [],
  }));
}
