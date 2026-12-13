// Reset in the step editor puts the typed time and pace text back to the restored step.
import { act, useState } from 'react';
import { expect, test, vi } from 'vitest';

import { render, settle } from '../../../test/render';
import type { WorkoutStep } from '../lib/workout';
import { WorkoutStepEditor } from './WorkoutStepEditor';

const STEP: WorkoutStep = {
  stepType: 'active',
  notes: '',
  duration: { kind: 'time', seconds: 300 },
  target: { kind: 'pace', fastSecondsPerKm: 330, slowSecondsPerKm: 360 },
};

function Editor({ onStep }: { onStep: (step: WorkoutStep) => void }) {
  const [step, setStep] = useState(STEP);
  return (
    <WorkoutStepEditor
      step={step}
      sport="running"
      onChange={(next) => {
        onStep(next);
        setStep(next);
      }}
      onDone={vi.fn()}
    />
  );
}

function input(labelText: string): HTMLInputElement {
  const label = [...document.querySelectorAll('label')].find(
    (el) => el.textContent.trim() === labelText,
  );
  const found = document.getElementById(label?.htmlFor ?? '');
  if (!(found instanceof HTMLInputElement)) throw new Error(`No input "${labelText}"`);
  return found;
}

function type(labelText: string, value: string): void {
  const field = input(labelText);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function resetButton(): HTMLButtonElement {
  const found = [...document.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === 'Reset',
  );
  if (found === undefined) throw new Error('No Reset button');
  return found;
}

test('Reset shows the restored time and pace, and partial values can still be typed', async () => {
  const onStep = vi.fn<(step: WorkoutStep) => void>();
  const latest = () => onStep.mock.lastCall?.[0];
  await render(<Editor onStep={onStep} />);
  await settle();

  type('Time', '12:34');
  type('Pace from', '4:1');
  type('Pace to', '7:00');
  expect([input('Time').value, input('Pace from').value, input('Pace to').value]).toEqual([
    '12:34',
    '4:1',
    '7:00',
  ]);
  expect(latest()?.duration).toEqual({ kind: 'time', seconds: 754 });

  act(() => {
    resetButton().click();
  });
  await settle();

  expect(latest()).toEqual(STEP);
  expect([input('Time').value, input('Pace from').value, input('Pace to').value]).toEqual([
    '5:00',
    '5:30',
    '6:00',
  ]);

  type('Time', '4:');
  expect(input('Time').value).toBe('4:');
  type('Time', '4:05');
  expect(input('Time').value).toBe('4:05');
  expect(latest()?.duration).toEqual({ kind: 'time', seconds: 245 });
});
