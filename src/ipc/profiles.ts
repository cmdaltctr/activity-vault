/**
 * Typed wrappers for the profile commands (task 4.5). Rust: `src-tauri/src/commands/profiles.rs`.
 * Profile IDs cross the boundary as text. Every call rejects with an `IpcError`.
 */
import type { AgentAccess } from './bindings/AgentAccess';
import type { Profile } from './bindings/Profile';
import { invokeTyped } from './invoke';

/** All profiles, in creation order. */
export function listProfiles(): Promise<Profile[]> {
  return invokeTyped('list_profiles');
}

/** Creates a profile. The name is trimmed; `colour` is a palette key. */
export function createProfile(name: string, colour: string): Promise<Profile> {
  return invokeTyped('create_profile', { name, colour });
}

/** Changes a profile's name and colour. */
export function renameProfile(id: string, name: string, colour: string): Promise<Profile> {
  return invokeTyped('rename_profile', { id, name, colour });
}

/** Sets what an AI agent may read from a profile. */
export function setAgentAccess(id: string, level: AgentAccess): Promise<Profile> {
  return invokeTyped('set_agent_access', { id, level });
}

/** Opens a profile. Rejects with kind `schema_mismatch` when its database needs a rebuild. */
export function openProfile(id: string): Promise<Profile> {
  return invokeTyped('open_profile', { id });
}

/** Closes the open profile, if any. */
export function closeProfile(): Promise<null> {
  return invokeTyped('close_profile');
}

/** Closes the profile if it is open, then moves its folder to the Bin. */
export function deleteProfile(id: string): Promise<null> {
  return invokeTyped('delete_profile', { id });
}

/** Links a watch to a profile. Rejects with kind `watch_owned` when another profile owns it. */
export function linkWatch(id: string, unitId: number, model: string): Promise<Profile> {
  return invokeTyped('link_watch', { id, unitId, model });
}

/** Moves a watch to profile `to`. Rejects with kind `watch_owned` unless `confirm` is true. */
export function moveWatch(unitId: number, to: string, confirm: boolean): Promise<Profile> {
  return invokeTyped('move_watch', { unitId, to, confirm });
}

/** The ID of the profile that owns a watch, or `null`. */
export function ownerOf(unitId: number): Promise<string | null> {
  return invokeTyped('owner_of', { unitId });
}
