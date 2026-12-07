// Reads Astryx colour tokens at runtime for MapLibre and uPlot (AGENTS.md section 10, design
// D9, task 9.2). Map and charts draw on a canvas, which cannot use `var(--...)`, so they
// need plain colours, and must read them again when macOS switches light or dark.
import { colourVar, sport } from './sports';

/**
 * The plain colour (for example `rgb(1, 113, 227)`) of an Astryx colour token, such as
 * `--color-text-primary`, in the current light or dark mode.
 *
 * Astryx writes its colours as `light-dark(...)`. Reading the custom property itself gives
 * that text back unresolved, which a canvas cannot draw. So a probe element takes
 * `color: var(<name>)`, and its computed `color` is the resolved colour. The probe is
 * added and removed in the same task, so it is never painted.
 */
export function resolveColour(name: string): string {
  const probe = document.createElement('span');
  probe.style.color = `var(${name})`;
  document.documentElement.append(probe);
  const colour = window.getComputedStyle(probe).color;
  probe.remove();
  return colour;
}

/** The plain colour of a sport key, the same as its badge, route and chart colour. */
export function sportColour(key: string): string {
  return resolveColour(colourVar(sport(key).colour));
}

/** The plain colour of a profile colour key (`PALETTE` in vault-core profiles/model.rs). */
export function profileColour(colour: string): string {
  return resolveColour(colourVar(colour));
}

/** Soft translucent fill beneath a line from a resolved `rgb(...)` or `rgba(...)` colour. */
export function softFill(colour: string, alpha = 0.12): string | undefined {
  const match = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(colour);
  if (match === null) return undefined;
  const [, r, g, b] = match;
  if (r === undefined || g === undefined || b === undefined) return undefined;
  return `rgba(${r}, ${g}, ${b}, ${String(alpha)})`;
}

/**
 * Calls `callback` each time macOS switches between light and dark mode, so map styles
 * and chart colours can be read again (spec appearance, "Follow macOS appearance").
 * Returns a function that stops the callbacks. Component tests must stub `matchMedia`,
 * which jsdom does not have.
 */
export function onAppearanceChange(callback: () => void): () => void {
  const query = window.matchMedia('(prefers-color-scheme: dark)');
  query.addEventListener('change', callback);
  return () => {
    query.removeEventListener('change', callback);
  };
}
