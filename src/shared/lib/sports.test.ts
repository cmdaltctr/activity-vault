import { describe, expect, test } from 'vitest';
import { colourVar, multisportName, sport, sportName } from './sports';

// The ten categorical colours in Astryx 0.7.19 (`--color-data-categorical-<name>`), read
// from node_modules/@astryxdesign/core/dist/astryx.css. Written out so the test does not
// share a list with the code under test.
const CATEGORICAL = [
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
];

// Sport keys the two real watches produced (docs/research.md), as the normaliser keys them.
const REAL_WATCH_SPORTS = [
  'cycling',
  'walking',
  'running',
  'hiking',
  'yoga',
  'lap_swimming',
  'cardio_training',
  'strength_training',
];

describe('sportName (spec activity-list, "Sport names")', () => {
  test.each([
    ['walking', 'Walking'],
    ['running', 'Running'],
    ['cycling', 'Cycling'],
    ['hiking', 'Hiking'],
    ['yoga', 'Yoga'],
    ['strength_training', 'Strength training'],
    ['cardio_training', 'Cardio training'],
    ['lap_swimming', 'Lap swimming'],
    ['open_water', 'Open water swimming'],
    ['indoor_cycling', 'Indoor cycling'],
    ['road', 'Road cycling'],
    ['mountain', 'Mountain biking'],
    ['trail', 'Trail running'],
    ['treadmill', 'Treadmill running'],
    ['cross_country_skiing', 'Cross-country skiing'],
    ['e_biking', 'E-biking'],
    ['hiit', 'HIIT'],
    ['generic', 'Other'],
  ])('%s is named "%s"', (key, name) => {
    expect(sportName(key)).toBe(name);
  });

  test('an unknown key becomes words in sentence case', () => {
    expect(sportName('rock_climbing')).toBe('Rock climbing');
    expect(sportName('disc_golf')).toBe('Disc golf');
    expect(sportName('archery')).toBe('Archery');
  });

  test('a key that is an Object property name is still unknown', () => {
    expect(sport('constructor')).toEqual({
      name: 'Constructor',
      colour: 'neutral',
      speed: 'speed',
    });
  });

  test('an empty key reads as "Other", never an empty name', () => {
    expect(sportName('')).toBe('Other');
  });

  test('sport(key).name is the same name', () => {
    expect(sport('strength_training').name).toBe('Strength training');
    expect(sport('rock_climbing').name).toBe('Rock climbing');
  });
});

describe('sport colour (spec appearance, "One colour per sport")', () => {
  test('every sport from the two real watches has its own categorical colour', () => {
    const colours = REAL_WATCH_SPORTS.map((key) => sport(key).colour);
    for (const colour of colours) expect(CATEGORICAL).toContain(colour);
    expect(new Set(colours).size).toBe(REAL_WATCH_SPORTS.length);
  });

  test('cycling is blue (the spec example)', () => {
    expect(sport('cycling').colour).toBe('blue');
  });

  test('sub-sports keep the colour of their sport family', () => {
    expect(sport('indoor_cycling').colour).toBe(sport('cycling').colour);
    expect(sport('road').colour).toBe(sport('cycling').colour);
    expect(sport('trail').colour).toBe(sport('running').colour);
    expect(sport('treadmill').colour).toBe(sport('running').colour);
    expect(sport('indoor_walking').colour).toBe(sport('walking').colour);
    expect(sport('swimming').colour).toBe(sport('lap_swimming').colour);
  });

  test('an unknown sport gets the neutral colour, the same every time', () => {
    expect(sport('rock_climbing').colour).toBe('neutral');
    expect(sport('disc_golf').colour).toBe('neutral');
    expect(sport('generic').colour).toBe('neutral');
  });

  test('every known sport uses a categorical colour, yellow or neutral', () => {
    const keys = [...REAL_WATCH_SPORTS, 'open_water', 'rowing', 'alpine_skiing', 'hiit'];
    for (const key of keys) {
      expect([...CATEGORICAL, 'yellow', 'neutral']).toContain(sport(key).colour);
    }
  });
});

// The colour variants of Astryx 0.7.19 Badge (`npx astryx component Badge`). The activity
// list shows a sport as a Badge, so a sport colour outside this list shows as a grey
// badge while the map and charts draw it in colour.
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
];

describe('sport colours are Badge variants (spec appearance, "One colour per sport")', () => {
  test('every known sport family uses a Badge colour, or neutral for "Other"', () => {
    for (const [key] of KNOWN_SPORTS) {
      const { colour } = sport(key);
      if (key === 'generic') expect(colour).toBe('neutral');
      else expect(BADGE_COLOURS).toContain(colour);
    }
  });

  test('water sports are yellow and snow sports are purple', () => {
    for (const key of ['rowing', 'indoor_rowing', 'paddling', 'kayaking']) {
      expect(sport(key).colour).toBe('yellow');
    }
    for (const key of ['cross_country_skiing', 'alpine_skiing', 'snowboarding', 'snowshoeing']) {
      expect(sport(key).colour).toBe('purple');
    }
  });

  test('yellow, which Astryx has no categorical data colour for, uses a yellow data shade', () => {
    expect(colourVar('yellow')).toBe('--color-data-yellow-4');
  });
});

// Every known key with the name, colour and speed display the UI shows. A change to any
// entry is a visible change, so it must be made here on purpose too.
const P = 'pace_and_speed';
const S = 'speed';
const KNOWN_SPORTS: readonly (readonly [string, string, string, string])[] = [
  ['generic', 'Other', 'neutral', S],
  ['walking', 'Walking', 'green', P],
  ['indoor_walking', 'Indoor walking', 'green', P],
  ['casual_walking', 'Casual walking', 'green', P],
  ['speed_walking', 'Speed walking', 'green', P],
  ['running', 'Running', 'orange', P],
  ['trail', 'Trail running', 'orange', P],
  ['treadmill', 'Treadmill running', 'orange', P],
  ['street', 'Street running', 'orange', P],
  ['indoor_running', 'Indoor running', 'orange', P],
  ['track', 'Track running', 'orange', P],
  ['ultra', 'Ultra running', 'orange', P],
  ['obstacle', 'Obstacle racing', 'orange', P],
  ['hiking', 'Hiking', 'teal', P],
  ['mountaineering', 'Mountaineering', 'teal', P],
  ['cycling', 'Cycling', 'blue', S],
  ['indoor_cycling', 'Indoor cycling', 'blue', S],
  ['road', 'Road cycling', 'blue', S],
  ['mountain', 'Mountain biking', 'blue', S],
  ['gravel_cycling', 'Gravel cycling', 'blue', S],
  ['cyclocross', 'Cyclocross', 'blue', S],
  ['spin', 'Spin', 'blue', S],
  ['e_biking', 'E-biking', 'blue', S],
  ['e_bike_mountain', 'E-mountain biking', 'blue', S],
  ['swimming', 'Swimming', 'cyan', S],
  ['open_water', 'Open water swimming', 'cyan', S],
  ['lap_swimming', 'Lap swimming', 'cyan', 'swim_pace'],
  ['yoga', 'Yoga', 'purple', S],
  ['pilates', 'Pilates', 'purple', S],
  ['flexibility_training', 'Flexibility training', 'purple', S],
  ['strength_training', 'Strength training', 'red', S],
  ['cardio_training', 'Cardio training', 'pink', S],
  ['hiit', 'HIIT', 'pink', S],
  ['elliptical', 'Elliptical', 'pink', S],
  ['stair_climbing', 'Stair climbing', 'pink', S],
  ['rowing', 'Rowing', 'yellow', S],
  ['indoor_rowing', 'Indoor rowing', 'yellow', S],
  ['paddling', 'Paddling', 'yellow', S],
  ['kayaking', 'Kayaking', 'yellow', S],
  ['stand_up_paddleboarding', 'Stand-up paddleboarding', 'yellow', S],
  ['cross_country_skiing', 'Cross-country skiing', 'purple', S],
  ['alpine_skiing', 'Alpine skiing', 'purple', S],
  ['snowboarding', 'Snowboarding', 'purple', S],
  ['snowshoeing', 'Snowshoeing', 'purple', S],
];

describe('the sport map, entry by entry', () => {
  test.each(KNOWN_SPORTS)('%s is "%s", %s, %s', (key, name, colour, speed) => {
    expect(sport(key)).toEqual({ name, colour, speed });
  });

  test('the real-watch sports also exist as Astryx Badge variants', () => {
    const badgeVariants = ['blue', 'cyan', 'green', 'orange', 'pink', 'purple', 'red', 'teal'];
    for (const key of REAL_WATCH_SPORTS) expect(badgeVariants).toContain(sport(key).colour);
  });
});

describe('sport speed display (spec activity-detail, "Summary")', () => {
  test.each(['walking', 'running', 'hiking', 'trail', 'treadmill', 'indoor_walking'])(
    '%s shows pace in min/km and speed',
    (key) => {
      expect(sport(key).speed).toBe('pace_and_speed');
    },
  );

  test('a pool swim shows pace per 100 m', () => {
    expect(sport('lap_swimming').speed).toBe('swim_pace');
  });

  test.each(['cycling', 'indoor_cycling', 'open_water', 'yoga', 'rock_climbing', 'generic'])(
    '%s shows speed only',
    (key) => {
      expect(sport(key).speed).toBe('speed');
    },
  );
});

describe('colourVar', () => {
  test.each(CATEGORICAL)('%s is the Astryx categorical token', (colour) => {
    expect(colourVar(colour)).toBe(`--color-data-categorical-${colour}`);
  });

  test('neutral is the Astryx data neutral token', () => {
    expect(colourVar('neutral')).toBe('--color-data-neutral');
  });

  test('a profile palette key (vault-core PALETTE) maps to the same token', () => {
    for (const key of ['blue', 'green', 'orange', 'purple', 'red', 'teal', 'pink', 'indigo']) {
      expect(colourVar(key)).toBe(`--color-data-categorical-${key}`);
    }
  });

  test('a key outside the palette falls back to neutral', () => {
    expect(colourVar('magenta')).toBe('--color-data-neutral');
    expect(colourVar('')).toBe('--color-data-neutral');
  });
});

describe('multisport legs (add-multisport-activities D2, D9)', () => {
  test('a transition leg is "Transition" in the neutral other family', () => {
    expect(sport('transition')).toEqual({ name: 'Transition', colour: 'neutral', speed: 'speed' });
  });

  test.each([
    ['triathlon', 'Triathlon'],
    ['duathlon', 'Duathlon'],
    ['multisport', 'Multisport'],
  ] as const)('the %s kind is named "%s"', (kind, name) => {
    expect(multisportName(kind)).toBe(name);
  });
});
