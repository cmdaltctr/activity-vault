// Profile name, colour and delete rules on the UI side (spec profiles, design D6). Rust
// checks names again (`clean_name` in vault-core profiles/model.rs); these checks only let
// the dialogs explain a problem before the user presses Save.
import type { Profile } from '../../../ipc/bindings/Profile';

/** The colour keys, in the same order as `PALETTE` in vault-core profiles/model.rs. */
export const PALETTE = [
  'blue',
  'green',
  'orange',
  'purple',
  'red',
  'teal',
  'pink',
  'indigo',
  'cyan',
  'brown',
] as const;

/** Same limit as `MAX_NAME_CHARS` in Rust. */
const MAX_NAME_CHARS = 40;

/**
 * What is wrong with a profile name, in the words Rust uses, or `null` when it is fine.
 * Spaces at the ends do not count. Length counts characters (code points), as Rust does.
 */
export function nameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === '') return 'Enter a name for the profile.';
  if (Array.from(trimmed).length > MAX_NAME_CHARS) {
    return `A profile name can have at most ${String(MAX_NAME_CHARS)} characters.`;
  }
  return null;
}

/** True when the typed text is the profile name exactly (spaces at the ends are ignored). */
export function canConfirmDelete(typed: string, name: string): boolean {
  return typed.trim() === name;
}

/** The first palette colour no profile uses yet, so a new tile stands out from the others. */
export function nextColour(profiles: readonly Profile[]): string {
  const used = new Set(profiles.map((profile) => profile.colour));
  return PALETTE.find((key) => !used.has(key)) ?? PALETTE[0];
}
