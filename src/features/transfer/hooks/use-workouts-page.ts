// Workouts page state: the step editor, its optional default route (ADR-025), the send action and
// the saved template being edited, with the handlers that keep them in step.
import { useState } from 'react';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import type { WorkoutHandoff, WorkoutResume } from '../lib/handoff';
import { templateToInput, type WorkoutInput } from '../lib/workout';
import { useWorkoutEditor } from './use-workout-editor';
import { useWorkoutRoute } from './use-workout-route';
import { useWorkoutSend } from './use-workout-send';

interface WorkoutsPageInit {
  profile: Profile;
  mountedWatches: WatchStatus[];
  initialTemplate?: SavedWorkoutTemplate | undefined;
  resume?: WorkoutResume | undefined;
  onNewRoute?: ((handoff: WorkoutHandoff) => void) | undefined;
}

interface EditingTemplate {
  id: string;
  name: string;
}

function initialInput(
  resume: WorkoutResume | undefined,
  template: SavedWorkoutTemplate | undefined,
): WorkoutInput | undefined {
  if (resume !== undefined) return resume.draft;
  return template === undefined ? undefined : templateToInput(template);
}

function editingOf(template: SavedWorkoutTemplate | undefined): EditingTemplate | null {
  return template === undefined ? null : { id: template.id, name: template.name };
}

export function useWorkoutsPage(init: WorkoutsPageInit) {
  const { profile, initialTemplate, resume, onNewRoute } = init;
  const state = useWorkoutEditor(initialInput(resume, initialTemplate));
  const route = useWorkoutRoute(profile.id, initialTemplate?.routeId ?? null, resume?.routeId);
  const send = useWorkoutSend(profile, init.mountedWatches);
  const [editingTemplate, setEditingTemplate] = useState(() => editingOf(initialTemplate));

  /** Loads a workout into the builder, with its default route, as a new or edited template. */
  function load(
    input: WorkoutInput | null,
    routeId: string | null,
    editing: EditingTemplate | null,
  ) {
    setEditingTemplate(editing);
    if (input === null) state.actions.reset();
    else state.actions.load(input);
    route.load(routeId);
  }

  return {
    state,
    route,
    send,
    editingTemplate,
    loadSaved: (template: SavedWorkoutTemplate) => {
      load(templateToInput(template), template.routeId ?? null, editingOf(template));
    },
    loadImported: (input: WorkoutInput) => {
      load(input, null, null);
    },
    newWorkout: () => {
      load(null, null, null);
    },
    deletedSaved: (templateId: string) => {
      if (editingTemplate?.id !== templateId) return;
      // The builder keeps the workout as an unsaved draft. The route the picker shows becomes
      // the draft's choice, so the next save stores what the picker shows (ADR-025).
      setEditingTemplate(null);
      route.load(null, route.value ?? undefined);
    },
    /** The builder's workout was saved: an update of the edited template or a new template,
     * which becomes the edited one so the next save updates it instead of making a copy. */
    savedTemplate: (saved: SavedWorkoutTemplate) => {
      route.load(saved.routeId ?? null);
      setEditingTemplate(editingOf(saved));
    },
    newRoute:
      onNewRoute === undefined
        ? undefined
        : () => {
            const templateId = editingTemplate?.id;
            onNewRoute({ ...(templateId === undefined ? {} : { templateId }), draft: state.draft });
          },
  };
}
