import { describe, expect, test } from 'vitest';
import { fitSportName, isFootSport, isRunSport, snakeCase, sportNames } from './sport';

describe('snakeCase', () => {
  test.each([
    ['walking', 'walking'],
    ['lapSwimming', 'lap_swimming'],
    ['indoorCycling', 'indoor_cycling'],
    ['strengthTraining', 'strength_training'],
    ['fenix3Hr', 'fenix3_hr'],
    ['fenix5s', 'fenix5s'],
  ])('%s becomes %s', (input, expected) => {
    expect(snakeCase(input)).toBe(expected);
  });
});

describe('sportNames (spec activity-list, "Sport names")', () => {
  test('training/yoga is keyed as yoga', () => {
    expect(sportNames('training', 'yoga')).toEqual({ sport: 'yoga', subSport: 'yoga' });
  });

  test('training/strengthTraining is keyed as strength_training', () => {
    expect(sportNames('training', 'strengthTraining')).toEqual({
      sport: 'strength_training',
      subSport: 'strength_training',
    });
  });

  test('swimming/lapSwimming is keyed as lap_swimming', () => {
    expect(sportNames('swimming', 'lapSwimming')).toEqual({
      sport: 'lap_swimming',
      subSport: 'lap_swimming',
    });
  });

  test('cycling/generic is keyed as cycling, with no sub-sport', () => {
    expect(sportNames('cycling', 'generic')).toEqual({ sport: 'cycling', subSport: null });
  });

  test('a missing sub-sport keys by the sport', () => {
    expect(sportNames('running', undefined)).toEqual({ sport: 'running', subSport: null });
  });

  test('a sport name made of two words is snake_case', () => {
    expect(sportNames('crossCountrySkiing', 'generic').sport).toBe('cross_country_skiing');
  });

  test('a missing or unknown (numeric) sport is generic, never empty', () => {
    expect(sportNames(undefined, undefined)).toEqual({ sport: 'generic', subSport: null });
    expect(sportNames(250, 200)).toEqual({ sport: 'generic', subSport: null });
  });
});

describe('fitSportName keeps the parent FIT sport the key can hide', () => {
  test('running/street keys as street but its FIT sport is running', () => {
    expect(sportNames('running', 'street').sport).toBe('street');
    expect(fitSportName('running')).toBe('running');
  });

  test('a two-word sport is snake_case; a missing or numeric one is generic', () => {
    expect(fitSportName('fitnessEquipment')).toBe('fitness_equipment');
    expect(fitSportName(undefined)).toBe('generic');
    expect(fitSportName(250)).toBe('generic');
  });
});

describe('isFootSport and isRunSport follow the FIT sport', () => {
  test.each([
    ['running', 'virtual_activity', true, true],
    ['walking', 'casual_walking', true, false],
    ['hiking', null, true, false],
    ['mountaineering', null, true, false],
    // A sport that does not say how the body moves: the sub-sport decides.
    ['fitness_equipment', 'treadmill', true, true],
    ['fitness_equipment', 'indoor_walking', true, false],
    ['generic', 'track', true, true],
    ['fitness_equipment', 'elliptical', false, false],
    ['fitness_equipment', null, false, false],
    // A named sport wins over a running sub-sport name.
    ['cycling', 'track', false, false],
    ['cycling', 'virtual_activity', false, false],
    ['training', 'indoor_walking', false, false],
  ] as const)('%s/%s: foot %s, run %s', (sport, subSport, foot, run) => {
    expect(isFootSport(sport, subSport)).toBe(foot);
    expect(isRunSport(sport, subSport)).toBe(run);
  });
});
