import { describe, expect, test } from 'vitest';

import type { Profile } from '../../../ipc/bindings/Profile';
import { canConfirmDelete, nameProblem, nextColour, PALETTE } from './profile-rules';

describe('nameProblem (spec profiles, "Create a profile")', () => {
  test('a name of only spaces is refused', () => {
    expect(nameProblem('   ')).toBe('Enter a name for the profile.');
  });

  test('" Sam " is fine: the spaces at the ends do not count', () => {
    expect(nameProblem(' Sam ')).toBeNull();
  });

  test('40 characters are fine, 41 are refused', () => {
    expect(nameProblem('a'.repeat(40))).toBeNull();
    expect(nameProblem('a'.repeat(41))).toBe('A profile name can have at most 40 characters.');
  });

  test('length counts characters, not UTF-16 units, the same as Rust', () => {
    // Each emoji is one character but two UTF-16 units.
    expect(nameProblem('\u{1F3C3}'.repeat(40))).toBeNull();
  });
});

describe('canConfirmDelete (spec profiles, "Wrong confirmation")', () => {
  test('a different name keeps delete disabled', () => {
    expect(canConfirmDelete('Tess', 'Test')).toBe(false);
    expect(canConfirmDelete('', 'Test')).toBe(false);
  });

  test('the same letters in another case keep delete disabled', () => {
    expect(canConfirmDelete('test', 'Test')).toBe(false);
  });

  test('the exact name enables delete, also with spaces at the ends', () => {
    expect(canConfirmDelete('Test', 'Test')).toBe(true);
    expect(canConfirmDelete(' Test ', 'Test')).toBe(true);
  });
});

describe('nextColour', () => {
  const profile = (colour: string) => ({ colour }) as Profile;

  test('is the first palette colour no profile uses yet', () => {
    expect(nextColour([])).toBe('blue');
    expect(nextColour([profile('blue'), profile('orange')])).toBe('green');
  });

  test('is the first colour again when every colour is used', () => {
    expect(nextColour(PALETTE.map((key) => profile(key)))).toBe('blue');
  });
});
