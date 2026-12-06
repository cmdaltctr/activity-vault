// Hook for Settings > Offline maps and shared pack list query (tasks 6.1, 6.2, ADR-013).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { MapPack } from '../../../ipc/bindings/MapPack';
import type { PlaceResult } from '../../../ipc/bindings/PlaceResult';
import {
  deleteMapPack,
  type DownloadMapPackInput,
  listMapPacks,
  searchMapPlaces,
} from '../../../ipc/maps';
import {
  cancelSharedMapDownload,
  dismissMapDownloadError,
  dismissMapDownloadNotice,
  runSharedMapDownload,
  syncSharedMapDownload,
  useMapDownloadStore,
} from '../lib/map-download-store';

/** Shared TanStack Query key for downloaded offline map packs (shared across profiles). */
export const OFFLINE_MAPS_QUERY_KEY = ['offline-maps'] as const;

const SEARCH_DEBOUNCE_MS = 400;

/** Reads saved offline map packs from shared app storage. */
export function useMapPacks() {
  return useQuery<MapPack[]>({
    queryKey: OFFLINE_MAPS_QUERY_KEY,
    queryFn: listMapPacks,
  });
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function usePlaceSearch() {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [results, setResults] = useState<PlaceResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchSeq = useRef(0);

  const handleQueryChange = useCallback((next: string) => {
    setQuery(next);
    if (next.trim().length === 0) {
      searchSeq.current += 1;
      setSearching(false);
      setHasSearched(false);
      setResults([]);
      setSearchError(null);
      return;
    }
    setSearching(true);
    setSearchError(null);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length === 0) return;
    searchSeq.current += 1;
    const seq = searchSeq.current;
    const timer = setTimeout(() => {
      void searchMapPlaces(trimmed)
        .then((matches) => {
          if (searchSeq.current !== seq) return;
          setResults(matches);
          setHasSearched(true);
          setSearching(false);
        })
        .catch((err: unknown) => {
          if (searchSeq.current !== seq) return;
          setResults([]);
          setHasSearched(true);
          setSearchError(
            errorMessage(err, 'Place search failed. Check your connection and try again.'),
          );
          setSearching(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [query]);

  return { query, setQuery: handleQueryChange, searching, hasSearched, results, searchError };
}

/** State and actions for Settings > Offline maps. */
export function useOfflineMaps() {
  const queryClient = useQueryClient();
  const packs = useMapPacks();
  const search = usePlaceSearch();
  const download = useMapDownloadStore();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    void syncSharedMapDownload();
  }, []);

  const startDownload = useCallback(
    async (input: DownloadMapPackInput): Promise<MapPack | null> => {
      setDeleteError(null);
      return runSharedMapDownload(input, async (saved) => {
        queryClient.setQueryData<MapPack[]>(OFFLINE_MAPS_QUERY_KEY, (prev) => [
          saved,
          ...(prev ?? []).filter((p) => p.id !== saved.id),
        ]);
        await queryClient.invalidateQueries({ queryKey: OFFLINE_MAPS_QUERY_KEY });
      });
    },
    [queryClient],
  );

  const removePack = useCallback(
    async (id: string) => {
      setDeletingId(id);
      setDeleteError(null);
      try {
        const remaining = await deleteMapPack(id);
        queryClient.setQueryData(OFFLINE_MAPS_QUERY_KEY, remaining);
        await queryClient.invalidateQueries({ queryKey: OFFLINE_MAPS_QUERY_KEY });
      } catch (err: unknown) {
        setDeleteError(errorMessage(err, 'Could not delete that offline map.'));
      } finally {
        setDeletingId(null);
      }
    },
    [queryClient],
  );

  return {
    packs,
    ...search,
    downloadingName: download.downloadingName,
    progress: download.progress,
    downloadError: deleteError ?? download.error,
    downloadNotice: download.notice,
    deletingId,
    startDownload,
    cancelDownload: cancelSharedMapDownload,
    removePack,
    dismissNotice: dismissMapDownloadNotice,
    dismissError: () => {
      setDeleteError(null);
      dismissMapDownloadError();
    },
  };
}
