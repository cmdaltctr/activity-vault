// The profile colour picker: one round swatch per palette colour, in a row that fits the
// dialog. It follows the Astryx useGridFocus colour swatch block: one Tab stop, the arrow
// keys move between swatches, and Space or Enter chooses one. Each swatch is named after
// its colour; the chosen one is pressed and drawn as a ring.
import { Field } from '@astryxdesign/core/Field';
import { useListFocus } from '@astryxdesign/core/hooks';
import { ToggleButton, ToggleButtonGroup } from '@astryxdesign/core/ToggleButton';
import { useId } from 'react';

import { PALETTE } from '../lib/profile-rules';
import { ColourSwatch } from './ColourSwatch';

function colourName(key: string): string {
  return key.charAt(0).toUpperCase() + key.slice(1);
}

export function ColourField({
  value,
  onChange,
}: {
  value: string;
  onChange: (key: string) => void;
}) {
  const id = useId();
  const { listRef, handleKeyDown, handleFocus } = useListFocus<HTMLDivElement>({
    itemSelector: 'button',
    orientation: 'horizontal',
    hasRovingTabIndex: true,
  });

  // The focus handlers sit on the Field: its typed props take a ref, the group's do not.
  // The swatches are the only buttons inside it.
  return (
    <Field
      ref={listRef}
      onKeyDown={handleKeyDown}
      onFocus={handleFocus}
      label="Colour"
      inputID={`${id}-group`}
      labelID={`${id}-label`}
      isGroupLabel
    >
      <ToggleButtonGroup
        id={`${id}-group`}
        aria-labelledby={`${id}-label`}
        label="Colour"
        value={value}
        // A single-choice group sends null when the chosen swatch is pressed again.
        // A profile always has a colour, so that press keeps the current one.
        onChange={(next) => {
          if (next !== null) onChange(next);
        }}
      >
        {PALETTE.map((key) => (
          <ToggleButton
            key={key}
            value={key}
            label={colourName(key)}
            isIconOnly
            icon={<ColourSwatch colour={key} />}
            pressedIcon={<ColourSwatch colour={key} isSelected />}
          />
        ))}
      </ToggleButtonGroup>
    </Field>
  );
}
