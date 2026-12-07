// Printable ASCII watch name rules (design D3, spec "Name not allowed").

export const MAX_WATCH_NAME_CHARS = 15;

type NameCheck = { ok: true; value: string } | { ok: false; reason: string };

const PRINTABLE_ASCII = /^[\x20-\x7E]+$/;

/** Validates trimmed 1 to 15 printable ASCII characters for courses and workouts. */
export function validateWatchName(raw: string): NameCheck {
  const value = raw.trim();
  if (value.length === 0) {
    return { ok: false, reason: 'Enter a name of at least 1 character.' };
  }
  if (value.length > MAX_WATCH_NAME_CHARS) {
    return {
      ok: false,
      reason: `Name must be at most ${String(MAX_WATCH_NAME_CHARS)} characters.`,
    };
  }
  if (!PRINTABLE_ASCII.test(value)) {
    return {
      ok: false,
      reason:
        'Name must use printable ASCII characters only (A-Z, a-z, 0-9, spaces, standard symbols).',
    };
  }
  return { ok: true, value };
}
