// State for the "Imported from Garmin Connect" list: how many rows show, selection and delete
// (ADR-021). Deleting hides the workouts; the archived export is never changed.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import type { ImportedWorkoutRow } from '../../../ipc/bindings/ImportedWorkoutRow';
import { hideImportedWorkouts, listImportedWorkouts } from '../../../ipc/fitness-library';
import {
  IMPORTED_PREVIEW_COUNT,
  selectAllState,
  selectedKeys,
  visibleWorkouts,
} from '../lib/imported-list';

export interface ImportedWorkouts {
  workouts: readonly ImportedWorkoutRow[];
  visible: readonly ImportedWorkoutRow[];
  /** The "Show" choice: a row count as text, or `all`. */
  show: string;
  setShow: (show: string) => void;
  isSelected: (key: string) => boolean;
  toggle: (key: string, checked: boolean) => void;
  chosen: string[];
  allState: boolean | 'indeterminate';
  selectAll: (checked: boolean) => void;
  /** Keys waiting for the delete confirmation, or `null` when it is closed. */
  confirming: string[] | null;
  askDelete: (keys: string[]) => void;
  cancelDelete: () => void;
  confirmDelete: () => Promise<void>;
  deleteError: string | null;
}

export function useImportedWorkouts(profileId: string): ImportedWorkouts {
  const client = useQueryClient();
  const queryKey = ['profile', profileId, 'imported-workouts'];
  const query = useQuery({ queryKey, queryFn: listImportedWorkouts });
  const workouts = query.data ?? [];
  const keys = workouts.map((w) => w.workoutKey);

  const [show, setShow] = useState(String(IMPORTED_PREVIEW_COUNT));
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState<string[] | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const chosen = selectedKeys(selected, keys);

  function toggle(key: string, checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  async function confirmDelete() {
    if (confirming === null) return;
    try {
      await hideImportedWorkouts(confirming);
      setDeleteError(null);
      setSelected((prev) => new Set([...prev].filter((key) => !confirming.includes(key))));
    } catch (error: unknown) {
      setDeleteError(error instanceof Error ? error.message : String(error));
    }
    setConfirming(null);
    await client.invalidateQueries({ queryKey });
  }

  return {
    workouts,
    visible: visibleWorkouts(workouts, show),
    show,
    setShow,
    isSelected: (key) => selected.has(key),
    toggle,
    chosen,
    allState: selectAllState(chosen.length, keys.length),
    selectAll: (checked) => {
      setSelected(checked ? new Set(keys) : new Set());
    },
    confirming,
    askDelete: setConfirming,
    cancelDelete: () => {
      setConfirming(null);
    },
    confirmDelete,
    deleteError,
  };
}
