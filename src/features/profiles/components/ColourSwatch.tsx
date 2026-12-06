// A round swatch in a profile colour. The colour is the Astryx categorical data token for
// the palette key (`colourVar`), so it follows light and dark mode with the rest of the app.
import { Icon } from '@astryxdesign/core/Icon';
import type { SVGProps } from 'react';

import { colourVar } from '../../../shared/lib/sports';

// A filled circle drawn in the current text colour. Icon sizes it and sets that colour.
function Disc(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" {...props}>
      <circle cx="8" cy="8" r="8" fill="currentColor" />
    </svg>
  );
}

// The chosen swatch in a colour picker: a smaller disc inside a ring, so the choice shows
// by shape as well as by the pressed background.
function Ring(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 16 16" {...props}>
      <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="8" cy="8" r="4" fill="currentColor" />
    </svg>
  );
}

function monogramIcon(initial: string) {
  return function Monogram(props: SVGProps<SVGSVGElement>) {
    return (
      <svg viewBox="0 0 24 24" {...props}>
        <circle cx="12" cy="12" r="12" fill="currentColor" />
        <text
          x="12"
          y="12.5"
          textAnchor="middle"
          dominantBaseline="central"
          fill="var(--color-on-accent)"
          fontSize="11"
          fontWeight="600"
        >
          {initial}
        </text>
      </svg>
    );
  };
}

interface ColourSwatchProps {
  /** A palette key, for example `blue`. */
  colour: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Draws the swatch as a ring, for the chosen colour in a picker. */
  isSelected?: boolean;
  /** Optional name whose initial is shown inside the swatch. */
  monogram?: string;
}

export function ColourSwatch({
  colour,
  size = 'md',
  isSelected = false,
  monogram,
}: ColourSwatchProps) {
  const initial = monogram?.trim().charAt(0).toUpperCase() ?? '';
  const glyph = isSelected ? Ring : initial ? monogramIcon(initial) : Disc;
  const iconSize = size === 'xl' ? 'lg' : size;
  return (
    <Icon
      icon={glyph}
      size={iconSize}
      style={{
        color: `var(${colourVar(colour)})`,
        ...(size === 'xl'
          ? { width: 'var(--size-element-lg)', height: 'var(--size-element-lg)' }
          : {}),
      }}
    />
  );
}
