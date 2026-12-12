// VO2 Max ratings from Garmin's "VO2 Max. Standard Ratings" table (data from The Cooper
// Institute, as printed in Garmin owner's manuals). Ratings depend on sex and age band.
import type { Sex } from '../../../ipc/bindings/Sex';
import { oneDecimal } from '../../../shared/lib/units';

export type Vo2Rating = 'superior' | 'excellent' | 'good' | 'fair' | 'poor';

/** Ratings from best to worst, with the Badge colour Garmin Connect uses for each. */
export const VO2_RATINGS: ReadonlyArray<{
  rating: Vo2Rating;
  label: string;
  variant: 'purple' | 'blue' | 'green' | 'orange' | 'red';
}> = [
  { rating: 'superior', label: 'Superior', variant: 'purple' },
  { rating: 'excellent', label: 'Excellent', variant: 'blue' },
  { rating: 'good', label: 'Good', variant: 'green' },
  { rating: 'fair', label: 'Fair', variant: 'orange' },
  { rating: 'poor', label: 'Poor', variant: 'red' },
];

/** The lowest value of Superior, Excellent, Good and Fair; below Fair is Poor. */
type Thresholds = readonly [number, number, number, number];

/** Age bands 20–29 to 70–79, ten years each. */
const FIRST_BAND = 20;
const LAST_BAND = 70;

const TABLE: Record<Sex, readonly Thresholds[]> = {
  male: [
    [55.4, 51.1, 45.4, 41.7],
    [54, 48.3, 44, 40.5],
    [52.5, 46.4, 42.4, 38.5],
    [48.9, 43.4, 39.2, 35.6],
    [45.7, 39.5, 35.5, 32.2],
    [42.1, 36.7, 32.3, 29.4],
  ],
  female: [
    [49.6, 43.9, 39.5, 36.1],
    [47.4, 42.4, 37.8, 34.4],
    [45.3, 39.7, 36.3, 33],
    [41.1, 36.7, 33, 30.1],
    [37.8, 33, 30, 27.5],
    [36.7, 30.9, 28.1, 25.9],
  ],
};

interface Vo2Band {
  /** First age of the band, for example 30 for 30–39. */
  from: number;
  thresholds: Thresholds;
}

/**
 * The age band for an age. Under 20 uses 20–29 and 80 or over uses 70–79, the nearest bands
 * Garmin publishes.
 */
export function vo2Band(sex: Sex, age: number): Vo2Band {
  const clamped = Math.min(LAST_BAND, Math.max(FIRST_BAND, Math.floor(age / 10) * 10));
  const index = (clamped - FIRST_BAND) / 10;
  const thresholds = TABLE[sex][index] ?? TABLE[sex][0];
  if (thresholds === undefined) throw new Error('The VO2 Max table has no rows');
  return { from: clamped, thresholds };
}

/** The age in the reading's year. It can be one year high before the birthday. */
export function ageInYear(birthYear: number, date: string): number {
  return Number(date.slice(0, 4)) - birthYear;
}

/** The rating for a VO2 Max value. A value on a threshold takes the higher rating. */
export function vo2Rating(value: number, band: Vo2Band): Vo2Rating {
  const [superior, excellent, good, fair] = band.thresholds;
  if (value >= superior) return 'superior';
  if (value >= excellent) return 'excellent';
  if (value >= good) return 'good';
  if (value >= fair) return 'fair';
  return 'poor';
}

/** Each rating's range for the band, as Garmin Connect writes it ("42.4–47.4"). */
export function vo2Ranges(band: Vo2Band): Array<{ rating: Vo2Rating; range: string }> {
  const [superior, excellent, good, fair] = band.thresholds.map((v) => oneDecimal.format(v));
  return [
    { rating: 'superior', range: `${superior ?? ''} and up` },
    { rating: 'excellent', range: `${excellent ?? ''}–${superior ?? ''}` },
    { rating: 'good', range: `${good ?? ''}–${excellent ?? ''}` },
    { rating: 'fair', range: `${fair ?? ''}–${good ?? ''}` },
    { rating: 'poor', range: `Below ${fair ?? ''}` },
  ];
}

/** "Women 30–39" or "Men 70–79" (the last band also covers older ages). */
export function bandLabel(sex: Sex, band: Vo2Band): string {
  const who = sex === 'female' ? 'Women' : 'Men';
  const ages =
    band.from === LAST_BAND ? '70 and over' : `${String(band.from)}–${String(band.from + 9)}`;
  const young = band.from === FIRST_BAND ? ' (and under 20)' : '';
  return `${who} ${ages}${young}`;
}

/** Where the value sits on the gauge, 0 to 1: each rating takes one fifth of the arc. */
export function vo2GaugePosition(value: number, band: Vo2Band): number {
  const [superior, excellent, good, fair] = band.thresholds;
  // Poor and Superior have no published edge, so their fifth spans one Fair-sized step.
  const step = good - fair;
  const edges = [fair - step, fair, good, excellent, superior, superior + step];
  for (let i = 0; i < 5; i += 1) {
    const low = edges[i] ?? 0;
    const high = edges[i + 1] ?? 0;
    if (value < high) return Math.max(0, (i + (value - low) / (high - low)) / 5);
  }
  return 1;
}

const STANDING: Record<Vo2Rating, string> = {
  superior: 'in the top 5%',
  excellent: 'between the 80th and 95th percentile',
  good: 'between the 60th and 80th percentile',
  fair: 'between the 40th and 60th percentile',
  poor: 'in the bottom 40%',
};

/** The sentence under the gauge, split so the UI can bold the standing. */
export function vo2Sentence(
  value: number,
  sex: Sex,
  band: Vo2Band,
): { lead: string; standing: string } {
  const rating = vo2Rating(value, band);
  const label = VO2_RATINGS.find((r) => r.rating === rating)?.label.toLowerCase() ?? rating;
  const group = bandLabel(sex, band).replace(' (and under 20)', '');
  return {
    lead: `Your VO2 Max is ${oneDecimal.format(value)}, which is ${label} for ${group.charAt(0).toLowerCase()}${group.slice(1)}.`,
    standing: STANDING[rating],
  };
}
