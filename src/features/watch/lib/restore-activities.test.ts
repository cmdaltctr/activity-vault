import { expect, test } from 'vitest';

import type { ActivityRow } from '../../../ipc/bindings/ActivityRow';
import type { MultisportRef } from '../../../ipc/bindings/MultisportRef';
import { restoreOptionLabel, sharedFileNote } from './restore-activities';

// Synthetic rows only: 2 Mar 2024 08:00 UTC.
const START = 1_709_366_400;

function row(id: number, sport: string, multisport: MultisportRef | null = null): ActivityRow {
  return {
    id,
    startTimeUtc: START,
    utcOffsetS: 0,
    sport,
    subSport: null,
    distance: 5000,
    movingTime: 1500,
    elapsedTime: 1600,
    avgHeartRate: null,
    ascent: null,
    multisport,
  };
}

/** Leg `sessionIndex` of a five-leg triathlon whose first leg is `firstLegId`. */
function leg(firstLegId: number, sessionIndex: number, sport: string): ActivityRow {
  return row(firstLegId + sessionIndex, sport, {
    kind: 'triathlon',
    firstLegId,
    legCount: 5,
    sessionIndex,
  });
}

const WALK = row(1, 'walking');
const RACE_A = [
  leg(10, 0, 'open_water'),
  leg(10, 1, 'transition'),
  leg(10, 2, 'cycling'),
  leg(10, 3, 'transition'),
  leg(10, 4, 'running'),
];
const RACE_B = [leg(20, 0, 'open_water'), leg(20, 2, 'cycling'), leg(20, 4, 'running')];
const ROWS = [WALK, ...RACE_A, ...RACE_B];

test('a single-session activity is listed by date, sport and distance', () => {
  expect(restoreOptionLabel(WALK)).toBe('2 Mar 2024 · Walking · 5.0 km');
});

test('a leg says which multisport activity and which leg it is', () => {
  expect(restoreOptionLabel(leg(10, 2, 'cycling'))).toBe(
    '2 Mar 2024 · Cycling · 5.0 km · Triathlon, leg 3 of 5',
  );
});

test('several legs of one file are named as copied once (spec "Several legs of one file")', () => {
  expect(sharedFileNote(ROWS, [12, 14, 1])).toBe(
    '2 selected activities were legs of one file, so that file counts once.',
  );
  expect(sharedFileNote(ROWS, [10, 12, 14])).toBe(
    '3 selected activities were legs of one file, so that file counts once.',
  );
});

test('legs of several files are counted per file', () => {
  expect(sharedFileNote(ROWS, [10, 12, 20, 22, 24])).toBe(
    '5 selected activities were legs of 2 files, so each file counts once.',
  );
});

test('a file with only one selected leg needs no note', () => {
  expect(sharedFileNote(ROWS, [12, 22, 1])).toBeNull();
  expect(sharedFileNote(ROWS, [1])).toBeNull();
});

test('only selected rows count, and unknown ids are ignored', () => {
  expect(sharedFileNote(ROWS, [12, 99])).toBeNull();
  expect(sharedFileNote([], [12, 14])).toBeNull();
});
