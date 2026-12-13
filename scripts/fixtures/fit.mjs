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
 * Seconds spent in each heart-rate zone. Bucket k holds the time at or below
 * boundaries[k] (and above the one before); the last bucket is above every boundary.
 * Each interval between two samples counts towards the zone of its later sample.
 */
function zoneSeconds(samples, boundaries) {
  const seconds = new Array(boundaries.length + 1).fill(0);
  for (let i = 1; i < samples.length; i += 1) {
    const { hr } = samples[i];
    if (hr === undefined) continue;
    const zone = boundaries.findIndex((high) => hr <= high);
    seconds[zone === -1 ? boundaries.length : zone] += samples[i].t - samples[i - 1].t;
  }
  return seconds;
}

function timeInZoneMesg(referenceMesg, referenceIndex, summary, samples, zones) {
  return {
    timestamp: summary.timestamp,
    referenceMesg,
    referenceIndex,
    timeInHrZone: zoneSeconds(samples, zones.boundaries),
    hrZoneHighBoundary: zones.boundaries,
    hrCalcType: 'percentMaxHr',
    maxHeartRate: zones.maxHeartRate,
  };
}

/** The single-session spec form as a one-entry session list. */
function sessionList(spec) {
  if (spec.sessions !== undefined) return spec.sessions;
  const { sport, subSport, samples, lapEnds, lengths, lapExtras, sessionExtras } = spec;
  return [{ sport, subSport, samples, lapEnds, lengths, lapExtras, sessionExtras }];
}

/**
 * Builds the summary messages of one session: its laps (global message indices from
 * firstLap), the session itself and, when zones are given, one time_in_zone per lap and
 * one for the session. Sample times are shifted by the session offset first.
 */
function planSession(session, index, firstLap, options) {
  const { start } = options;
  const lapEnds = session.lapEnds;
  const lapExtras = session.lapExtras ?? [];
  const offset = session.offset ?? 0;
  const samples = session.samples.map((s) => (offset === 0 ? s : { ...s, t: s.t + offset }));
  const isLast = index === options.sessionCount - 1;
  const laps = [];
  let lapStart = 0;
  lapEnds.forEach((end, k) => {
    const lapSamples = samples.slice(lapStart, end + 1);
    const mesg = {
      ...summarise(lapSamples, start),
      messageIndex: firstLap + k,
      event: 'lap',
      eventType: 'stop',
      lapTrigger: k === lapEnds.length - 1 ? 'sessionEnd' : 'distance',
      sport: session.sport,
      subSport: session.subSport,
      ...lapExtras[k],
    };
    const zones =
      options.zones && timeInZoneMesg('lap', firstLap + k, mesg, lapSamples, options.zones);
    laps.push({ end, mesg, zones });
    lapStart = end;
  });

  const summary = summarise(samples, start);
  // The last session's timestamp is the time the file was saved, after the leg ended.
  const saved = isLast ? addSeconds(summary.timestamp, options.savedAfter) : summary.timestamp;
  const mesg = {
    ...summary,
    timestamp: saved,
    messageIndex: index,
    event: 'session',
    eventType: 'stop',
    trigger: isLast ? 'activityEnd' : 'autoMultiSport',
    sport: session.sport,
    subSport: session.subSport,
    firstLapIndex: options.lapIndices && lapEnds.length > 0 ? firstLap : undefined,
    numLaps: options.lapIndices ? lapEnds.length : undefined,
    ...session.sessionExtras,
  };
  const zones = options.zones && timeInZoneMesg('session', index, mesg, samples, options.zones);
  const sport = { sport: session.sport, subSport: session.subSport };
  return { samples, laps, mesg, zones, sport, end: summary.timestamp, lengths: session.lengths };
}

/**
 * Every record in time order: each session's samples, then records outside any session.
 * When two samples share a timestamp only the later one is written as a record, so a
 * sample on a leg boundary belongs to the leg that starts there.
 */
function recordTimeline(plans, strays) {
  const items = plans.flatMap((plan, si) =>
    plan.samples.map((sample, k) => ({ sample, si, k, last: k === plan.samples.length - 1 })),
  );
  strays.forEach((sample) => items.push({ sample, si: -1, k: -1, last: false }));
  items.sort((a, b) => a.sample.t - b.sample.t);
  return items.map((item, i) => ({ ...item, write: items[i + 1]?.sample.t !== item.sample.t }));
}

/** Summary-last order: each lap and session right after the record that ends it. */
function summaryLastMesgs(plans, timeline, options) {
  const out = [[MesgNum.EVENT, timerEvent(options.start, 'start')]];
  for (const { sample, si, k, last, write } of timeline) {
    const plan = plans[si];
    if (plan && k === 0 && options.sportMesgs) out.push([MesgNum.SPORT, plan.sport]);
    if (write) out.push([MesgNum.RECORD, recordMesg(sample, options.start)]);
    if (!plan) continue;
    (plan.lengths ?? [])
      .filter((length) => length.endIndex === k)
      .forEach((length) => out.push([MesgNum.LENGTH, length.mesg]));
    plan.laps
      .filter((lap) => lap.end === k)
      .forEach((lap) => {
        out.push([MesgNum.LAP, lap.mesg]);
        if (lap.zones) out.push([MesgNum.TIME_IN_ZONE, lap.zones]);
      });
    if (!last || si === plans.length - 1) continue;
    out.push([MesgNum.SESSION, plan.mesg]);
    if (plan.zones) out.push([MesgNum.TIME_IN_ZONE, plan.zones]);
  }
  const final = plans[plans.length - 1];
  out.push([MesgNum.EVENT, timerEvent(final.end, 'stopAll')]);
  out.push([MesgNum.SESSION, final.mesg]);
  if (final.zones) out.push([MesgNum.TIME_IN_ZONE, final.zones]);
  return out;
}

/** Summary-first order: every session, then every lap and length, then the records. */
function summaryFirstMesgs(plans, timeline, options) {
  const out = [];
  plans.forEach((plan) => {
    if (options.sportMesgs) out.push([MesgNum.SPORT, plan.sport]);
    out.push([MesgNum.SESSION, plan.mesg]);
    if (plan.zones) out.push([MesgNum.TIME_IN_ZONE, plan.zones]);
  });
  plans.forEach((plan) =>
    plan.laps.forEach((lap) => {
      out.push([MesgNum.LAP, lap.mesg]);
      if (lap.zones) out.push([MesgNum.TIME_IN_ZONE, lap.zones]);
    }),
  );
  plans.forEach((plan) =>
    (plan.lengths ?? []).forEach((length) => out.push([MesgNum.LENGTH, length.mesg])),
  );
  out.push([MesgNum.EVENT, timerEvent(options.start, 'start')]);
  timeline
    .filter((item) => item.write)
    .forEach(({ sample }) => out.push([MesgNum.RECORD, recordMesg(sample, options.start)]));
  out.push([MesgNum.EVENT, timerEvent(plans[plans.length - 1].end, 'stopAll')]);
  return out;
}

/**
 * Encodes one activity file with one session (sport, subSport, samples, lapEnds, ...)
 * or several (`sessions`).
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
 * @param {object[]} [spec.sessions] Several sessions in start order, each
 *                                   { sport, subSport, offset, samples, lapEnds, lapExtras?,
 *                                   sessionExtras?, lengths? }. `offset` is the leg start in
 *                                   seconds after `start`; sample times are leg-relative.
 *                                   Writes one sport message per session and an Activity
 *                                   message of type autoMultiSport.
 * @param {'summaryLast' | 'summaryFirst'} [spec.order]  Message order (default summaryLast).
 * @param {boolean} [spec.lapIndices]     false leaves session first_lap_index and num_laps
 *                                   out (default true).
 * @param {{ boundaries: number[], maxHeartRate: number }} [spec.timeInZone]  When given,
 *                                   writes one time_in_zone per lap and per session.
 * @param {object[]} [spec.strayRecords]  Samples outside every session (t from `start`).
 * @param {number} [spec.savedAfter]  Seconds between the last leg's end and the saved
 *                                   timestamp of the last session and Activity (default 0).
 * @returns {Uint8Array}
 */
export function encodeActivity(spec) {
  const sessions = sessionList(spec);
  const options = {
    start: spec.start,
    sessionCount: sessions.length,
    savedAfter: spec.savedAfter ?? 0,
    lapIndices: spec.lapIndices ?? true,
    zones: spec.timeInZone ?? null,
    sportMesgs: spec.sessions !== undefined,
  };
  let firstLap = 0;
  const plans = sessions.map((session, index) => {
    const plan = planSession(session, index, firstLap, options);
    firstLap += session.lapEnds.length;
    return plan;
  });
  const timeline = recordTimeline(plans, spec.strayRecords ?? []);
  const body =
    spec.order === 'summaryFirst'
      ? summaryFirstMesgs(plans, timeline, options)
      : summaryLastMesgs(plans, timeline, options);

  const encoder = new Encoder();
  encoder.onMesg(MesgNum.FILE_ID, {
    type: 'activity',
    manufacturer: 'development',
    product: 1,
    serialNumber: spec.serial ?? undefined,
    timeCreated: spec.start,
  });
  body.forEach(([mesgNum, mesg]) => encoder.onMesg(mesgNum, mesg));
  const saved = plans[plans.length - 1].mesg.timestamp;
  encoder.onMesg(MesgNum.ACTIVITY, {
    timestamp: saved,
    totalTimerTime: plans.reduce((sum, plan) => sum + plan.mesg.totalTimerTime, 0),
    numSessions: plans.length,
    type: plans.length > 1 ? 'autoMultiSport' : 'manual',
    event: 'activity',
    eventType: 'stop',
    // local_date_time is not a date_time type in the SDK: the Encoder only accepts a
    // number of seconds since the FIT epoch here, not a Date.
    localTimestamp: spec.utcOffset === null ? undefined : fitSeconds(saved) + spec.utcOffset,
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
