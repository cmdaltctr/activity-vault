import { describe, expect, it } from 'vitest';
import { multisportKind } from './multisport';

describe('multisportKind', () => {
  it('names swim, bike and run a triathlon, with or without transitions', () => {
    expect(multisportKind(['swimming', 'transition', 'cycling', 'transition', 'running'])).toBe(
      'triathlon',
    );
    expect(multisportKind(['swimming', 'cycling', 'running'])).toBe('triathlon');
  });

  it('names run, bike and run a duathlon', () => {
    expect(multisportKind(['running', 'transition', 'cycling', 'transition', 'running'])).toBe(
      'duathlon',
    );
  });

  it('reads the decoder’s camelCase names and treats an unnamed number as a sport', () => {
    expect(multisportKind(['swimming', 'transition', 'cycling', 'running'])).toBe('triathlon');
    expect(multisportKind(['swimming', 'cycling', 'running', 254])).toBe('multisport');
    expect(multisportKind(['fitnessEquipment', 'running'])).toBe('multisport');
  });

  it('names any other set of two or more sessions multisport', () => {
    expect(multisportKind(['swimming', 'running'])).toBe('multisport');
    expect(multisportKind(['running', 'cycling'])).toBe('multisport');
    expect(multisportKind(['cycling', 'swimming', 'running'])).toBe('multisport');
    expect(multisportKind(['swimming', 'cycling', 'running', 'running'])).toBe('multisport');
    expect(multisportKind(['running', 'cycling', 'running', 'swimming'])).toBe('multisport');
    expect(multisportKind(['running', 'transition'])).toBe('multisport');
    expect(multisportKind(['transition', 'transition'])).toBe('multisport');
  });

  it('gives no kind for a single session or none', () => {
    expect(multisportKind(['running'])).toBeNull();
    expect(multisportKind(['transition'])).toBeNull();
    expect(multisportKind([])).toBeNull();
  });
});
