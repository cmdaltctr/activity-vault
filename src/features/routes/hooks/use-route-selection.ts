// Which route is selected, whether the builder is open, and where the map should fit.
import { useState } from 'react';

import type { Bbox } from '../../../ipc/bindings/Bbox';
import type { SavedRoute } from '../../../ipc/bindings/SavedRoute';
import { draftFromRoute, emptyDraft } from '../lib/draft';
import type { LngLat } from '../lib/geo';
import type { PageMessage } from './use-route-flows';
import type { RouteBuilder } from './use-route-builder';

function bboxCorners(bbox: Bbox): [LngLat, LngLat] {
  return [
    [bbox.minLon, bbox.minLat],
    [bbox.maxLon, bbox.maxLat],
  ];
}

export function useRouteSelection(
  builder: RouteBuilder,
  initialRouteId: string | undefined,
  startsBuilding = false,
) {
  const [selectedId, setSelectedId] = useState<string | null>(initialRouteId ?? null);
  const [isBuilding, setBuilding] = useState(startsBuilding);
  const [placeFit, setPlaceFit] = useState<[LngLat, LngLat] | null>(null);
  const [message, setMessage] = useState<PageMessage | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  function select(routeId: string) {
    setMessage(null);
    setBuilding(false);
    setPlaceFit(null);
    setSelectedId(routeId);
  }

  function startBuilding(from: SavedRoute | null) {
    setMessage(null);
    setSaveError(null);
    setPlaceFit(null);
    builder.actions.load(from === null ? emptyDraft() : draftFromRoute(from));
    setSelectedId(from?.id ?? null);
    setBuilding(true);
  }

  return {
    selectedId,
    isBuilding,
    placeFit,
    message,
    saveError,
    setSelectedId,
    setMessage,
    setSaveError,
    select,
    startBuilding,
    cancelBuilding: () => {
      setBuilding(false);
      setPlaceFit(null);
    },
    findPlace: (bbox: Bbox) => {
      setPlaceFit(bboxCorners(bbox));
    },
  };
}
