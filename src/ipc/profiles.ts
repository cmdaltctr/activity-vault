/**
 * Typed wrappers for the profile commands (task 4.5). Rust: `src-tauri/src/commands/profiles.rs`.
 * Profile IDs cross the boundary as text. Every call rejects with an `IpcError`.
 */
import type { AgentAccess } from './bindings/AgentAccess';
import type { Profile } from './bindings/Profile';
import type { Sex } from './bindings/Sex';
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

/** Enables or disables AI workout and training-calendar writes for a profile. */
export function setAgentWriteWorkouts(id: string, enabled: boolean): Promise<Profile> {
  return invokeTyped('set_agent_write_workouts', { id, enabled });
}

/** Enables or disables AI route planning, place search and route writes for a profile. */
export function setAgentWriteRoutes(id: string, enabled: boolean): Promise<Profile> {
  return invokeTyped('set_agent_write_routes', { id, enabled });
}

/**
 * Sets or clears a profile's sex and birth year (`null` clears one). They only rate VO2 Max.
 * Rejects with `invalid_input` for a birth year outside 1900 to this year.
 */
export function setFitnessDetails(
  id: string,
  sex: Sex | null,
  birthYear: number | null,
): Promise<Profile> {
  return invokeTyped('set_fitness_details', { id, sex, birthYear });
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
