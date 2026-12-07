// Pure token-tinted SVG icon factories for calendar sport accents and year-view day bars.
// Follows the same createElement pattern as src/shared/lib/icons.ts so JSX stays 100% pure Astryx.
import { createElement, type ComponentType, type SVGProps } from 'react';

type IconSvgProps = SVGProps<SVGSVGElement>;
type CalendarGlyphComponent = ComponentType<IconSvgProps>;

const accentCache = new Map<string, CalendarGlyphComponent>();
const scheduledCache = new Map<string, CalendarGlyphComponent>();
const yearIndicatorCache = new Map<string, CalendarGlyphComponent>();

/** Vertical sport-coloured accent bar for completed activity chips. */
export function getSportAccentGlyph(tokenVar: string, sportKey: string): CalendarGlyphComponent {
  const cacheKey = `${tokenVar}:${sportKey}`;
  const cached = accentCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const glyph: CalendarGlyphComponent = function SportAccentGlyph({ style, ...props }) {
    return createElement(
      'svg',
      {
        viewBox: '0 0 6 20',
        'aria-hidden': true,
        'data-sport-accent': sportKey,
        'data-colour-var': tokenVar,
        style: { ...style, color: `var(${tokenVar})` },
        ...props,
      },
      createElement('rect', {
        x: '1',
        y: '1',
        width: '4',
        height: '18',
        rx: '2',
        fill: 'currentColor',
      }),
    );
  };
  accentCache.set(cacheKey, glyph);
  return glyph;
}

/** Dashed-outline badge glyph distinguishing scheduled workouts from completed activities. */
export function getScheduledGlyph(tokenVar: string): CalendarGlyphComponent {
  const cached = scheduledCache.get(tokenVar);
  if (cached !== undefined) return cached;

  const glyph: CalendarGlyphComponent = function ScheduledGlyph({ style, ...props }) {
    return createElement(
      'svg',
      {
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': true,
        'data-scheduled-glyph': 'true',
        style: { ...style, color: `var(${tokenVar})` },
        ...props,
      },
      createElement('rect', {
        x: '1.5',
        y: '1.5',
        width: '13',
        height: '13',
        rx: '3',
        stroke: 'currentColor',
        strokeWidth: '1.6',
        strokeDasharray: '2.5 2',
      }),
      createElement('circle', {
        cx: '8',
        cy: '8',
        r: '2.2',
        fill: 'currentColor',
      }),
    );
  };
  scheduledCache.set(tokenVar, glyph);
  return glyph;
}

/**
 * Horizontal day indicator bar for Year view mini-months: coloured segments for recorded
 * activity sports (`colourVar` CSS custom properties) and a distinct dashed bar for scheduled days.
 */
export function getYearDayIndicatorGlyph(
  sportTokens: readonly string[],
  hasScheduled: boolean,
): CalendarGlyphComponent {
  const visibleTokens = sportTokens.slice(0, 3);
  const cacheKey = `${visibleTokens.join(',')}|${hasScheduled ? '1' : '0'}`;
  const cached = yearIndicatorCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const glyph: CalendarGlyphComponent = function YearDayIndicatorGlyph({ style, ...props }) {
    const children: ReturnType<typeof createElement>[] = [];
    if (visibleTokens.length > 0) {
      const gap = 1.5;
      const totalWidth = 20;
      const segWidth = (totalWidth - gap * (visibleTokens.length - 1)) / visibleTokens.length;
      visibleTokens.forEach((tokenVar, index) => {
        children.push(
          createElement('rect', {
            key: `a${String(index)}`,
            x: String(index * (segWidth + gap)),
            y: '1',
            width: String(segWidth),
            height: '3.2',
            rx: '1.6',
            fill: `var(${tokenVar})`,
          }),
        );
      });
    }
    if (hasScheduled) {
      children.push(
        createElement('line', {
          key: 'sched',
          x1: '1',
          y1: visibleTokens.length > 0 ? '6.5' : '3.5',
          x2: '19',
          y2: visibleTokens.length > 0 ? '6.5' : '3.5',
          stroke: 'var(--color-accent)',
          strokeWidth: '1.8',
          strokeLinecap: 'round',
          strokeDasharray: '3 2.5',
        }),
      );
    }
    return createElement(
      'svg',
      {
        viewBox: '0 0 20 8',
        fill: 'none',
        'aria-hidden': true,
        'data-year-activity-bars': String(visibleTokens.length),
        'data-year-scheduled': hasScheduled ? 'true' : 'false',
        style,
        ...props,
      },
      ...children,
    );
  };
  yearIndicatorCache.set(cacheKey, glyph);
  return glyph;
}
