import { describe, it } from 'vitest';

import {
  closeProfile,
  createProfile,
  deleteProfile,
  linkWatch,
  listProfiles,
  moveWatch,
  openProfile,
  ownerOf,
  renameProfile,
  setAgentAccess,
  setAgentWriteRoutes,
  setAgentWriteWorkouts,
  setFitnessDetails,
} from './profiles';
import { expectIpcError, expectSends, type WrapperCase } from './test-helpers';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

// Tauri reads camelCase keys into snake_case Rust arguments, so `unitId` reaches `unit_id`.
const cases: WrapperCase[] = [
  ['listProfiles', () => listProfiles(), 'list_profiles', {}],
  [
    'createProfile',
    () => createProfile('Alex', 'blue'),
    'create_profile',
    { name: 'Alex', colour: 'blue' },
  ],
  [
    'renameProfile',
    () => renameProfile(ID, 'Me', 'green'),
    'rename_profile',
    { id: ID, name: 'Me', colour: 'green' },
  ],
  [
    'setAgentAccess',
    () => setAgentAccess(ID, 'stats'),
    'set_agent_access',
    { id: ID, level: 'stats' },
  ],
  [
    'setAgentWriteWorkouts (on)',
    () => setAgentWriteWorkouts(ID, true),
    'set_agent_write_workouts',
    { id: ID, enabled: true },
  ],
  [
    'setAgentWriteWorkouts (off)',
    () => setAgentWriteWorkouts(ID, false),
    'set_agent_write_workouts',
    { id: ID, enabled: false },
  ],
  [
    'setAgentWriteRoutes (on)',
    () => setAgentWriteRoutes(ID, true),
    'set_agent_write_routes',
    { id: ID, enabled: true },
  ],
  [
    'setAgentWriteRoutes (off)',
    () => setAgentWriteRoutes(ID, false),
    'set_agent_write_routes',
    { id: ID, enabled: false },
  ],
  [
    'setFitnessDetails',
    () => setFitnessDetails(ID, 'female', 1990),
    'set_fitness_details',
    { id: ID, sex: 'female', birthYear: 1990 },
  ],
  [
    'setFitnessDetails (clearing)',
    () => setFitnessDetails(ID, null, null),
    'set_fitness_details',
    { id: ID, sex: null, birthYear: null },
  ],
  ['openProfile', () => openProfile(ID), 'open_profile', { id: ID }],
  ['closeProfile', () => closeProfile(), 'close_profile', {}],
  ['deleteProfile', () => deleteProfile(ID), 'delete_profile', { id: ID }],
  [
    'linkWatch',
    () => linkWatch(ID, 3000000001, 'fenix 3 HR'),
    'link_watch',
    { id: ID, unitId: 3000000001, model: 'fenix 3 HR' },
  ],
  [
    'moveWatch',
    () => moveWatch(3000000001, ID, true),
    'move_watch',
    { unitId: 3000000001, to: ID, confirm: true },
  ],
  ['ownerOf', () => ownerOf(3000000001), 'owner_of', { unitId: 3000000001 }],
];

describe('profile wrappers', () => {
  it.each(cases)('%s sends the right command and arguments', async (_name, call, command, args) => {
    await expectSends(call, command, args);
  });

  it('passes a schema mismatch on as an IpcError the UI can offer a rebuild for', async () => {
    await expectIpcError(() => openProfile(ID), {
      kind: 'schema_mismatch',
      message: 'Open Activity Vault and rebuild this profile database.',
    });
  });
});
