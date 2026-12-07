import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { onAppearanceChange, profileColour, resolveColour, sportColour } from './tokens';

// jsdom has no real CSS, so getComputedStyle is stubbed. Astryx defines its colours with
// light-dark(), which a custom property read returns unresolved; the stub answers only
// for the `color` of an element whose inline colour is `var(<token>)`, which is how a
// browser resolves light-dark() to a plain colour for the current mode.
const LIGHT: Record<string, string> = {
  '--color-data-categorical-blue': 'rgb(1, 113, 227)',
  '--color-data-categorical-green': 'rgb(11, 153, 31)',
  '--color-data-neutral': 'rgb(132, 148, 163)',
  '--color-text-primary': 'rgb(20, 20, 20)',
};
const DARK: Record<string, string> = {
  ...LIGHT,
  '--color-data-neutral': 'rgb(140, 147, 155)',
  '--color-text-primary': 'rgb(240, 240, 240)',
};

let mode: Record<string, string> = LIGHT;

function stubComputedStyle(): void {
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element: Element) => {
    // A browser computes no style for an element outside the document.
    if (!element.isConnected) return { color: '' } as CSSStyleDeclaration;
    const inline = (element as HTMLElement).style.color;
    const name = /^var\((--[a-z0-9-]+)\)$/.exec(inline)?.[1];
    return { color: name === undefined ? '' : (mode[name] ?? '') } as CSSStyleDeclaration;
  });
}

beforeEach(() => {
  mode = LIGHT;
  stubComputedStyle();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('resolveColour', () => {
  test('resolves a token to the plain colour of the current mode', () => {
    expect(resolveColour('--color-text-primary')).toBe('rgb(20, 20, 20)');
    mode = DARK;
    expect(resolveColour('--color-text-primary')).toBe('rgb(240, 240, 240)');
  });

  test('leaves no probe element behind in the document', () => {
    const before = document.documentElement.outerHTML;
    resolveColour('--color-text-primary');
    expect(document.documentElement.outerHTML).toBe(before);
  });
});

describe('sportColour and profileColour (spec appearance, "One colour per sport")', () => {
  test('a sport resolves to its categorical colour', () => {
    expect(sportColour('cycling')).toBe('rgb(1, 113, 227)');
    expect(sportColour('indoor_cycling')).toBe('rgb(1, 113, 227)');
  });

  test('an unknown sport resolves to the neutral colour of the current mode', () => {
    expect(sportColour('rock_climbing')).toBe('rgb(132, 148, 163)');
    mode = DARK;
    expect(sportColour('rock_climbing')).toBe('rgb(140, 147, 155)');
  });

  test('a profile colour key resolves to the same categorical colour', () => {
    expect(profileColour('green')).toBe('rgb(11, 153, 31)');
    expect(profileColour('magenta')).toBe('rgb(132, 148, 163)');
  });
});

describe('onAppearanceChange (spec appearance, "Follow macOS appearance")', () => {
  function stubMatchMedia() {
    const listeners = new Set<() => void>();
    const query = {
      addEventListener: vi.fn((type: string, listener: () => void) => {
        if (type === 'change') listeners.add(listener);
      }),
      removeEventListener: vi.fn((type: string, listener: () => void) => {
        if (type === 'change') listeners.delete(listener);
      }),
    };
    const matchMedia = vi.fn(() => query);
    vi.stubGlobal('matchMedia', matchMedia);
    const fire = () => {
      for (const listener of listeners) listener();
    };
    return { matchMedia, query, listeners, fire };
  }

  test('listens to the macOS dark mode media query', () => {
    const { matchMedia, query } = stubMatchMedia();
    onAppearanceChange(() => undefined);
    expect(matchMedia).toHaveBeenCalledWith('(prefers-color-scheme: dark)');
    expect(query.addEventListener).toHaveBeenCalledWith('change', expect.any(Function));
  });

  test('calls back on each switch, and colours read in the callback are the new ones', () => {
    const { fire } = stubMatchMedia();
    const seen: string[] = [];
    onAppearanceChange(() => seen.push(resolveColour('--color-text-primary')));
    mode = DARK;
    fire();
    mode = LIGHT;
    fire();
    expect(seen).toEqual(['rgb(240, 240, 240)', 'rgb(20, 20, 20)']);
  });

  test('the returned function stops the callbacks', () => {
    const { fire, listeners } = stubMatchMedia();
    const callback = vi.fn();
    const stop = onAppearanceChange(callback);
    stop();
    fire();
    expect(callback).not.toHaveBeenCalled();
    expect(listeners.size).toBe(0);
  });
});
