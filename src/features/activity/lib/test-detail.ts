// Synthetic activity detail shared by the summary and laps tests. Values are made up.
import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';

/** A walk: 1 Feb 2019 06:05 UTC, one hour ahead of UTC, 5 km in 50 minutes. */
export const WALK: ActivityDetail = {
  id: 1,
  sport: 'walking',
  subSport: null,
  startTimeUtc: 1549001100,
  utcOffsetS: 3600,
  offsetEstimated: false,
  distance: 5000,
  elapsedTime: 3300,
  movingTime: 3000,
  ascent: 40,
  descent: 38,
  avgHeartRate: 110,
  maxHeartRate: 131,
  calories: 250,
  avgSpeed: 5000 / 3000,
  maxSpeed: 2.2,
  poolLength: null,
  numLengths: null,
  deviceProduct: 'Fenix 3 HR',
  hasPositions: true,
  laps: [],
};
