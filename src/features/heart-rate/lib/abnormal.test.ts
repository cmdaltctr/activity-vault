import { describe, expect, test, vi } from 'vitest';

import type { AbnormalHrEventRow } from '../../../ipc/bindings/AbnormalHrEventRow';
import {
  ABNORMAL_TOKEN,
  abnormalEventRows,
  abnormalMarkerHook,
  abnormalMarkerXs,
  localMinuteOfDay,
  macOffsetMinutes,
  type MarkerPlot,
} from './abnormal';
import type { HeartRateChartModel } from './chart';

// 2024-03-05 14:21:00 UTC.
const UTC_1421 = Date.UTC(2024, 2, 5, 14, 21) / 1000;
const utc = 0;
const plus8 = 480;

function event(
  calendarDate: string,
  eventUtc: number,
  threshold: number | null = 120,
): AbnormalHrEventRow {
  return { calendarDate, eventUtc, hrValue: 128, thresholdValue: threshold };
}

function rangeModel(
  granularity: 'daily' | 'weekly' | 'monthly',
  dates: string[],
): HeartRateChartModel {
  return {
    kind: 'range',
    range: 'days7',
    granularity,
    indices: dates.map((_, i) => i),
    resting: dates.map(() => 60),
    high: dates.map(() => 120),
    labels: dates,
    dates,
  };
}

const intraday: HeartRateChartModel = {
  kind: 'intraday',
  minutes: [0, 1439],
  values: [60, 70],
  labels: ['00:00', '23:59'],
  date: '2024-03-05',
};

describe('macOffsetMinutes', () => {
  test('is minutes east of UTC on this Mac at the event time', () => {
    const asked: number[] = [];
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockImplementation(function (this: Date) {
      asked.push(this.getTime());
      return -480;
    });
    expect(macOffsetMinutes(UTC_1421)).toBe(480);
    expect(asked).toEqual([UTC_1421 * 1000]);
    vi.restoreAllMocks();
  });
});

describe('localMinuteOfDay', () => {
  test('applies the offset in minutes and wraps across midnight', () => {
    expect(localMinuteOfDay(UTC_1421, utc)).toBe(14 * 60 + 21);
    expect(localMinuteOfDay(UTC_1421, plus8)).toBe(22 * 60 + 21);
    expect(localMinuteOfDay(UTC_1421, 600)).toBe(21);
    expect(localMinuteOfDay(UTC_1421, -900)).toBe(23 * 60 + 21);
  });

  test('ignores seconds inside the minute', () => {
    expect(localMinuteOfDay(UTC_1421 + 59, utc)).toBe(14 * 60 + 21);
  });
});

describe('abnormalMarkerXs', () => {
  test('places intraday markers at the local minute, only on the shown day', () => {
    const events = [
      event('2024-03-05', UTC_1421),
      event('2024-03-04', UTC_1421 - 86_400 + 3600),
      event('2024-03-05', UTC_1421 + 60),
    ];
    expect(abnormalMarkerXs(intraday, events, () => utc)).toEqual([861, 862]);
    expect(abnormalMarkerXs(intraday, events, () => plus8)).toEqual([1341, 1342]);
  });

  test('places daily markers on the matching day only', () => {
    const model = rangeModel('daily', ['2024-03-04', '2024-03-05', '2024-03-06']);
    const events = [event('2024-03-05', 0), event('2024-03-07', 0), event('2024-03-03', 0)];
    expect(abnormalMarkerXs(model, events)).toEqual([1]);
  });

  test('places weekly markers in the week that holds the date', () => {
    const model = rangeModel('weekly', ['2024-02-26', '2024-03-04', '2024-03-11']);
    const events = [
      event('2024-03-04', 0),
      event('2024-03-10', 0),
      event('2024-03-11', 0),
      event('2024-03-17', 0),
      event('2024-03-18', 0),
      event('2024-02-25', 0),
    ];
    expect(abnormalMarkerXs(model, events)).toEqual([1, 2]);
  });

  test('places monthly markers in the month that holds the date', () => {
    const model = rangeModel('monthly', ['2024-01-01', '2024-03-01']);
    const events = [event('2024-03-31', 0), event('2024-02-10', 0), event('2024-01-01', 0)];
    expect(abnormalMarkerXs(model, events)).toEqual([0, 1]);
    expect(abnormalMarkerXs(model, [event('2024-02-10', 0)])).toEqual([]);
  });

  test('gives no markers without events', () => {
    expect(abnormalMarkerXs(intraday, [])).toEqual([]);
  });
});

describe('abnormalEventRows', () => {
  test('lists newest first with local time, bpm and a dash for no threshold', () => {
    const rows = abnormalEventRows(
      [event('2024-03-05', UTC_1421), event('2024-03-09', UTC_1421 + 4 * 86_400, null)],
      () => utc,
    );
    expect(rows).toEqual([
      {
        key: `${String(UTC_1421 + 4 * 86_400)}-128`,
        date: '9 Mar 2024',
        time: '14:21',
        hr: '128 bpm',
        threshold: '–',
      },
      {
        key: `${String(UTC_1421)}-128`,
        date: '5 Mar 2024',
        time: '14:21',
        hr: '128 bpm',
        threshold: '120 bpm',
      },
    ]);
  });
});

describe('abnormalMarkerHook', () => {
  function fakePlot(): MarkerPlot & { calls: string[] } {
    const calls: string[] = [];
    const ctx = {
      save: () => calls.push('save'),
      restore: () => calls.push('restore'),
      beginPath: () => calls.push('begin'),
      closePath: () => calls.push('close'),
      moveTo: (x: number, y: number) => calls.push(`move ${String(x)},${String(y)}`),
      lineTo: (x: number, y: number) => calls.push(`line ${String(x)},${String(y)}`),
      stroke: () => calls.push('stroke'),
      fill: () => calls.push('fill'),
      setLineDash: (dash: number[]) => calls.push(`dash ${dash.join(',')}`),
      set strokeStyle(value: string) {
        calls.push(`strokeStyle ${value}`);
      },
      set fillStyle(value: string) {
        calls.push(`fillStyle ${value}`);
      },
      set lineWidth(value: number) {
        calls.push(`lineWidth ${String(value)}`);
      },
    } as unknown as CanvasRenderingContext2D;
    return {
      calls,
      ctx,
      bbox: { left: 10, top: 5, width: 100, height: 50 },
      // Canvas pixels of the x scale only; anything else is off the plot.
      valToPos: (value: number, scale: string, canvasPixels?: boolean) =>
        scale === 'x' && canvasPixels === true ? value : Number.NaN,
    };
  }

  test('draws a faint dashed line and a small triangle at each visible marker', () => {
    const plot = fakePlot();
    abnormalMarkerHook([40, 200], 'rgb(200, 120, 0)', 2)(plot);
    expect(plot.calls).toEqual([
      'save',
      'strokeStyle rgba(200, 120, 0, 0.45)',
      'fillStyle rgb(200, 120, 0)',
      'lineWidth 2',
      'dash 6,6',
      'begin',
      'move 40,5',
      'line 40,55',
      'stroke',
      'dash ',
      'begin',
      'move 30,5',
      'line 50,5',
      'line 40,19',
      'close',
      'fill',
      'restore',
    ]);
  });

  test('draws markers at the plot edges but nothing outside', () => {
    const plot = fakePlot();
    abnormalMarkerHook([9, 10, 110, 111], 'rgb(1, 2, 3)')(plot);
    const moves = plot.calls.filter((c) => c.startsWith('move'));
    expect(moves).toEqual(['move 10,5', 'move 110,5', 'move 5,5', 'move 105,5']);
  });

  test('draws nothing without markers', () => {
    const plot = fakePlot();
    const save = vi.spyOn(plot.ctx, 'save');
    abnormalMarkerHook([], 'rgb(1, 2, 3)')(plot);
    expect(save).not.toHaveBeenCalled();
    expect(plot.calls).toEqual([]);
  });

  test('uses the plain colour as the line when it is not rgb', () => {
    const plot = fakePlot();
    abnormalMarkerHook([50], 'orange')(plot);
    expect(plot.calls[1]).toBe('strokeStyle orange');
  });

  test('reads the Astryx warning icon token', () => {
    expect(ABNORMAL_TOKEN).toBe('--color-icon-warning');
  });
});
