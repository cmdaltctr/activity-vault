// A round swatch in a profile colour. The colour is the Astryx categorical data token for
// the palette key (`colourVar`), so it follows light and dark mode with the rest of the app.
import { Icon } from '@astryxdesign/core/Icon';
import { useMemo } from 'react';

import { makeSwatchIcon } from '../../../shared/lib/icons';
import { colourVar } from '../../../shared/lib/sports';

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
  const token = colourVar(colour);
  const isXl = size === 'xl';
  const glyph = useMemo(
    () => makeSwatchIcon(token, { isSelected, initial, isXl }),
    [token, isSelected, initial, isXl],
  );
  const iconSize = isXl ? 'lg' : size;
  return <Icon icon={glyph} size={iconSize} />;
}
