// Holds the workout editor state (design D4) for the Workouts page and the Calendar's quick
// workout dialog. Every change goes through a pure function in `lib/workout-form.ts`.
import { useMemo, useState } from 'react';

import { validateWatchName } from '../lib/name';
import {
  addRepeat,
  addStep,
  addStepToRepeat,
  deleteItem,
  duplicateItem,
  editorProblem,
  fromInput,
  moveItem,
  newWorkoutEditor,
  setEditing,
  setRepeatCount,
  toBlocks,
  updateStep,
  type WorkoutEditor,
} from '../lib/workout-form';
import {
  countWorkoutSteps,
  type WorkoutBlock,
  type WorkoutInput,
  type WorkoutSport,
  type WorkoutStep,
} from '../lib/workout';

export interface WorkoutEditorActions {
  setName: (name: string) => void;
  setSport: (sport: WorkoutSport) => void;
  setNotes: (notes: string) => void;
  addStep: () => void;
  addRepeat: () => void;
  addStepToRepeat: (repeatId: number) => void;
  updateStep: (id: number, step: WorkoutStep) => void;
  setRepeatCount: (id: number, count: number) => void;
  duplicate: (id: number) => void;
  move: (id: number, delta: -1 | 1) => void;
  remove: (id: number) => void;
  edit: (id: number | null) => void;
  load: (input: WorkoutInput) => void;
  reset: () => void;
}

export interface WorkoutEditorState {
  editor: WorkoutEditor;
  blocks: WorkoutBlock[];
  stepCount: number;
  /** Why the name is not watch-safe, or `null`. */
  nameError: string | null;
  /** Why the steps or notes cannot be saved or sent, or `null`. */
  problem: string | null;
  /** The workout ready for Save or Send, or `null` while anything is invalid. */
  validInput: WorkoutInput | null;
  /** The fields as they are, valid or not (carried to the Routes builder and back). */
  draft: WorkoutInput;
  actions: WorkoutEditorActions;
}

export function useWorkoutEditor(initialInput?: WorkoutInput): WorkoutEditorState {
  const [editor, setEditor] = useState<WorkoutEditor>(() =>
    initialInput === undefined ? newWorkoutEditor() : fromInput(initialInput),
  );
  const blocks = useMemo(() => toBlocks(editor), [editor]);
  const nameCheck = validateWatchName(editor.name);
  const problem = editorProblem(editor);
  const validInput =
    nameCheck.ok && problem === null
      ? { name: nameCheck.value, sport: editor.sport, notes: editor.notes, blocks }
      : null;

  const actions = useMemo<WorkoutEditorActions>(
    () => ({
      setName: (name) => {
        setEditor((curr) => ({ ...curr, name }));
      },
      setSport: (sport) => {
        setEditor((curr) => ({ ...curr, sport }));
      },
      setNotes: (notes) => {
        setEditor((curr) => ({ ...curr, notes }));
      },
      addStep: () => {
        setEditor(addStep);
      },
      addRepeat: () => {
        setEditor(addRepeat);
      },
      addStepToRepeat: (repeatId) => {
        setEditor((curr) => addStepToRepeat(curr, repeatId));
      },
      updateStep: (id, step) => {
        setEditor((curr) => updateStep(curr, id, step));
      },
      setRepeatCount: (id, count) => {
        setEditor((curr) => setRepeatCount(curr, id, count));
      },
      duplicate: (id) => {
        setEditor((curr) => duplicateItem(curr, id));
      },
      move: (id, delta) => {
        setEditor((curr) => moveItem(curr, id, delta));
      },
      remove: (id) => {
        setEditor((curr) => deleteItem(curr, id));
      },
      edit: (id) => {
        setEditor((curr) => setEditing(curr, id));
      },
      load: (input) => {
        setEditor(fromInput(input));
      },
      reset: () => {
        setEditor(newWorkoutEditor());
      },
    }),
    [],
  );

  return {
    editor,
    blocks,
    stepCount: countWorkoutSteps(blocks),
    nameError: nameCheck.ok ? null : nameCheck.reason,
    problem,
    validInput,
    draft: { name: editor.name, sport: editor.sport, notes: editor.notes, blocks },
    actions,
  };
}
