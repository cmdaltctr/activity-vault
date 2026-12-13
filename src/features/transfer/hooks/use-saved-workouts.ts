// Saved workout templates for the open profile (`training-calendar.json`): loads templates
// newest first, counts scheduled dates per template, and handles confirmed deletion.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import { deleteWorkoutTemplate, getTrainingCalendar } from '../../../ipc/calendar';
import { IpcError } from '../../../ipc/invoke';

interface SavedWorkoutsList {
  templates: SavedWorkoutTemplate[];
  scheduledCounts: ReadonlyMap<string, number>;
  confirming: SavedWorkoutTemplate | null;
  deleteError: string | null;
  askDelete: (template: SavedWorkoutTemplate) => void;
  cancelDelete: () => void;
  confirmDelete: () => Promise<void>;
}

function errorMessage(err: unknown): string {
  if (err instanceof IpcError) return err.message;
  if (err instanceof Error && err.message.length > 0) return err.message;
  return 'Could not delete the saved workout.';
}

/** True when the profile has at least one saved workout (shares the list's cached query). */
export function useHasSavedWorkouts(profileId: string): boolean {
  const query = useQuery({
    queryKey: ['profile', profileId, 'calendar', 'store'],
    queryFn: getTrainingCalendar,
  });
  return (query.data?.templates.length ?? 0) > 0;
}

export function useSavedWorkouts(
  profileId: string,
  onDeleted?: (templateId: string) => void,
): SavedWorkoutsList {
  const client = useQueryClient();
  const [confirming, setConfirming] = useState<SavedWorkoutTemplate | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['profile', profileId, 'calendar', 'store'],
    queryFn: getTrainingCalendar,
  });

  const templates = useMemo(() => {
    const raw = query.data?.templates ?? [];
    return [...raw].sort((a, b) => b.updatedAt - a.updatedAt);
  }, [query.data?.templates]);

  const scheduledCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of query.data?.entries ?? []) {
      counts.set(entry.templateId, (counts.get(entry.templateId) ?? 0) + 1);
    }
    return counts;
  }, [query.data?.entries]);

  const deleting = useMutation({
    mutationFn: (templateId: string) => deleteWorkoutTemplate(templateId),
    onSuccess: async (_data, templateId) => {
      onDeleted?.(templateId);
      await client.invalidateQueries({ queryKey: ['profile', profileId, 'calendar'] });
    },
  });

  async function confirmDelete(): Promise<void> {
    if (confirming === null) return;
    const target = confirming;
    setConfirming(null);
    setDeleteError(null);
    try {
      await deleting.mutateAsync(target.id);
    } catch (err: unknown) {
      setDeleteError(errorMessage(err));
    }
  }

  return {
    templates,
    scheduledCounts,
    confirming,
    deleteError,
    askDelete: (template) => {
      setDeleteError(null);
      setConfirming(template);
    },
    cancelDelete: () => {
      setConfirming(null);
    },
    confirmDelete,
  };
}
