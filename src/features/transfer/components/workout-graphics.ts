// Token-coloured SVG for the workout editor: the overview strip of step bars and the step
// card accent. Built with createElement, as `calendar-glyphs.ts` does, so the JSX stays
// pure Astryx; every colour is an Astryx data colour token (AGENTS.md section 10).
import { createElement, type ReactElement } from 'react';

import { colourVar } from '../../../shared/lib/sports';
import type { OverviewBar } from '../lib/workout-summary';

/** Bar heights out of 100, from the bottom of the strip (design D5). */
const HEIGHTS: Record<OverviewBar['height'], number> = { tall: 100, medium: 66, short: 36 };

/** Gap between bars as a share of the whole strip width. */
const GAP_SHARE = 0.004;

function fill(colour: string): string {
  return `var(${colourVar(colour)})`;
}

/** The overview strip: one bar per step, width by estimated time, height by step type. */
export function WorkoutOverviewGraphic({ bars }: { bars: OverviewBar[] }): ReactElement {
  const total = bars.reduce((sum, bar) => sum + bar.weight, 0);
  const gap = total * GAP_SHARE;
  const width = Math.max(1, total + gap * Math.max(0, bars.length - 1));
  let x = 0;
  const rects = bars.map((bar, index) => {
    const height = HEIGHTS[bar.height];
    const rect = createElement(
      'rect',
      {
        key: index,
        x,
        y: 100 - height,
        width: bar.weight,
        height,
        fill: fill(bar.colour),
        'data-step-type': bar.stepType,
      },
      createElement('title', null, bar.label),
    );
    x += bar.weight + gap;
    return rect;
  });
  return createElement(
    'svg',
    {
      viewBox: `0 0 ${String(width)} 100`,
      preserveAspectRatio: 'none',
      role: 'img',
      'aria-label': `Workout overview: ${bars.map((bar) => bar.label).join('; ')}`,
      'data-workout-overview': 'true',
      style: { width: '100%', height: 'var(--spacing-12)', display: 'block' },
    },
    ...rects,
  );
}

/** The coloured left edge of a step card; it stretches to the card's height. */
export function StepAccent({ colour }: { colour: string }): ReactElement {
  return createElement(
    'svg',
    {
      viewBox: '0 0 4 40',
      preserveAspectRatio: 'none',
      'aria-hidden': true,
      'data-step-accent': colour,
      style: { width: 'var(--spacing-1)', alignSelf: 'stretch', flexShrink: 0 },
    },
    createElement('rect', { x: 0, y: 0, width: 4, height: 40, rx: 2, fill: fill(colour) }),
  );
}
