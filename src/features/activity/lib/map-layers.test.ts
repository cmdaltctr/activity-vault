import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

import { MAP_TOKENS } from './map-layers';

// The theme the app loads (src/astryx-themes.ts) and the core defaults under it. Vitest
// runs from the project root.
const THEME_CSS = [
  'node_modules/@astryxdesign/core/dist/astryx.css',
  'node_modules/@astryxdesign/theme-neutral/dist/theme.css',
].map((path) => new TextDecoder().decode(readFileSync(path)));

/** Every value the CSS gives a custom property, with `light-dark(a, b)` split in two. */
function tokenValues(name: string): string[] {
  const pattern = new RegExp(`${name}:\\s*([^;}]+)`, 'g');
  return THEME_CSS.flatMap((css) => [...css.matchAll(pattern)]).flatMap((match) => {
    const value = (match[1] ?? '').trim();
    const pair = /^light-dark\((.+),(.+)\)$/.exec(value);
    return pair ? [(pair[1] ?? '').trim(), (pair[2] ?? '').trim()] : [value];
  });
}

/** Relative luminance (0 black, 1 white) of `#rgb` or `#rrggbb`; NaN for anything else. */
function luminance(colour: string): number {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(colour)?.[1];
  if (hex === undefined) return Number.NaN;
  const full = hex.length === 3 ? hex.replace(/./g, (c) => c + c) : hex;
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('the route casing is dark in light and dark mode (spec appearance "Dark mode map")', () => {
  const values = tokenValues(MAP_TOKENS.casing);
  expect(values.length).toBeGreaterThan(0);
  // Each value is a plain colour (no `var()` that could switch with the mode) and dark.
  for (const value of values) expect(luminance(value)).toBeLessThan(0.2);
});
