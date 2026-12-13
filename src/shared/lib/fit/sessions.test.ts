import { describe, expect, it } from 'vitest';
import { splitSessions } from './sessions';
import { FitDataError, type DecodedMessages, type FitMesg } from './types';

// Synthetic times only: seconds after an arbitrary base instant.
const BASE_S = 1_000_000_000;

function at(seconds: number): Date {
  return new Date((BASE_S + seconds) * 1000);
}

function session(fields: { start?: number; elapsed?: number; end?: number } & FitMesg): FitMesg {
  const { start, elapsed, end, ...rest } = fields;
  return {
    ...rest,
    ...(start === undefined ? {} : { startTime: at(start) }),
    ...(elapsed === undefined ? {} : { totalElapsedTime: elapsed }),
    ...(end === undefined ? {} : { timestamp: at(end) }),
  };
}

function record(t: number): FitMesg {
  return { timestamp: at(t), heartRate: 100 + t };
}

function lap(start: number, name: string): FitMesg {
  return { startTime: at(start), name };
}

function recordTimes(records: readonly FitMesg[]): number[] {
  return records.map((r) => (r.timestamp as Date).getTime() / 1000 - BASE_S);
}

function lapNames(laps: readonly FitMesg[]): unknown[] {
  return laps.map((l) => l.name);
}

describe('splitSessions: one session', () => {
  it('keeps every record and lap, including those outside the session span', () => {
    const records = [record(-5), record(0), record(10), record(50)];
    const laps = [lap(-5, 'a'), lap(0, 'b'), lap(90, 'c')];
    const only = session({ start: 0, elapsed: 20, firstLapIndex: 7, numLaps: 1 });
    const groups = splitSessions({ sessionMesgs: [only], recordMesgs: records, lapMesgs: laps });

    expect(groups).toHaveLength(1);
    expect(groups[0]?.session).toBe(only);
    expect(groups[0]?.sessionIndex).toBe(0);
    expect(groups[0]?.startTimeUtc).toBe(BASE_S);
    expect(groups[0]?.records).toEqual(records);
    expect(groups[0]?.laps).toEqual(laps);
    expect(groups[0]?.zoneReference).toBeNull();
  });

  it('keeps a record with no timestamp for the stream builder to skip', () => {
    const records = [record(0), { heartRate: 90 }];
    const groups = splitSessions({ sessionMesgs: [session({ start: 0 })], recordMesgs: records });
    expect(groups[0]?.records).toEqual(records);
  });

  it('gives empty lists when the file has no records or laps', () => {
    const groups = splitSessions({ sessionMesgs: [session({ start: 0 })] });
    expect(groups[0]?.records).toEqual([]);
    expect(groups[0]?.laps).toEqual([]);
  });
});

describe('splitSessions: damaged files', () => {
  it('throws when the file has no session', () => {
    expect(() => splitSessions({})).toThrow(FitDataError);
    expect(() => splitSessions({})).toThrow('The activity file has no session.');
    expect(() => splitSessions({ sessionMesgs: [] })).toThrow('The activity file has no session.');
  });

  it('throws when any session has no start time', () => {
    const messages = { sessionMesgs: [session({ start: 0 }), session({ elapsed: 5 })] };
    expect(() => splitSessions(messages)).toThrow(FitDataError);
    expect(() => splitSessions(messages)).toThrow('The activity has no start time.');
  });

  it('throws when a lap placed by start time has none', () => {
    const messages: DecodedMessages = {
      sessionMesgs: [session({ start: 0, elapsed: 10 }), session({ start: 10, elapsed: 10 })],
      lapMesgs: [lap(0, 'a'), { name: 'b' }],
    };
    expect(() => splitSessions(messages)).toThrow(FitDataError);
    expect(() => splitSessions(messages)).toThrow('A lap in the file has no start time.');
  });
});

describe('splitSessions: order and index', () => {
  it('sorts by start time, whatever the file order, and numbers the legs from 0', () => {
    const run = session({ start: 200, elapsed: 50, sport: 'running', messageIndex: 2 });
    const swim = session({ start: 0, elapsed: 100, sport: 'swimming', messageIndex: 0 });
    const bike = session({ start: 100, elapsed: 100, sport: 'cycling', messageIndex: 1 });
    const groups = splitSessions({ sessionMesgs: [run, swim, bike] });

    expect(groups.map((g) => g.session.sport)).toEqual(['swimming', 'cycling', 'running']);
    expect(groups.map((g) => g.sessionIndex)).toEqual([0, 1, 2]);
    expect(groups.map((g) => g.startTimeUtc)).toEqual([BASE_S, BASE_S + 100, BASE_S + 200]);
  });

  it('keeps file order for equal start times and does not throw', () => {
    const first = session({ start: 0, elapsed: 10, name: 'first' });
    const second = session({ start: 0, elapsed: 10, name: 'second' });
    const groups = splitSessions({
      sessionMesgs: [first, second],
      recordMesgs: [record(0), record(5), record(10)],
    });

    expect(groups.map((g) => g.session.name)).toEqual(['first', 'second']);
    expect(recordTimes(groups[0]?.records ?? [])).toEqual([]);
    expect(recordTimes(groups[1]?.records ?? [])).toEqual([0, 5, 10]);
  });
});

describe('splitSessions: records', () => {
  const twoLegs = [session({ start: 0, elapsed: 10 }), session({ start: 10, elapsed: 10 })];

  it('gives a sample exactly on a boundary to the leg that starts there', () => {
    const groups = splitSessions({
      sessionMesgs: twoLegs,
      recordMesgs: [record(0), record(9), record(10), record(20)],
    });
    expect(recordTimes(groups[0]?.records ?? [])).toEqual([0, 9]);
    expect(recordTimes(groups[1]?.records ?? [])).toEqual([10, 20]);
  });

  it('cuts an overlap at the next leg start', () => {
    const groups = splitSessions({
      sessionMesgs: [session({ start: 0, elapsed: 15 }), session({ start: 10, elapsed: 10 })],
      recordMesgs: [record(5), record(9), record(12), record(15)],
    });
    expect(recordTimes(groups[0]?.records ?? [])).toEqual([5, 9]);
    expect(recordTimes(groups[1]?.records ?? [])).toEqual([12, 15]);
  });

  it('drops records before the first leg, in a gap and after the last leg', () => {
    const groups = splitSessions({
      sessionMesgs: [session({ start: 0, elapsed: 10 }), session({ start: 20, elapsed: 10 })],
      recordMesgs: [
        record(-1),
        record(0),
        record(10),
        record(11),
        record(19),
        record(30),
        record(31),
      ],
    });
    expect(recordTimes(groups[0]?.records ?? [])).toEqual([0, 10]);
    expect(recordTimes(groups[1]?.records ?? [])).toEqual([30]);
  });

  it('drops a record with no timestamp', () => {
    const groups = splitSessions({ sessionMesgs: twoLegs, recordMesgs: [{ heartRate: 1 }] });
    expect(groups.flatMap((g) => g.records)).toEqual([]);
    // A leg at Unix time 0 must not take it either (null compares as 0).
    const atZero = splitSessions({
      sessionMesgs: [{ startTime: new Date(0), totalElapsedTime: 10 }, session({ start: 0 })],
      recordMesgs: [{ heartRate: 1 }],
    });
    expect(atZero.flatMap((g) => g.records)).toEqual([]);
  });

  it('ends a leg at start plus elapsed time before its timestamp', () => {
    // The last leg's timestamp is the save time, later than the true end (docs/research.md).
    const groups = splitSessions({
      sessionMesgs: [
        session({ start: 0, elapsed: 10 }),
        session({ start: 10, elapsed: 10, end: 39 }),
      ],
      recordMesgs: [record(20), record(21), record(39)],
    });
    expect(recordTimes(groups[1]?.records ?? [])).toEqual([20]);
  });

  it('rounds a fractional elapsed time up to the whole second for the end', () => {
    // Real Fenix 3 HR file: elapsed 8.924 s, the last record at +9 s (docs/research.md).
    const groups = splitSessions({
      sessionMesgs: [session({ start: 0, elapsed: 1 }), session({ start: 10, elapsed: 8.924 })],
      recordMesgs: [record(18), record(19), record(20)],
    });
    expect(recordTimes(groups[1]?.records ?? [])).toEqual([18, 19]);
  });

  it('keeps a whole elapsed time as the end', () => {
    const groups = splitSessions({
      sessionMesgs: [session({ start: 0, elapsed: 1 }), session({ start: 10, elapsed: 9 })],
      recordMesgs: [record(19), record(20)],
    });
    expect(recordTimes(groups[1]?.records ?? [])).toEqual([19]);
  });

  it('still gives the next start to the later leg when the rounded end reaches it', () => {
    const groups = splitSessions({
      sessionMesgs: [session({ start: 0, elapsed: 9.5 }), session({ start: 10, elapsed: 5 })],
      recordMesgs: [record(9), record(10)],
    });
    expect(recordTimes(groups[0]?.records ?? [])).toEqual([9]);
    expect(recordTimes(groups[1]?.records ?? [])).toEqual([10]);
  });

  it('falls back to the session timestamp when elapsed time is missing', () => {
    const groups = splitSessions({
      sessionMesgs: [session({ start: 0, end: 5 }), session({ start: 10, end: 20 })],
      recordMesgs: [record(5), record(6), record(20), record(21)],
    });
    expect(recordTimes(groups[0]?.records ?? [])).toEqual([5]);
    expect(recordTimes(groups[1]?.records ?? [])).toEqual([20]);
  });

  it('falls back to the next start, and the last leg has no end', () => {
    const groups = splitSessions({
      sessionMesgs: [session({ start: 0 }), session({ start: 10 })],
      recordMesgs: [record(9), record(10), record(5000)],
    });
    expect(recordTimes(groups[0]?.records ?? [])).toEqual([9]);
    expect(recordTimes(groups[1]?.records ?? [])).toEqual([10, 5000]);
  });

  it('ignores an elapsed time that is not a number', () => {
    const groups = splitSessions({
      sessionMesgs: [session({ start: 0, end: 8, totalElapsedTime: 'x' }), session({ start: 10 })],
      recordMesgs: [record(8), record(9)],
    });
    expect(recordTimes(groups[0]?.records ?? [])).toEqual([8]);
  });
});

describe('splitSessions: laps by index', () => {
  const laps = [lap(0, 'a'), lap(5, 'b'), lap(10, 'c'), lap(20, 'd')];

  it('takes laps by firstLapIndex and numLaps, not by time', () => {
    // Lap start times put `c` in the second leg; the indices put it in the first.
    const groups = splitSessions({
      sessionMesgs: [
        session({ start: 0, elapsed: 10, firstLapIndex: 0, numLaps: 3 }),
        session({ start: 10, elapsed: 20, firstLapIndex: 3, numLaps: 1 }),
      ],
      lapMesgs: laps,
    });
    expect(lapNames(groups[0]?.laps ?? [])).toEqual(['a', 'b', 'c']);
    expect(lapNames(groups[1]?.laps ?? [])).toEqual(['d']);
  });

  it('uses each session’s own range when sessions are out of start order', () => {
    const groups = splitSessions({
      sessionMesgs: [
        session({ start: 10, elapsed: 20, firstLapIndex: 0, numLaps: 1 }),
        session({ start: 0, elapsed: 10, firstLapIndex: 1, numLaps: 3 }),
      ],
      lapMesgs: laps,
    });
    expect(lapNames(groups[0]?.laps ?? [])).toEqual(['b', 'c', 'd']);
    expect(lapNames(groups[1]?.laps ?? [])).toEqual(['a']);
  });

  it('accepts ranges that touch and an empty range', () => {
    const groups = splitSessions({
      sessionMesgs: [
        session({ start: 0, elapsed: 10, firstLapIndex: 0, numLaps: 0 }),
        session({ start: 10, elapsed: 20, firstLapIndex: 0, numLaps: 4 }),
      ],
      lapMesgs: [lap(0, 'a'), lap(5, 'b'), lap(10, 'c'), { name: 'no start' }],
    });
    expect(lapNames(groups[0]?.laps ?? [])).toEqual([]);
    expect(lapNames(groups[1]?.laps ?? [])).toEqual(['a', 'b', 'c', 'no start']);
  });

  it('gives a lap that no range covers to no leg', () => {
    // Ranges {0, 1} and {2, 1} over three laps: lap `b` (index 1) is in neither range.
    const groups = splitSessions({
      sessionMesgs: [
        session({ start: 0, elapsed: 10, firstLapIndex: 0, numLaps: 1 }),
        session({ start: 10, elapsed: 20, firstLapIndex: 2, numLaps: 1 }),
      ],
      lapMesgs: [lap(0, 'a'), lap(5, 'b'), lap(10, 'c')],
    });
    expect(lapNames(groups[0]?.laps ?? [])).toEqual(['a']);
    expect(lapNames(groups[1]?.laps ?? [])).toEqual(['c']);
  });
});

describe('splitSessions: laps by start time', () => {
  const laps = [lap(-1, 'before'), lap(0, 'a'), lap(10, 'b'), lap(25, 'gap'), lap(30, 'c')];
  const byTime = (sessions: FitMesg[]): string[][] =>
    splitSessions({ sessionMesgs: sessions, lapMesgs: laps }).map(
      (g) => lapNames(g.laps) as string[],
    );

  it('places laps by start time when an index is missing', () => {
    expect(
      byTime([
        session({ start: 0, elapsed: 10, firstLapIndex: 0, numLaps: 2 }),
        session({ start: 10, elapsed: 10, numLaps: 1 }),
        session({ start: 30, elapsed: 10, firstLapIndex: 4, numLaps: 1 }),
      ]),
    ).toEqual([['a'], ['b'], ['c']]);
  });

  it('places laps by start time when an index is not an integer', () => {
    expect(
      byTime([
        session({ start: 0, elapsed: 10, firstLapIndex: 0.5, numLaps: 1 }),
        session({ start: 10, elapsed: 10, firstLapIndex: 2, numLaps: 1 }),
      ]),
    ).toEqual([['a'], ['b']]);
    expect(
      byTime([
        session({ start: 0, elapsed: 10, firstLapIndex: 0, numLaps: 1.5 }),
        session({ start: 10, elapsed: 10, firstLapIndex: 2, numLaps: 1 }),
      ]),
    ).toEqual([['a'], ['b']]);
  });

  it('places laps by start time when a range is outside the lap list', () => {
    expect(
      byTime([
        session({ start: 0, elapsed: 10, firstLapIndex: 0, numLaps: 1 }),
        session({ start: 10, elapsed: 10, firstLapIndex: 1, numLaps: 1 }),
        session({ start: 30, elapsed: 10, firstLapIndex: 4, numLaps: 2 }),
      ]),
    ).toEqual([['a'], ['b'], ['c']]);
  });

  it('places laps by start time when an index is negative', () => {
    expect(
      byTime([
        session({ start: 0, elapsed: 10, firstLapIndex: -1, numLaps: 1 }),
        session({ start: 10, elapsed: 10, firstLapIndex: 1, numLaps: 1 }),
      ]),
    ).toEqual([['a'], ['b']]);
    expect(
      byTime([
        session({ start: 0, elapsed: 10, firstLapIndex: 0, numLaps: -1 }),
        session({ start: 10, elapsed: 10, firstLapIndex: 1, numLaps: 1 }),
      ]),
    ).toEqual([['a'], ['b']]);
  });

  it('places laps by start time when two ranges overlap', () => {
    expect(
      byTime([
        session({ start: 30, elapsed: 10, firstLapIndex: 1, numLaps: 2 }),
        session({ start: 0, elapsed: 10, firstLapIndex: 0, numLaps: 2 }),
      ]),
    ).toEqual([['a', 'b'], ['c']]);
  });

  it('uses the record rule: boundary to the later leg, overlap cut, gaps dropped', () => {
    expect(
      byTime([session({ start: 0, elapsed: 15 }), session({ start: 10, elapsed: 5 })]),
    ).toEqual([['a'], ['b']]);
  });
});

describe('splitSessions: heart-rate zone reference', () => {
  it('uses the session message index, or its file position when absent', () => {
    const groups = splitSessions({
      sessionMesgs: [
        session({ start: 20, messageIndex: 7 }),
        session({ start: 0 }),
        session({ start: 10, messageIndex: 'x' }),
      ],
    });
    expect(groups.map((g) => g.zoneReference)).toEqual([1, 2, 7]);
  });
});
