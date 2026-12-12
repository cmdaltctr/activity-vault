// The VO2 Max gauge: a 300° arc in five rating colours with a dot at the value. Built with
// createElement like the workout graphics, so the JSX stays pure Astryx; colours are Astryx
// data colour tokens (AGENTS.md section 10).
import { createElement, type ReactElement } from 'react';

import { colourVar } from '../../../shared/lib/sports';
import { VO2_RATINGS } from '../lib/vo2-rating';

const START = 210; // degrees, clockwise from 12 o'clock: bottom left
const SWEEP = 300; // the arc runs clockwise from 210° round to 150°
const GAP = 3; // degrees between segments
const R = 80;
const C = 100;

function point(angle: number): [number, number] {
  const rad = ((angle - 90) * Math.PI) / 180;
  return [C + R * Math.cos(rad), C + R * Math.sin(rad)];
}

function arc(from: number, to: number): string {
  const [x1, y1] = point(from);
  const [x2, y2] = point(to);
  const large = to - from > 180 ? 1 : 0;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${String(R)} ${String(R)} 0 ${String(large)} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

/** Gauge for a position from 0 (worst) to 1 (best), with the value and unit in the middle. */
export function Vo2GaugeGraphic({
  position,
  value,
}: {
  position: number;
  value: string;
}): ReactElement {
  const sweep = SWEEP;
  const part = sweep / 5;
  const worstFirst = [...VO2_RATINGS].reverse();
  const segments = worstFirst.map((r, i) =>
    createElement('path', {
      key: r.rating,
      d: arc(START + i * part + GAP / 2, START + (i + 1) * part - GAP / 2),
      fill: 'none',
      stroke: `var(${colourVar(r.variant)})`,
      strokeWidth: 8,
      strokeLinecap: 'round',
    }),
  );
  const at = Math.min(1, Math.max(0, position));
  const ratingAt = worstFirst[Math.min(4, Math.floor(at * 5))];
  const [x, y] = point(START + at * sweep);
  const dot = createElement('circle', {
    cx: x,
    cy: y,
    r: 9,
    fill: `var(${colourVar(ratingAt?.variant ?? 'neutral')})`,
    stroke: 'var(--color-background-card)',
    strokeWidth: 3,
  });
  return createElement(
    'svg',
    {
      viewBox: '0 0 200 175',
      role: 'img',
      'aria-label': `VO2 Max ${value} ml/kg/min`,
      'data-vo2-gauge': at.toFixed(3),
      style: { width: '100%', maxWidth: 'calc(var(--spacing-12) * 5)', display: 'block' },
    },
    ...segments,
    dot,
    createElement(
      'text',
      {
        x: C,
        y: C + 8,
        textAnchor: 'middle',
        fill: 'var(--color-text-primary)',
        style: {
          fontFamily: 'var(--font-family-body)',
          fontSize: 'var(--text-display-2-size)',
          fontWeight: 'var(--font-weight-bold)',
        },
      },
      value,
    ),
    createElement(
      'text',
      {
        x: C,
        y: C + 32,
        textAnchor: 'middle',
        fill: 'var(--color-text-secondary)',
        style: { fontFamily: 'var(--font-family-body)', fontSize: 'var(--text-supporting-size)' },
      },
      'ml/kg/min',
    ),
  );
}
