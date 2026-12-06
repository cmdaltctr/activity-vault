#!/usr/bin/env node
// Writes the synthetic test fixtures in fixtures/fit/ (AGENTS.md sections 5 and 8).
// Every value is made up and fixed: no real activity data, no Date.now(), no randomness.
// Running the script twice gives byte-identical files.
// Positions circle a point inside Kings Park, Perth (a large public park, UTC+8).
// The 50,001-entry zip for the entry limit is built by the Rust test at run time (4 MB, not committed).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeActivity, encodeSettings, makeSamples } from './fixtures/fit.mjs';
import { makeZip } from './fixtures/zip.mjs';

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'fit');
const SERIAL = 1234567890;
const HOURS = 3600;
const PARK = { lat: -31.9605, lon: 115.835 };

function walk() {
  const samples = makeSamples({
    count: 361,
    step: 5,
    speed: 1.4,
    gps: { centre: PARK, radius: 300 },
    hr: 100,
    altitude: 45,
  });
  return encodeActivity({
    start: new Date('2019-03-10T01:00:00Z'),
    serial: SERIAL,
    sport: 'walking',
    subSport: 'generic',
    samples,
    lapEnds: [180, 360],
    utcOffset: 8 * HOURS,
  });
}

function rideIndoor() {
  return encodeActivity({
    start: new Date('2019-04-14T18:00:00Z'),
    serial: SERIAL,
    sport: 'cycling',
    subSport: 'indoorCycling',
    samples: makeSamples({ count: 241, step: 15, hr: 130, cadence: 85 }),
    lapEnds: [240],
    utcOffset: 1 * HOURS,
  });
}

function swimPool() {
  const start = new Date('2019-05-05T23:30:00Z');
  const lengthSeconds = 36;
  const lengthCount = 20;
  const samples = Array.from({ length: lengthCount + 1 }, (_, k) => ({
    t: k * lengthSeconds,
    distance: k * 30,
    hr: 120 + (k % 5),
  }));
  const lengths = Array.from({ length: lengthCount }, (_, k) => ({
    endIndex: k + 1,
    mesg: {
      messageIndex: k,
      timestamp: new Date(start.getTime() + (k + 1) * lengthSeconds * 1000),
      startTime: new Date(start.getTime() + k * lengthSeconds * 1000),
      totalElapsedTime: lengthSeconds,
      totalTimerTime: lengthSeconds,
      totalStrokes: 18,
      avgSpeed: 30 / lengthSeconds,
      swimStroke: 'freestyle',
      avgSwimmingCadence: 30,
      lengthType: 'active',
      event: 'length',
      eventType: 'stop',
    },
  }));
  const lapLengths = { numLengths: 10, numActiveLengths: 10, swimStroke: 'freestyle' };
  return encodeActivity({
    start,
    serial: SERIAL,
    sport: 'swimming',
    subSport: 'lapSwimming',
    samples,
    lengths,
    lapEnds: [10, 20],
    lapExtras: [
      { ...lapLengths, firstLengthIndex: 0 },
      { ...lapLengths, firstLengthIndex: 10 },
    ],
    sessionExtras: {
      poolLength: 30,
      poolLengthUnit: 'metric',
      numLengths: lengthCount,
      numActiveLengths: lengthCount,
      swimStroke: 'freestyle',
    },
    utcOffset: 8 * HOURS,
  });
}

function yoga() {
  return encodeActivity({
    start: new Date('2019-06-20T11:00:00Z'),
    serial: SERIAL,
    sport: 'training',
    subSport: 'yoga',
    samples: makeSamples({ count: 241, step: 10, hr: 80 }),
    lapEnds: [],
    sessionExtras: { totalDistance: 0 },
    utcOffset: 8 * HOURS,
  });
}

function noSerialNoLocalTime() {
  return encodeActivity({
    start: new Date('2019-07-07T08:00:00Z'),
    serial: null,
    sport: 'running',
    subSport: 'generic',
    samples: makeSamples({
      count: 241,
      step: 5,
      speed: 2.8,
      gps: { centre: PARK, radius: 400 },
      hr: 145,
    }),
    lapEnds: [240],
    utcOffset: null,
  });
}

function ride10k() {
  return encodeActivity({
    start: new Date('2019-08-18T22:00:00Z'),
    serial: SERIAL,
    sport: 'cycling',
    subSport: 'generic',
    samples: makeSamples({
      count: 10000,
      step: 1,
      speed: 6,
      gps: { centre: PARK, radius: 800 },
      hr: 135,
      altitude: 50,
    }),
    lapEnds: [2500, 5000, 7500, 9999],
    utcOffset: 8 * HOURS,
  });
}

// Starts at 00:30 local time on 1 February 2019 (UTC+8), which is still 31 January in UTC.
function runLocalMidnight() {
  return encodeActivity({
    start: new Date('2019-01-31T16:30:00Z'),
    serial: SERIAL,
    sport: 'running',
    subSport: 'generic',
    samples: makeSamples({
      count: 361,
      step: 5,
      speed: 2.7,
      gps: { centre: PARK, radius: 350 },
      hr: 150,
      altitude: 40,
    }),
    lapEnds: [360],
    utcOffset: 8 * HOURS,
  });
}

/** Wraps `inner` in `levels` zips, so levels = 3 gives outer.zip > l2.zip > l3.zip > inner. */
function nestedZip(levels, inner) {
  let entry = inner;
  for (let level = levels; level >= 1; level -= 1) {
    const data = makeZip([entry]);
    entry = { name: `l${String(level)}.zip`, data };
  }
  return entry.data;
}

function buildAll() {
  const fit = {
    'walk-gps-hr.fit': [walk(), 'walk, GPS + HR, 2 laps, UTC+8'],
    'ride-indoor.fit': [rideIndoor(), 'indoor ride, HR + cadence, no distance, no GPS, UTC+1'],
    'swim-pool.fit': [swimPool(), 'pool swim, 30 m pool, 20 lengths, 2 laps, no GPS, UTC+8'],
    'yoga.fit': [yoga(), 'training/yoga, distance 0, no laps, UTC+8'],
    'no-serial-no-local-time.fit': [noSerialNoLocalTime(), 'run, no serial, no local_timestamp'],
    'settings.fit': [
      encodeSettings({
        serial: SERIAL,
        timeCreated: new Date('2019-01-15T00:00:00Z'),
        utcOffset: 0,
      }),
      'settings file (not an activity)',
    ],
    'ride-10k.fit': [ride10k(), 'ride, 10,000 records, GPS + HR + altitude, 4 laps, UTC+8'],
    'run-utc8-local-midnight.fit': [runLocalMidnight(), 'run at 00:30 local on 2019-02-01, UTC+8'],
  };
  const walkBytes = fit['walk-gps-hr.fit'][0];
  const yogaBytes = fit['yoga.fit'][0];
  // Cut in the middle of the record messages: the header claims more data than is present.
  fit['damaged.fit'] = [
    walkBytes.slice(0, Math.floor(walkBytes.length * 0.6)),
    'walk truncated to 60%',
  ];

  const bottom = { name: 'walk.fit', data: walkBytes };
  const zips = {
    'zip-traversal.zip': [
      makeZip([
        { name: '../evil.fit', data: yogaBytes },
        { name: '/abs/evil.fit', data: yogaBytes },
        { name: 'ok/walk.fit', data: walkBytes },
      ]),
      'entries ../evil.fit, /abs/evil.fit (yoga) and ok/walk.fit',
    ],
    'zip-depth3.zip': [nestedZip(3, bottom), '3 zip levels (outer counts as 1), walk.fit inside'],
    'zip-depth4.zip': [nestedZip(4, bottom), '4 zip levels (outer counts as 1), walk.fit inside'],
    'zip-ok-nested.zip': [
      makeZip([
        { name: 'README.txt', data: Buffer.from('Synthetic export for tests.\n') },
        { name: 'activities/' },
        { name: 'activities/Walk.FIT', data: walkBytes, deflate: true },
        { name: 'activities/indoor/ride.fit', data: fit['ride-indoor.fit'][0], deflate: true },
        {
          name: 'uploads/part1.zip',
          data: makeZip([
            { name: 'swim.fit', data: fit['swim-pool.fit'][0], deflate: true },
            { name: 'Yoga.FIT', data: yogaBytes },
          ]),
        },
      ]),
      'sub-folder, .FIT/.fit, nested zip (swim + yoga), README.txt; 4 FIT files',
    ],
  };
  return { ...fit, ...zips };
}

function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  for (const [name, [bytes, note]] of Object.entries(buildAll())) {
    writeFileSync(join(OUT_DIR, name), bytes);
    console.log(`${name.padEnd(28)} ${String(bytes.length).padStart(9)} bytes  ${note}`);
  }
}

main();
