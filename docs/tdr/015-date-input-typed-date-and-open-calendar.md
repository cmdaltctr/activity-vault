# TDR-015: Typed dates and the open calendar in the Start date and End date fields

- **Date:** 2026-12-11
- **Status:** Accepted
- **Deciders:** Project owner
- **Tags:** ui, astryx, date-input, filters

## Context

The Activities, Heart Rate and Steps filters replaced the single `DateRangeInput` with two `DateInput` fields, `Start date` and `End date` (`src/shared/ui/DateBoundsInputs.tsx`). Each field opens independently, as in a flight picker. The owner wanted to type a date as `DD/MM/YY` instead of scrolling the calendar.

Two problems came up:

1. Astryx reads typed text in the order of the provider locale. Outside an `InternationalizationProvider` the locale is `en`, which reads `03/02/26` month first, as 2 March.
2. With the calendar open, typing `02/05/25` and pressing Enter saved the date (the page updated), but the calendar stayed on the old month until it was closed and opened again.

### Root cause

In `@astryxdesign/core@0.7.19`, `useTypedDateField` calls `onTypedDate`, which moves the open calendar with `CalendarHandle.navigateTo`, only when the text becomes a complete date during typing. A two-digit year is not complete while typing, because the user may go on to type four digits. On Enter, `commit()` reports the date but does not call `onTypedDate`. `Calendar` keeps its shown month after it mounts, so it does not follow the new value. `@astryxdesign/core@0.7.22` has the same code, so an upgrade does not fix it.

## Decision

- `DateBoundsInputs` wraps both fields in `<InternationalizationProvider locale="en-GB">`, so typed text reads day first. Two-digit years use Astryx's window (up to 80 years back, 19 years ahead).
- Each field shows its value as `DD/MM/YY` (`formatDayMonthYear` in `src/shared/lib/date-bounds.ts`) with the placeholder `DD/MM/YY`.
- `src/shared/ui/DayFirstDateInput.tsx` adds an `onKeyDown` handler, which Astryx chains after its own. After Enter, if the calendar is still open and the input still has focus, it sends the field's own keys: `Escape` (close), then `ArrowDown` (open). The calendar mounts again and opens on the committed date. Focus stays in the input.
- `src/shared/ui/DateBoundsInputs.test.tsx` covers it: with the calendar open, typing `02/05/25` and pressing Enter must show May 2025. The test fails without the handler.

## Consequences

### Positive

- Typed dates, including two-digit years, show at once in the open calendar.
- The workaround uses only public behaviour: a chained `onKeyDown` and the keys the field documents.

### Negative

- The calendar closes and opens again on Enter, so a screen reader may announce it twice.

### Neutral

- Remove the handler when Astryx calls `onTypedDate` on commit. The test then still passes without it.

## Alternatives Considered

| Option                                    | Rejected because                                                       |
| ----------------------------------------- | ---------------------------------------------------------------------- |
| **Upgrade Astryx to 0.7.22**              | Same `commit()` code; does not fix it                                  |
| **Remount the field (`key`) on a change** | Loses focus and closes the calendar, so the user has to click again    |
| **Patch `node_modules`**                  | AGENTS.md section 13: fix our code, not dependencies                   |
| **Keep the `en` locale**                  | Reads typed text month first, which does not match the `DD/MM/YY` hint |
