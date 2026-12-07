import { env } from 'node:process';
import { Utils } from '@garmin/fitsdk';
import { afterEach, describe, expect, it } from 'vitest';
import { normalise } from './normalise';
import { isMonitoringFileType, normaliseMonitoring } from './monitoring';

const FIT_EPOCH_UNIX_S = Utils.FIT_EPOCH_MS / 1000;

describe('monitoring FIT normalisation', () => {
  it('recognises camelCase and snake_case monitoring file types', () => {
    for (const kind of [
      'monitoringB',
      'monitoringDaily',
      'monitoringA',
      'monitoring_b',
      'monitoring_daily',
      'monitoring_a',
    ]) {
      expect(isMonitoringFileType(kind)).toBe(true);
    }
    expect(isMonitoringFileType('settings')).toBe(false);
    expect(isMonitoringFileType('activity')).toBe(false);
  });

  it('reconstructs timestamp16 rollovers, computes local dates from offset, and merges HR/steps', () => {
    // 2026-12-01 22:00:00 UTC + 8h (Asia/Kuala_Lumpur) = 2026-12-02 06:00:00 local!
    const baseUtc = Date.UTC(2026, 11, 1, 22, 0, 0) / 1000;
    const baseFit = baseUtc - FIT_EPOCH_UNIX_S;
    const localTs = baseFit + 8 * 3600;
    // Advance by 2 hours (7200s) using timestamp16, then rollover past 65536s (+70000s => next day 2026-12-03 03:26 local).
    const ts16Plus2h = (baseFit + 7200) & 0xffff;
    // Rollover: advance by 60000s from baseFit + 7200 => +67200s total from baseUtc = +18h40m => 2026-12-03 00:40 local!
    const ts16Rollover = (baseFit + 7200 + 60000) & 0xffff;

    const result = normalise(
      {
        fileIdMesgs: [{ type: 'monitoringB', serialNumber: 99, garminProduct: 'fenix5s' }],
        monitoringInfoMesgs: [
          {
            timestamp: new Date(baseUtc * 1000),
            localTimestamp: localTs,
            activityType: ['walking'],
            cyclesToDistance: [1.5],
          },
        ],
        monitoringMesgs: [
          {
            timestamp: new Date(baseUtc * 1000),
            activityType: 'walking',
            cycles: 500, // 1000 steps, 750 m
            heartRate: 58,
          },
          {
            timestamp16: ts16Plus2h,
            activityType: 'walking',
            cycles: 1500, // +2000 steps in hour 08, cumulative 3000 steps, 2250 m
            heartRate: 112,
          },
          {
            timestamp16: ts16Rollover,
            activityType: 'walking',
            steps: 400, // new day 2026-12-03 00:40
            heartRate: 52,
          },
        ],
        monitoringHrDataMesgs: [
          {
            timestamp: new Date((baseUtc + 3600) * 1000),
            currentDayRestingHeartRate: 50,
          },
        ],
      },
      'America/New_York',
    );

    expect(result.kind).toBe('monitoring');
    if (result.kind !== 'monitoring') return;

    expect(result.monitoring.deviceSerial).toBe(99);
    expect(result.monitoring.deviceProduct).toBe('fenix5s');
    expect(result.monitoring.days).toEqual([
      {
        localDate: '2026-12-02',
        steps: 3000,
        distanceM: 2250,
        restingHr: 50,
        minHr: 58,
        maxHr: 112,
      },
      {
        localDate: '2026-12-03',
        steps: 400,
        distanceM: null,
        restingHr: null,
        minHr: 52,
        maxHr: 52,
      },
    ]);
    expect(result.monitoring.hrSamples).toEqual([
      { localDate: '2026-12-02', minuteOfDay: 360, heartRate: 58 },
      { localDate: '2026-12-02', minuteOfDay: 480, heartRate: 112 },
      { localDate: '2026-12-03', minuteOfDay: 40, heartRate: 52 },
    ]);
    expect(result.monitoring.stepBuckets).toEqual([
      { localDate: '2026-12-02', hourOfDay: 6, steps: 1000 },
      { localDate: '2026-12-02', hourOfDay: 8, steps: 2000 },
      { localDate: '2026-12-03', hourOfDay: 0, steps: 400 },
    ]);
  });

  it('falls back to homeTimeZone when monitoringInfo has no localTimestamp', () => {
    // 2026-12-01 23:30 UTC in Europe/London (UTC+0) is 2026-12-01, in Asia/Tokyo (UTC+9) is 2026-12-02!
    const utc = new Date('2026-12-01T23:30:00Z');
    const messages = {
      fileIdMesgs: [{ type: 'monitoringDaily', serialNumber: 1 }],
      monitoringMesgs: [{ timestamp: utc, steps: 5000, heartRate: 65 }],
    };
    const london = normaliseMonitoring(messages, { serialNumber: 1 }, 'Europe/London');
    const tokyo = normaliseMonitoring(messages, { serialNumber: 1 }, 'Asia/Tokyo');
    expect(london?.days[0]?.localDate).toBe('2026-12-01');
    expect(tokyo?.days[0]?.localDate).toBe('2026-12-02');
  });

  describe('produces identical local dates and hours under two TZ values', () => {
    const saved = env.TZ;
    afterEach(() => {
      if (saved === undefined) delete env.TZ;
      else env.TZ = saved;
    });

    it.each([
      ['America/Los_Angeles', 8 * 60],
      ['Asia/Tokyo', -9 * 60],
    ])('under TZ=%s', (tz, expectedOffsetMinutes) => {
      env.TZ = tz;
      expect(new Date('2026-01-15T00:00:00Z').getTimezoneOffset()).toBe(expectedOffsetMinutes);
      const baseUtc = Date.UTC(2026, 11, 1, 22, 0, 0) / 1000;
      const baseFit = baseUtc - FIT_EPOCH_UNIX_S;
      const parsed = normaliseMonitoring(
        {
          monitoringInfoMesgs: [
            { timestamp: new Date(baseUtc * 1000), localTimestamp: baseFit + 8 * 3600 },
          ],
          monitoringMesgs: [{ timestamp: new Date(baseUtc * 1000), steps: 1200, heartRate: 64 }],
        },
        { serialNumber: 1 },
        'UTC',
      );
      expect(parsed?.days[0]?.localDate).toBe('2026-12-02');
      expect(parsed?.hrSamples[0]).toEqual({
        localDate: '2026-12-02',
        minuteOfDay: 360,
        heartRate: 64,
      });
      expect(parsed?.stepBuckets[0]).toEqual({
        localDate: '2026-12-02',
        hourOfDay: 6,
        steps: 1200,
      });
    });
  });
});
