import { mockIPC } from '@tauri-apps/api/mocks';
import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { TrainingCalendar } from '../../../ipc/bindings/TrainingCalendar';
import { throwValue } from '../../../ipc/test-helpers';
import { render, settle } from '../../../test/render';
import { SavedWorkoutsSection } from './SavedWorkoutsSection';

const PROFILE_ID = '11111111-1111-4111-8111-111111111111';

const WALK_TEMPLATE: SavedWorkoutTemplate = {
  id: 'tpl-walk',
  name: 'Z2 Chill Walk',
  sport: 'walking',
  notes: 'Keep a conversational pace.',
  blocks: [
    {
      kind: 'step',
      stepType: 'warmup',
      notes: '',
      duration: { kind: 'time', seconds: 300 },
      target: { kind: 'open' },
    },
    {
      kind: 'step',
      stepType: 'active',
      notes: '',
      duration: { kind: 'time', seconds: 1800 },
      target: { kind: 'heart_rate_zone', zone: 2 },
    },
    {
      kind: 'step',
      stepType: 'cooldown',
      notes: '',
      duration: { kind: 'time', seconds: 300 },
      target: { kind: 'open' },
    },
  ],
  serialNumber: 101,
  timeCreated: 1_100_000_000,
  updatedAt: 1_765_000_200,
};

const JOG_TEMPLATE: SavedWorkoutTemplate = {
  id: 'tpl-jog',
  name: 'Wk4 Soft Jog',
  sport: 'running',
  notes: '',
  blocks: [
    {
      kind: 'repeat',
      repeatCount: 4,
      steps: [
        {
          stepType: 'active',
          notes: '',
          duration: { kind: 'distance', metres: 400 },
          target: { kind: 'open' },
        },
        {
          stepType: 'recovery',
          notes: '',
          duration: { kind: 'time', seconds: 120 },
          target: { kind: 'open' },
        },
      ],
    },
  ],
  serialNumber: 102,
  timeCreated: 1_100_000_001,
  updatedAt: 1_765_000_100,
};

const CALENDAR: TrainingCalendar = {
  version: 2,
  templates: [JOG_TEMPLATE, WALK_TEMPLATE],
  entries: [
    { id: 'ent-1', templateId: 'tpl-walk', date: '2026-12-15' },
    { id: 'ent-2', templateId: 'tpl-walk', date: '2026-12-22' },
  ],
};

function findButtons(root: ParentNode, label: string): HTMLButtonElement[] {
  return [...root.querySelectorAll('button')].filter((b) => b.textContent.trim() === label);
}

async function click(button: HTMLElement | undefined): Promise<void> {
  if (button === undefined) throw new Error('Button not found');
  act(() => {
    button.click();
  });
  await settle();
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
  };
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('hides when the profile has no saved workouts', async () => {
  mockIPC((cmd) => {
    if (cmd === 'get_training_calendar') return { version: 2, templates: [], entries: [] };
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const { container } = await render(
    <SavedWorkoutsSection
      profileId={PROFILE_ID}
      activeId={null}
      onLoad={vi.fn()}
      onDeleted={vi.fn()}
    />,
  );
  await settle();

  expect(container.textContent).toBe('');
});

test('lists saved workouts newest first with estimates, scheduled counts and loads into builder', async () => {
  mockIPC((cmd) => {
    if (cmd === 'get_training_calendar') return CALENDAR;
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const onLoad = vi.fn();
  const { container } = await render(
    <SavedWorkoutsSection
      profileId={PROFILE_ID}
      activeId={null}
      onLoad={onLoad}
      onDeleted={vi.fn()}
    />,
  );
  await settle();

  const text = container.textContent;
  expect(text).toContain('Saved workouts');
  expect(text.indexOf('Z2 Chill Walk')).toBeLessThan(text.indexOf('Wk4 Soft Jog'));
  expect(text).toContain('Walking · 40:00 · 3 steps · 2 scheduled');
  expect(text).toContain('Keep a conversational pace.');
  expect(text).toContain('Running · 8:00 · 1.60 km · 3 steps');

  const loadButtons = findButtons(container, 'Load into builder');
  expect(loadButtons).toHaveLength(2);
  await click(loadButtons[0]);
  expect(onLoad).toHaveBeenCalledWith(WALK_TEMPLATE);
});

test('asks for confirmation before deleting a saved workout and warns about scheduled entries', async () => {
  const deleted: string[] = [];
  let remaining = CALENDAR;
  mockIPC((cmd, args) => {
    if (cmd === 'get_training_calendar') return remaining;
    if (cmd === 'delete_workout_template') {
      const { templateId } = args as { templateId: string };
      deleted.push(templateId);
      remaining = {
        ...remaining,
        templates: remaining.templates.filter((t) => t.id !== templateId),
        entries: remaining.entries.filter((e) => e.templateId !== templateId),
      };
      return null;
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const onDeleted = vi.fn();
  const { container, client } = await render(
    <SavedWorkoutsSection
      profileId={PROFILE_ID}
      activeId="tpl-walk"
      onLoad={vi.fn()}
      onDeleted={onDeleted}
    />,
  );
  await settle();
  const invalidateSpy = vi.spyOn(client, 'invalidateQueries');

  await click(findButtons(container, 'Delete')[0]);
  expect(document.body.textContent).toContain('Delete "Z2 Chill Walk"?');
  expect(document.body.textContent).toContain('2 scheduled calendar entries');

  await click(findButtons(document, 'Delete workout')[0]);
  expect(deleted).toEqual(['tpl-walk']);
  expect(onDeleted).toHaveBeenCalledWith('tpl-walk');
  expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['profile', PROFILE_ID, 'calendar'] });
  expect(container.textContent).not.toContain('Z2 Chill Walk');
  expect(container.textContent).toContain('Wk4 Soft Jog');
});

test('shows an error banner when deleting fails', async () => {
  mockIPC((cmd) => {
    if (cmd === 'get_training_calendar') return CALENDAR;
    if (cmd === 'delete_workout_template') {
      return throwValue({ kind: 'io', message: 'Calendar file is locked.' });
    }
    return throwValue({ kind: 'internal', message: `unexpected ${cmd}` });
  });

  const { container } = await render(
    <SavedWorkoutsSection
      profileId={PROFILE_ID}
      activeId={null}
      onLoad={vi.fn()}
      onDeleted={vi.fn()}
    />,
  );
  await settle();

  await click(findButtons(container, 'Delete')[0]);
  await click(findButtons(document, 'Delete workout')[0]);
  expect(container.textContent).toContain('Could not delete the workout');
  expect(container.textContent).toContain('Calendar file is locked.');
});
