// One date field that reads typed text day first (DD/MM/YY) and shows its value the same way.
//
// Astryx 0.7.19 (and 0.7.22) moves an open calendar to a typed date only while the date is
// still being typed. A two-digit year is not complete until Enter, so Enter saved the date but
// the open calendar stayed on the old month (TDR-015). After Enter, this field closes and
// reopens its calendar with the field's own keys (Escape, ArrowDown), so it opens on the new date.
import { DateInput } from '@astryxdesign/core/DateInput';
import type { ISODateString } from '@astryxdesign/core/Calendar';
import { useRef, type KeyboardEvent } from 'react';

import { formatDayMonthYear } from '../lib/date-bounds';

const DATE_HINT = 'DD/MM/YY';

interface DayFirstDateInputProps {
  label: string;
  size: 'sm' | 'md';
  value: ISODateString | null;
  min?: ISODateString | null;
  onChange: (value: ISODateString | null) => void;
}

function pressKey(input: HTMLInputElement, key: string) {
  input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

/** Waits for React to render the last key's state before the next key reads it. */
function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Closes and reopens the open calendar so it shows the month of the committed date. */
async function reopenCalendar(input: HTMLInputElement) {
  await nextTask();
  const isOpen = input.getAttribute('aria-expanded') === 'true';
  if (!isOpen || document.activeElement !== input) return;
  pressKey(input, 'Escape');
  await nextTask();
  pressKey(input, 'ArrowDown');
}

/**
 * Fits the calendar icon, DD/MM/YYYY and the clear button. The input has a minimum width of
 * about 180 px, so a narrower slot lets the box spill over the gap to the next field.
 */
const DATE_FIELD_WIDTH = 192;

/** A `DD/MM/YY` date field whose open calendar follows a date typed and committed with Enter. */

export function DayFirstDateInput({ label, size, value, min, onChange }: DayFirstDateInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const input = inputRef.current;
    if (event.key !== 'Enter' || input === null) return;
    void reopenCalendar(input);
  };

  return (
    <DateInput
      ref={inputRef}
      label={label}
      width={DATE_FIELD_WIDTH}
      size={size}
      placeholder={DATE_HINT}
      format={formatDayMonthYear}
      value={value ?? undefined}
      {...(min !== undefined && min !== null && { min })}
      onChange={(next) => {
        onChange(next ?? null);
      }}
      onKeyDown={handleKeyDown}
      weekStartsOn="mon"
      hasClear
    />
  );
}
