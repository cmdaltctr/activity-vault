import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import { render, settle } from '../../../test/render';
import type { ScheduledCalendarItem } from '../lib/grid';
import { ScheduledWorkoutDrawer } from './ScheduledWorkoutDrawer';

const PROFILE: Profile = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Me',
  colour: 'blue',
  timeZone: 'Europe/London',
  agentAccess: 'off',
  agentWriteWorkouts: false,
  agentWriteRoutes: false,
  sex: null,
  birthYear: null,
  watches: [],
};

const WALK_TEMPLATE: SavedWorkoutTemplate = {
  id: 'tpl-walk',
  name: 'Z2 Chill Walk',
  sport: 'walking',
  notes: 'Keep a conversational pace.',
  blocks: [
    {
      kind: 'step',
      stepType: 'warmup',
      notes: 'Easy pace',
      duration: { kind: 'time', seconds: 300 },
      target: { kind: 'open' },
    },
    {
      kind: 'step',
      stepType: 'active',
      notes: 'Stay in Zone 2',
      duration: { kind: 'time', seconds: 1800 },
      target: { kind: 'heart_rate_zone', zone: 2 },
    },
  ],
  serialNumber: 101,
  timeCreated: 1_100_000_000,
  updatedAt: 1_797_102_499,
};

const JOG_TEMPLATE: SavedWorkoutTemplate = {
  id: 'tpl-jog',
  name: 'Wk4 Soft Jog',
  sport: 'running',
  notes: 'Quiet quick steps.',
  blocks: [
    {
      kind: 'repeat',
      repeatCount: 6,
      steps: [
        {
          stepType: 'active',
          notes: 'Soft jog',
          duration: { kind: 'time', seconds: 45 },
          target: { kind: 'heart_rate', lowBpm: 125, highBpm: 150 },
        },
        {
          stepType: 'recovery',
          notes: 'Easy walk',
          duration: { kind: 'time', seconds: 120 },
          target: { kind: 'heart_rate_zone', zone: 2 },
        },
      ],
    },
  ],
  serialNumber: 102,
  timeCreated: 1_100_000_001,
  updatedAt: 1_797_102_500,
};

const ITEM: ScheduledCalendarItem = {
  entry: { id: 'ent-1', templateId: 'tpl-walk', date: '2026-12-15' },
  template: WALK_TEMPLATE,
};

function findButton(root: ParentNode, label: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === label || b.getAttribute('aria-label') === label,
  );
}

function isDisabled(button: HTMLElement | undefined): boolean {
  return (
    button?.getAttribute('aria-disabled') === 'true' || button?.hasAttribute('disabled') === true
  );
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const proto = Object.getPrototypeOf(input) as object;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  act(() => {
    descriptor?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
}

async function click(element: HTMLElement | undefined): Promise<void> {
  if (element === undefined) throw new Error('Element not found');
  act(() => {
    element.click();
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

test('shows workout details, notes, overview bars and repeat steps inside the drawer', async () => {
  const jogItem: ScheduledCalendarItem = {
    entry: { id: 'ent-2', templateId: 'tpl-jog', date: '2027-01-05' },
    template: JOG_TEMPLATE,
  };
  await render(
    <ScheduledWorkoutDrawer
      profile={PROFILE}
      mountedWatches={[]}
      item={jogItem}
      templates={[WALK_TEMPLATE, JOG_TEMPLATE]}
      isSaving={false}
      error={null}
      onSaveSchedule={vi.fn()}
      onRemove={vi.fn()}
      onEditWorkout={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  await settle();

  const text = document.body.textContent;
  expect(text).toContain('Wk4 Soft Jog');
  expect(text).toContain('Running · Tue, 5 Jan 2027');
  expect(text).toContain('Quiet quick steps.');
  expect(text).toContain('Repeat 6 times');
  expect(text).toContain('125-150 bpm');
  expect(text).toContain('Zone 2 (Easy)');
  expect(text).toContain('Soft jog');
  expect(text).toContain('Easy walk');
  expect(document.body.querySelector('[data-workout-overview]')).not.toBeNull();
});

test('edits scheduled date, removes entry, and jumps to Edit workout', async () => {
  const onSaveSchedule = vi.fn().mockResolvedValue(undefined);
  const onRemove = vi.fn().mockResolvedValue(undefined);
  const onEditWorkout = vi.fn();

  await render(
    <ScheduledWorkoutDrawer
      profile={PROFILE}
      mountedWatches={[]}
      item={ITEM}
      templates={[WALK_TEMPLATE, JOG_TEMPLATE]}
      isSaving={false}
      error={null}
      onSaveSchedule={onSaveSchedule}
      onRemove={onRemove}
      onEditWorkout={onEditWorkout}
      onClose={vi.fn()}
    />,
  );
  await settle();

  expect(isDisabled(findButton(document, 'Save schedule'))).toBe(true);

  const dateLabel = [...document.querySelectorAll('label')].find(
    (el) => el.textContent.trim() === 'Scheduled date',
  );
  const dateInput = document.getElementById(dateLabel?.getAttribute('for') ?? '');
  expect(dateInput).toBeInstanceOf(HTMLInputElement);
  setInputValue(dateInput as HTMLInputElement, '2026-12-16');
  await settle();

  expect(isDisabled(findButton(document, 'Save schedule'))).toBe(false);
  await click(findButton(document, 'Save schedule'));
  expect(onSaveSchedule).toHaveBeenCalledWith({
    id: 'ent-1',
    templateId: 'tpl-walk',
    date: '2026-12-16',
    routeId: null,
    clearRoute: false,
  });

  await click(findButton(document, 'Edit workout'));
  expect(onEditWorkout).toHaveBeenCalledWith('tpl-walk');

  await click(findButton(document, 'Remove from calendar'));
  expect(onRemove).toHaveBeenCalledWith('ent-1');
});

test('displays an error banner when schedule mutation fails', async () => {
  await render(
    <ScheduledWorkoutDrawer
      profile={PROFILE}
      mountedWatches={[]}
      item={ITEM}
      templates={[WALK_TEMPLATE]}
      isSaving={false}
      error="Could not save scheduled workout."
      onSaveSchedule={vi.fn()}
      onRemove={vi.fn()}
      onEditWorkout={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  await settle();

  expect(document.body.textContent).toContain('Could not save scheduled workout.');
});
