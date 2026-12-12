import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { beforeEach, expect, test, vi } from 'vitest';

import type { ImportedWorkoutRow } from '../../../ipc/bindings/ImportedWorkoutRow';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { ImportedWorkoutsSection } from './ImportedWorkoutsSection';

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
  };
});

const PROFILE_ID = '11111111-1111-4111-8111-111111111111';

function workout(n: number): ImportedWorkoutRow {
  return {
    workoutKey: `w-${String(n)}`,
    name: `Workout ${String(n)}`,
    sport: 'cycling',
    description: null,
    estimatedDurationS: 3480,
    estimatedDistanceM: null,
    updatedDate: null,
    steps: [],
  };
}

const SEVEN = [1, 2, 3, 4, 5, 6, 7].map(workout);

/** Serves the list, minus any keys the app deleted, and records each delete call. */
function serve(initial: ImportedWorkoutRow[]) {
  let rows = initial;
  const deletes: string[][] = [];
  mockIPC((cmd, args) => {
    if (cmd === 'list_imported_workouts') return rows;
    if (cmd === 'hide_imported_workouts') {
      const keys = (args as { workoutKeys: string[] }).workoutKeys;
      deletes.push(keys);
      rows = rows.filter((w) => !keys.includes(w.workoutKey));
      return null;
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });
  return deletes;
}

function buttons(root: ParentNode, label: string): HTMLButtonElement[] {
  return [...root.querySelectorAll<HTMLButtonElement>('button')].filter(
    (b) => b.textContent === label,
  );
}

function checkbox(root: ParentNode, label: string): HTMLInputElement {
  const tag = [...root.querySelectorAll('label')].find((l) => l.textContent === label);
  const input = tag === undefined ? null : document.getElementById(tag.htmlFor);
  if (!(input instanceof HTMLInputElement)) throw new Error(`No checkbox "${label}"`);
  return input;
}

async function click(element: HTMLElement | undefined): Promise<void> {
  if (element === undefined) throw new Error('Nothing to click');
  act(() => {
    element.click();
  });
  await settle();
}

function names(root: ParentNode): string[] {
  return SEVEN.map((w) => w.name).filter((name) => (root.textContent ?? '').includes(name));
}

test('shows five workouts, then all of them, then five again', async () => {
  serve(SEVEN);
  const { container } = await render(
    <ImportedWorkoutsSection profileId={PROFILE_ID} onLoad={vi.fn()} />,
  );
  await settle();
  expect(names(container)).toHaveLength(5);
  expect(container.textContent).toContain('5 rows');
  await click(buttons(container, 'Show all 7')[0]);
  expect(container.textContent).toContain('All');
  expect(names(container)).toHaveLength(7);
  await click(buttons(container, 'Show fewer')[0]);
  expect(names(container)).toHaveLength(5);
});

test('no show-all button when five or fewer workouts are imported', async () => {
  serve(SEVEN.slice(0, 5));
  const { container } = await render(
    <ImportedWorkoutsSection profileId={PROFILE_ID} onLoad={vi.fn()} />,
  );
  await settle();
  expect(names(container)).toHaveLength(5);
  expect(container.textContent).not.toContain('Show all');
  expect(container.textContent).not.toContain('5 rows');
});

test('deletes one workout after the confirmation', async () => {
  const deletes = serve(SEVEN);
  const { container } = await render(
    <ImportedWorkoutsSection profileId={PROFILE_ID} onLoad={vi.fn()} />,
  );
  await settle();
  await click(buttons(container, 'Delete')[1]);
  expect(document.body.textContent).toContain('Delete "Workout 2" from this list?');
  expect(deletes).toEqual([]);
  await click(buttons(document.body, 'Delete workout')[0]);
  expect(deletes).toEqual([['w-2']]);
  expect(container.textContent).not.toContain('Workout 2');
  expect(names(container)).toHaveLength(5);
});

test('cancel keeps the workout', async () => {
  const deletes = serve(SEVEN);
  const { container } = await render(
    <ImportedWorkoutsSection profileId={PROFILE_ID} onLoad={vi.fn()} />,
  );
  await settle();
  await click(buttons(container, 'Delete')[0]);
  await click(buttons(document.body, 'Cancel')[0]);
  expect(deletes).toEqual([]);
  expect(container.textContent).toContain('Workout 1');
});

test('select all chooses every workout, including the ones not shown, and deletes them', async () => {
  const deletes = serve(SEVEN);
  const { container } = await render(
    <ImportedWorkoutsSection profileId={PROFILE_ID} onLoad={vi.fn()} />,
  );
  await settle();
  expect(container.textContent).not.toContain('Delete selected');
  await click(checkbox(container, 'Select all (7)'));
  await click(buttons(container, 'Delete selected (7)')[0]);
  expect(document.body.textContent).toContain('Delete 7 imported workouts from this list?');
  await click(buttons(document.body, 'Delete 7 workouts')[0]);
  expect(deletes).toEqual([SEVEN.map((w) => w.workoutKey)]);
  expect(container.textContent).not.toContain('Imported from Garmin Connect');
});

test('ticked workouts are deleted together', async () => {
  const deletes = serve(SEVEN);
  const { container } = await render(
    <ImportedWorkoutsSection profileId={PROFILE_ID} onLoad={vi.fn()} />,
  );
  await settle();
  await click(checkbox(container, 'Select Workout 1'));
  await click(checkbox(container, 'Select Workout 3'));
  await click(buttons(container, 'Delete selected (2)')[0]);
  await click(buttons(document.body, 'Delete 2 workouts')[0]);
  expect(deletes).toEqual([['w-1', 'w-3']]);
  expect(container.textContent).not.toContain('Delete selected');
});

test('a failed delete keeps the workouts and says why', async () => {
  mockIPC((cmd) => {
    if (cmd === 'list_imported_workouts') return SEVEN;
    if (cmd === 'hide_imported_workouts') {
      return throwValue({ kind: 'io', message: 'The disk is full.' });
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });
  const { container } = await render(
    <ImportedWorkoutsSection profileId={PROFILE_ID} onLoad={vi.fn()} />,
  );
  await settle();
  await click(buttons(container, 'Delete')[0]);
  await click(buttons(document.body, 'Delete workout')[0]);
  expect(container.textContent).toContain('Could not delete the workouts');
  expect(container.textContent).toContain('The disk is full.');
  expect(container.textContent).toContain('Workout 1');
});
