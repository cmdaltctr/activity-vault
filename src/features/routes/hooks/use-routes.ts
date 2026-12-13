// Saved routes of the open profile (`routes.json`, spec saved-routes): the list, one route
// with its points, and the save, rename, delete and GPX import actions. Every change
// refreshes the profile's route queries.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { SavedRoute } from '../../../ipc/bindings/SavedRoute';
import type { SaveRouteInput } from '../../../ipc/bindings/SaveRouteInput';
import type { UpdateRouteMetadataInput } from '../../../ipc/bindings/UpdateRouteMetadataInput';
import { IpcError } from '../../../ipc/invoke';
import {
  deleteSavedRoute,
  getSavedRoute,
  importGpxRoute,
  listSavedRoutes,
  saveSavedRoute,
  updateSavedRouteMetadata,
} from '../../../ipc/routes';

const routesKey = (profileId: string) => ['profile', profileId, 'routes'] as const;

/** The plain message of a failed route command. */
export function routeErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof IpcError) return error.message;
  if (error instanceof Error && error.message.length > 0) return error.message;
  return fallback;
}

/** Saved routes without geometry, most recently changed first. */
export function useRouteList(profileId: string) {
  return useQuery({
    queryKey: [...routesKey(profileId), 'list'],
    queryFn: async () => {
      const routes = await listSavedRoutes();
      return routes.slice().sort((a, b) => b.updatedAt - a.updatedAt);
    },
  });
}

/** One saved route with its points; idle while `routeId` is `null`. */
export function useSavedRoute(profileId: string, routeId: string | null) {
  return useQuery({
    queryKey: [...routesKey(profileId), 'route', routeId],
    queryFn: () => getSavedRoute(routeId ?? ''),
    enabled: routeId !== null,
  });
}

/**
 * Save, rename, delete and import actions; each refreshes the route queries on success,
 * and delete also when it fails.
 */
export function useRouteActions(profileId: string) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: routesKey(profileId) });

  const save = useMutation({
    mutationFn: (input: SaveRouteInput) => saveSavedRoute(input),
    onSuccess: refresh,
  });
  const updateMetadata = useMutation({
    mutationFn: (input: UpdateRouteMetadataInput) => updateSavedRouteMetadata(input),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (routeId: string) => deleteSavedRoute(routeId),
    // Also after a failure, so the page never shows a route list that is out of date.
    onSettled: async () => {
      await refresh();
      // A deleted route also unlinks calendar entries.
      await client.invalidateQueries({ queryKey: ['profile', profileId, 'calendar'] });
    },
  });
  const importGpx = useMutation({
    mutationFn: (): Promise<SavedRoute | null> => importGpxRoute(),
    onSuccess: refresh,
  });

  return { save, updateMetadata, remove, importGpx };
}
