// Helpers that build synthetic FIT activity files with the @garmin/fitsdk Encoder.
// All values are made up and fixed, so the output is the same on every run.
import { Encoder, Profile, Utils } from '@garmin/fitsdk';

const { MesgNum } = Profile;
const METRES_PER_DEGREE = 111320;

/** Converts degrees to FIT semicircles (degrees x 2^31 / 180). */
function semicircles(degrees) {
  return Math.round((degrees * 2 ** 31) / 180);
}

/** Seconds since the FIT epoch (1989-12-31 00:00:00 UTC) for a Date. */
function fitSeconds(date) {
  return Utils.convertDateToDateTime(date);
}

function addSeconds(date, seconds) {
  return new Date(date.getTime() + seconds * 1000);
}

/**
 * Makes evenly spaced samples. Each option that is null leaves its field out.
 * Positions follow a circle around `gps.centre`, driven by the distance covered.
 */
export function makeSamples({
  count,
  step,
  speed = null,
  gps = null,
  hr = null,
  cadence = null,
  altitude = null,
}) {
  const samples = [];
  let distance = 0;
  for (let i = 0; i < count; i += 1) {
    const t = i * step;
    const sample = { t };
    if (speed !== null) {
      sample.speed = speed * (1 + 0.05 * Math.sin(t / 90));
      if (i > 0) distance += sample.speed * step;
      sample.distance = distance;
    }
    if (gps !== null && speed !== null) {
      const angle = distance / gps.radius;
      const lat = gps.centre.lat + (gps.radius * Math.cos(angle)) / METRES_PER_DEGREE;
      const metresPerLonDegree = METRES_PER_DEGREE * Math.cos((gps.centre.lat * Math.PI) / 180);
      sample.lat = lat;
      sample.lon = gps.centre.lon + (gps.radius * Math.sin(angle)) / metresPerLonDegree;
    }
    if (hr !== null) sample.hr = hr + Math.round(8 * Math.sin(t / 150));
    if (cadence !== null) sample.cadence = cadence + Math.round(4 * Math.sin(t / 45));
    if (altitude !== null) sample.altitude = altitude + 5 * Math.sin(t / 400);
    samples.push(sample);
  }
  return samples;
}

function average(values) {
  return values.length === 0 ? undefined : values.reduce((a, b) => a + b, 0) / values.length;
}

function maximum(values) {
  return values.length === 0 ? undefined : Math.max(...values);
}

function positionFields(samples) {
  const located = samples.filter((s) => s.lat !== undefined);
  if (located.length === 0) return {};
  const first = located[0];
  const last = located[located.length - 1];
  const lats = located.map((s) => semicircles(s.lat));
  const lons = located.map((s) => semicircles(s.lon));
  return {
    startPositionLat: semicircles(first.lat),
    startPositionLong: semicircles(first.lon),
    endPositionLat: semicircles(last.lat),
    endPositionLong: semicircles(last.lon),
    necLat: Math.max(...lats),
    necLong: Math.max(...lons),
    swcLat: Math.min(...lats),
    swcLong: Math.min(...lons),
  };
}

/** Summary fields shared by lap and session messages for a run of samples. */
function summarise(samples, start) {
  const first = samples[0];
  const last = samples[samples.length - 1];
  const elapsed = last.t - first.t;
  const hrs = samples.flatMap((s) => (s.hr === undefined ? [] : [s.hr]));
  const cadences = samples.flatMap((s) => (s.cadence === undefined ? [] : [s.cadence]));
  const speeds = samples.flatMap((s) => (s.speed === undefined ? [] : [s.speed]));
  const distance = last.distance === undefined ? undefined : last.distance - first.distance;
  const avgHr = average(hrs);
  const avgCadence = average(cadences);
  return {
    timestamp: addSeconds(start, last.t),
    startTime: addSeconds(start, first.t),
    totalElapsedTime: elapsed,
    totalTimerTime: elapsed,
    totalDistance: distance,
    avgSpeed: distance === undefined ? undefined : distance / elapsed,
    maxSpeed: maximum(speeds),
    avgHeartRate: avgHr === undefined ? undefined : Math.round(avgHr),
    maxHeartRate: maximum(hrs),
    avgCadence: avgCadence === undefined ? undefined : Math.round(avgCadence),
    maxCadence: maximum(cadences),
    ...positionFields(samples),
  };
}

function recordMesg(sample, start) {
  return {
    timestamp: addSeconds(start, sample.t),
    positionLat: sample.lat === undefined ? undefined : semicircles(sample.lat),
    positionLong: sample.lon === undefined ? undefined : semicircles(sample.lon),
    altitude: sample.altitude,
    heartRate: sample.hr,
    cadence: sample.cadence,
    distance: sample.distance,
    speed: sample.speed,
  };
}

function timerEvent(timestamp, eventType) {
  return { timestamp, event: 'timer', eventType, eventGroup: 0 };
}

/**
 * Encodes one activity file.
 * @param {object} spec
 * @param {Date} spec.start          UTC start time (whole seconds).
 * @param {number | null} spec.serial  file_id.serial_number, or null to leave it out.
 * @param {string} spec.sport
 * @param {string} spec.subSport
 * @param {object[]} spec.samples    From makeSamples (or hand-made with the same fields).
 * @param {number[]} spec.lapEnds    Sample index where each lap ends (the last must be the
 *                                   last sample). An empty list writes no lap messages.
 * @param {number | null} spec.utcOffset  Seconds east of UTC for activity.local_timestamp,
 *                                   or null to leave local_timestamp out.
 * @param {object[]} [spec.lapExtras]     Extra fields per lap, in lap order.
 * @param {object} [spec.sessionExtras]   Extra session fields (for example pool length).
 * @param {{ endIndex: number, mesg: object }[]} [spec.lengths]  Length messages, each
 *                                   written after the record at endIndex.
 * @returns {Uint8Array}
 */
export function encodeActivity(spec) {
  const { start, samples, lapEnds, lengths = [], lapExtras = [], sessionExtras = {} } = spec;
  const encoder = new Encoder();
  encoder.onMesg(MesgNum.FILE_ID, {
    type: 'activity',
    manufacturer: 'development',
    product: 1,
    serialNumber: spec.serial ?? undefined,
    timeCreated: start,
  });
  encoder.onMesg(MesgNum.EVENT, timerEvent(start, 'start'));

  let lapStart = 0;
  let lapIndex = 0;
  samples.forEach((sample, index) => {
    encoder.onMesg(MesgNum.RECORD, recordMesg(sample, start));
    lengths
      .filter((length) => length.endIndex === index)
      .forEach((length) => encoder.onMesg(MesgNum.LENGTH, length.mesg));
    if (lapEnds[lapIndex] !== index) return;
    encoder.onMesg(MesgNum.LAP, {
      ...summarise(samples.slice(lapStart, index + 1), start),
      messageIndex: lapIndex,
      event: 'lap',
      eventType: 'stop',
      lapTrigger: lapIndex === lapEnds.length - 1 ? 'sessionEnd' : 'distance',
      sport: spec.sport,
      subSport: spec.subSport,
      ...lapExtras[lapIndex],
    });
    lapStart = index;
    lapIndex += 1;
  });

  const session = summarise(samples, start);
  encoder.onMesg(MesgNum.EVENT, timerEvent(session.timestamp, 'stopAll'));
  encoder.onMesg(MesgNum.SESSION, {
    ...session,
    messageIndex: 0,
    event: 'session',
    eventType: 'stop',
    trigger: 'activityEnd',
    sport: spec.sport,
    subSport: spec.subSport,
    firstLapIndex: lapEnds.length > 0 ? 0 : undefined,
    numLaps: lapEnds.length,
    ...sessionExtras,
  });
  encoder.onMesg(MesgNum.ACTIVITY, {
    timestamp: session.timestamp,
    totalTimerTime: session.totalTimerTime,
    numSessions: 1,
    type: 'manual',
    event: 'activity',
    eventType: 'stop',
    // local_date_time is not a date_time type in the SDK: the Encoder only accepts a
    // number of seconds since the FIT epoch here, not a Date.
    localTimestamp:
      spec.utcOffset === null ? undefined : fitSeconds(session.timestamp) + spec.utcOffset,
  });
  return encoder.close();
}

/** Encodes a non-activity settings file (file_id.type = settings). */
export function encodeSettings({ serial, timeCreated, utcOffset }) {
  const encoder = new Encoder();
  encoder.onMesg(MesgNum.FILE_ID, {
    type: 'settings',
    manufacturer: 'development',
    product: 1,
    serialNumber: serial,
    timeCreated,
  });
  encoder.onMesg(MesgNum.DEVICE_SETTINGS, { activeTimeZone: 0, utcOffset });
  return encoder.close();
}
