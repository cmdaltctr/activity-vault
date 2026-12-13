// The one sport map (AGENTS.md section 10, task 9.2): display name, colour and how speed
// is shown, for every sport key. List, filters, activity page, map, charts and totals all
// read it, so a sport has the same name and colour everywhere (spec appearance).
//
// Keys come from the normaliser (src/shared/lib/fit/sport.ts): lower snake_case, the
// non-generic FIT sub-sport when there is one (`yoga`, `lap_swimming`, `road`), else the
// FIT sport (`walking`, `cycling`, `generic`).
import type { MultisportKind } from '../../ipc/bindings/MultisportKind';

/**
 * How the activity page shows speed (spec activity-detail, "Summary"):
 * - `pace_and_speed`: walking, running and hiking show pace in min/km and speed in km/h.
 * - `swim_pace`: pool swims show pace in min/100 m.
 * - `speed`: every other sport shows speed in km/h only.
 */
type SpeedDisplay = 'pace_and_speed' | 'swim_pace' | 'speed';

/**
 * A colour key: one of the ten Astryx categorical data colours, or `neutral`. The same
 * names are the profile colours (`PALETTE` in vault-core profiles/model.rs).
 */
type ColourKey =
  | 'blue'
  | 'orange'
  | 'purple'
  | 'green'
  | 'pink'
  | 'cyan'
  | 'red'
  | 'teal'
  | 'brown'
  | 'indigo'
  | 'neutral';

/**
 * A sport colour: an Astryx Badge colour variant, or `neutral`. The activity list shows a
 * sport as a Badge, and Badge has no brown or indigo, so sports never use those two.
 * Yellow is a Badge variant but not a categorical data colour; `colourVar` maps it.
 */
type SportColour = Exclude<ColourKey, 'brown' | 'indigo'> | 'yellow';

/** What the UI needs to show one sport. */
interface Sport {
  /** British English, sentence case, for example "Strength training". */
  name: string;
  /** Colour key; `colourVar` gives its CSS custom property, `tokens.ts` its value. */
  colour: SportColour;
  speed: SpeedDisplay;
}

type Family =
  | 'walking'
  | 'running'
  | 'hiking'
  | 'cycling'
  | 'swimming'
  | 'pool'
  | 'yoga'
  | 'strength'
  | 'cardio'
  | 'water'
  | 'snow'
  | 'other';

// Each of the eight sports the two real watches recorded has its own colour (docs/research.md).
// Every family colour is an Astryx Badge variant, so a sport's badge in the list has the
// same colour as its route and chart bars (spec appearance, "One colour per sport").
// Water sports take yellow, the one Badge colour left, which is closest to their old
// amber brown. Snow sports share purple with yoga: it is the Badge colour closest to
// indigo, and yoga has no distance, so the two never meet on the map or the distance chart.
// Sub-sports share the colour of their sport, so indoor cycling is blue like cycling.
const FAMILIES: Record<Family, { colour: SportColour; speed: SpeedDisplay }> = {
  walking: { colour: 'green', speed: 'pace_and_speed' },
  running: { colour: 'orange', speed: 'pace_and_speed' },
  hiking: { colour: 'teal', speed: 'pace_and_speed' },
  cycling: { colour: 'blue', speed: 'speed' },
  swimming: { colour: 'cyan', speed: 'speed' },
  pool: { colour: 'cyan', speed: 'swim_pace' },
  yoga: { colour: 'purple', speed: 'speed' },
  strength: { colour: 'red', speed: 'speed' },
  cardio: { colour: 'pink', speed: 'speed' },
  water: { colour: 'yellow', speed: 'speed' },
  snow: { colour: 'purple', speed: 'speed' },
  other: { colour: 'neutral', speed: 'speed' },
};

// Known keys: the sports of both real watches and the common FIT sports and sub-sports
// (FIT SDK 21.223 profile). Every running and walking sub-sport the normaliser treats as on
// foot is here, so its cadence shows as steps/min. `track` is the FIT running sub-sport
// (track cycling is `track_cycling`). `virtual_activity` is left out: the key alone cannot
// tell a virtual run from a virtual ride.
const KNOWN = new Map<string, readonly [name: string, family: Family]>([
  ['generic', ['Other', 'other']],
  // A multisport file's transition legs (add-multisport-activities D2): not a sport, so neutral.
  ['transition', ['Transition', 'other']],
  ['walking', ['Walking', 'walking']],
  ['indoor_walking', ['Indoor walking', 'walking']],
  ['casual_walking', ['Casual walking', 'walking']],
  ['speed_walking', ['Speed walking', 'walking']],
  ['running', ['Running', 'running']],
  ['trail', ['Trail running', 'running']],
  ['treadmill', ['Treadmill running', 'running']],
  ['street', ['Street running', 'running']],
  ['indoor_running', ['Indoor running', 'running']],
  ['track', ['Track running', 'running']],
  ['ultra', ['Ultra running', 'running']],
  ['obstacle', ['Obstacle racing', 'running']],
  ['hiking', ['Hiking', 'hiking']],
  ['mountaineering', ['Mountaineering', 'hiking']],
  ['cycling', ['Cycling', 'cycling']],
  ['indoor_cycling', ['Indoor cycling', 'cycling']],
  ['road', ['Road cycling', 'cycling']],
  ['mountain', ['Mountain biking', 'cycling']],
  ['gravel_cycling', ['Gravel cycling', 'cycling']],
  ['cyclocross', ['Cyclocross', 'cycling']],
  ['spin', ['Spin', 'cycling']],
  ['e_biking', ['E-biking', 'cycling']],
  ['e_bike_mountain', ['E-mountain biking', 'cycling']],
  ['swimming', ['Swimming', 'swimming']],
  ['open_water', ['Open water swimming', 'swimming']],
  ['lap_swimming', ['Lap swimming', 'pool']],
  ['yoga', ['Yoga', 'yoga']],
  ['pilates', ['Pilates', 'yoga']],
  ['flexibility_training', ['Flexibility training', 'yoga']],
  ['strength_training', ['Strength training', 'strength']],
  ['cardio_training', ['Cardio training', 'cardio']],
  ['hiit', ['HIIT', 'cardio']],
  ['elliptical', ['Elliptical', 'cardio']],
  ['stair_climbing', ['Stair climbing', 'cardio']],
  ['rowing', ['Rowing', 'water']],
  ['indoor_rowing', ['Indoor rowing', 'water']],
  ['paddling', ['Paddling', 'water']],
  ['kayaking', ['Kayaking', 'water']],
  ['stand_up_paddleboarding', ['Stand-up paddleboarding', 'water']],
  ['cross_country_skiing', ['Cross-country skiing', 'snow']],
  ['alpine_skiing', ['Alpine skiing', 'snow']],
  ['snowboarding', ['Snowboarding', 'snow']],
  ['snowshoeing', ['Snowshoeing', 'snow']],
]);

/** A key the map does not know reads as words: `rock_climbing` is "Rock climbing". */
function fallbackName(key: string): string {
  const words = key.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Name, colour and speed display for a sport key. Never throws; unknown keys are neutral. */
export function sport(key: string): Sport {
  const known = KNOWN.get(key);
  if (known === undefined) {
    return { name: key === '' ? 'Other' : fallbackName(key), ...FAMILIES.other };
  }
  const [name, family] = known;
  return { name, ...FAMILIES[family] };
}

const MULTISPORT_NAMES: Record<MultisportKind, string> = {
  triathlon: 'Triathlon',
  duathlon: 'Duathlon',
  multisport: 'Multisport',
};

/**
 * The display name of a multisport kind, for the group row, the calendar chip and the leg
 * pills (add-multisport-activities D9). The FIT file holds no name, so it is derived.
 */
export function multisportName(kind: MultisportKind): string {
  return MULTISPORT_NAMES[kind];
}

/** The display name of a sport key, the same in list, filters, activity page and totals. */
export function sportName(key: string): string {
  return sport(key).name;
}

const CATEGORICAL: ReadonlySet<string> = new Set([
  'blue',
  'orange',
  'purple',
  'green',
  'pink',
  'cyan',
  'red',
  'teal',
  'brown',
  'indigo',
]);

/**
 * The Astryx CSS custom property for a colour key, a sport colour or a profile colour:
 * `--color-data-categorical-<colour>`, `--color-data-yellow-4` for yellow (Astryx has no
 * categorical yellow; shade 4 stays readable on light and dark), or `--color-data-neutral`
 * for anything else.
 */
export function colourVar(colour: string): string {
  if (colour === 'yellow') return '--color-data-yellow-4';
  return CATEGORICAL.has(colour) ? `--color-data-categorical-${colour}` : '--color-data-neutral';
}

const BADGE_COLOURS = [
  'blue',
  'cyan',
  'green',
  'orange',
  'pink',
  'purple',
  'red',
  'teal',
  'yellow',
] as const;

/** Astryx Badge variant for a sport colour key. */
export type SportBadge = (typeof BADGE_COLOURS)[number] | 'neutral';

/** The Badge variant for a sport colour key. Only the neutral `other` family has none. */
export function badgeVariant(colour: string): SportBadge {
  return BADGE_COLOURS.find((badge) => badge === colour) ?? 'neutral';
}
