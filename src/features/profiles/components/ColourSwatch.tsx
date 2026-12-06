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

interface ColourSwatchProps {
  /** A palette key, for example `blue`. */
  colour: string;
  size?: 'sm' | 'md' | 'lg';
}

export function ColourSwatch({ colour, size = 'md' }: ColourSwatchProps) {
  return <Icon icon={Disc} size={size} style={{ color: `var(${colourVar(colour)})` }} />;
}
