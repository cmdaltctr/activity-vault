// Separate Start date and End date pickers, shared by the Activities, Heart Rate and Steps filters.
// Dates can be typed day first (DD/MM/YY or DD/MM/YYYY) or picked from the calendar.
import { InternationalizationProvider } from '@astryxdesign/core/i18n';
import { HStack } from '@astryxdesign/core/Layout';

import { withEnd, withStart, type DateBounds } from '../lib/date-bounds';
import { DayFirstDateInput } from './DayFirstDateInput';

/** Day-first locale, so typed text such as 11/12/26 reads as 11 December 2026. */
const DAY_FIRST_LOCALE = 'en-GB';

interface DateBoundsInputsProps {
  value: DateBounds;
  onChange: (next: DateBounds) => void;
  size?: 'sm' | 'md';
}

/** `Start date` and `End date` inputs. The end date cannot be before the start date. */
export function DateBoundsInputs({ value, onChange, size = 'md' }: DateBoundsInputsProps) {
  return (
    <InternationalizationProvider locale={DAY_FIRST_LOCALE}>
      <HStack gap={3} vAlign="end" wrap="wrap">
        <DayFirstDateInput
          label="Start date"
          size={size}
          value={value.start}
          onChange={(start) => {
            onChange(withStart(value, start));
          }}
        />
        <DayFirstDateInput
          label="End date"
          size={size}
          value={value.end}
          min={value.start}
          onChange={(end) => {
            onChange(withEnd(value, end));
          }}
        />
      </HStack>
    </InternationalizationProvider>
  );
}
