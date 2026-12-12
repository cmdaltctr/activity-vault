import { describe, expect, it } from 'vitest';

import {
  ageInYear,
  bandLabel,
  vo2Band,
  vo2GaugePosition,
  vo2Ranges,
  vo2Rating,
  vo2Sentence,
} from './vo2-rating';

describe('vo2Band', () => {
  it('picks the ten-year band for the age', () => {
    expect(vo2Band('female', 30).from).toBe(30);
    expect(vo2Band('female', 39).from).toBe(30);
    expect(vo2Band('male', 40).from).toBe(40);
    expect(vo2Band('male', 79).from).toBe(70);
  });

  it('uses the nearest published band outside 20–79', () => {
    expect(vo2Band('male', 17).from).toBe(20);
    expect(vo2Band('female', 85).from).toBe(70);
  });

  it('holds Garmin’s published rows', () => {
    expect(vo2Band('female', 35).thresholds).toEqual([47.4, 42.4, 37.8, 34.4]);
    expect(vo2Band('male', 25).thresholds).toEqual([55.4, 51.1, 45.4, 41.7]);
    expect(vo2Band('male', 75).thresholds).toEqual([42.1, 36.7, 32.3, 29.4]);
    expect(vo2Band('female', 72).thresholds).toEqual([36.7, 30.9, 28.1, 25.9]);
  });
});

describe('vo2Rating', () => {
  const band = vo2Band('female', 35);

  it('gives a value on a threshold the higher rating', () => {
    expect(vo2Rating(47.4, band)).toBe('superior');
    expect(vo2Rating(42.4, band)).toBe('excellent');
    expect(vo2Rating(37.8, band)).toBe('good');
    expect(vo2Rating(34.4, band)).toBe('fair');
  });

  it('rates values just below each threshold one lower', () => {
    expect(vo2Rating(47.3, band)).toBe('excellent');
    expect(vo2Rating(42.3, band)).toBe('good');
    expect(vo2Rating(37.7, band)).toBe('fair');
    expect(vo2Rating(34.3, band)).toBe('poor');
  });
});

describe('ageInYear', () => {
  it('is the reading year minus the birth year', () => {
    expect(ageInYear(1990, '2025-08-20')).toBe(35);
    expect(ageInYear(2000, '2020-01-01')).toBe(20);
  });
});

describe('vo2Ranges and bandLabel', () => {
  it('writes the ranges as Garmin Connect does', () => {
    expect(vo2Ranges(vo2Band('female', 35))).toEqual([
      { rating: 'superior', range: '47.4 and up' },
      { rating: 'excellent', range: '42.4–47.4' },
      { rating: 'good', range: '37.8–42.4' },
      { rating: 'fair', range: '34.4–37.8' },
      { rating: 'poor', range: 'Below 34.4' },
    ]);
  });

  it('names the band', () => {
    expect(bandLabel('female', vo2Band('female', 35))).toBe('Women 30–39');
    expect(bandLabel('male', vo2Band('male', 19))).toBe('Men 20–29 (and under 20)');
    expect(bandLabel('male', vo2Band('male', 82))).toBe('Men 70 and over');
  });
});

describe('vo2GaugePosition', () => {
  const band = vo2Band('male', 35);

  it('puts each rating in its fifth of the arc', () => {
    expect(vo2GaugePosition(40.5, band)).toBeCloseTo(0.2);
    expect(vo2GaugePosition(44, band)).toBeCloseTo(0.4);
    expect(vo2GaugePosition(48.3, band)).toBeCloseTo(0.6);
    expect(vo2GaugePosition(54, band)).toBeCloseTo(0.8);
    expect(vo2GaugePosition(42.25, band)).toBeCloseTo(0.3);
  });

  it('keeps the ends inside the arc', () => {
    expect(vo2GaugePosition(10, band)).toBe(0);
    expect(vo2GaugePosition(90, band)).toBe(1);
  });
});

describe('vo2Sentence', () => {
  it('says the rating, the group and the percentile range', () => {
    expect(vo2Sentence(42, 'male', vo2Band('male', 35))).toEqual({
      lead: 'Your VO2 Max is 42.0, which is fair for men 30–39.',
      standing: 'between the 40th and 60th percentile',
    });
    expect(vo2Sentence(56, 'male', vo2Band('male', 25)).standing).toBe('in the top 5%');
    expect(vo2Sentence(30, 'female', vo2Band('female', 35)).standing).toBe('in the bottom 40%');
  });
});
