// Save, import and delete flows of the Routes page, with the messages they raise.
import type { SavedRoute } from '../../../ipc/bindings/SavedRoute';
import type { RouteBuilder } from './use-route-builder';
import { routeErrorMessage, type useRouteActions } from './use-routes';

export type Dialog = 'metadata' | 'delete' | 'send' | null;

export interface PageMessage {
  status: 'error' | 'info';
  title: string;
  description?: string;
}

function unlinkedNote(count: number): string {
  return count === 1
    ? '1 calendar entry keeps its date but no longer links to it.'
    : `${String(count)} calendar entries keep their dates but no longer link to it.`;
}

interface FlowDeps {
  actions: ReturnType<typeof useRouteActions>;
  builder: RouteBuilder;
  route: SavedRoute | undefined;
  select: (routeId: string) => void;
  setMessage: (message: PageMessage | null) => void;
  setSaveError: (error: string | null) => void;
  setSelectedId: (id: string | null) => void;
  /** The route being deleted, so the page does not call it missing as the list refreshes. */
  setDeletingId: (id: string | null) => void;
  setDialog: (dialog: Dialog) => void;
  /** Called with a new route's ID once it is saved (the workout hand-off, ADR-025). */
  onSaved?: ((routeId: string) => void) | undefined;
}

export function useRouteFlows(deps: FlowDeps) {
  const { actions, builder, route, select, setMessage, setSaveError, setDialog } = deps;
  const { setSelectedId, setDeletingId } = deps;

  async function saveDraft(): Promise<void> {
    if (!builder.check.ok) return;
    setSaveError(null);
    try {
      const saved = await actions.save.mutateAsync(builder.check.input);
      select(saved.id);
      deps.onSaved?.(saved.id);
    } catch (error: unknown) {
      setSaveError(routeErrorMessage(error, 'Could not save the route.'));
    }
  }

  async function importGpx(): Promise<void> {
    setMessage(null);
    try {
      const imported = await actions.importGpx.mutateAsync();
      if (imported !== null) select(imported.id);
    } catch (error: unknown) {
      setMessage({
        status: 'error',
        title: 'Could not import the GPX file',
        description: routeErrorMessage(error, 'The file could not be read.'),
      });
    }
  }

  async function confirmDelete(): Promise<void> {
    setDialog(null);
    if (route === undefined) return;
    setDeletingId(route.id);
    try {
      const unlinked = await actions.remove.mutateAsync(route.id);
      setSelectedId(null);
      setMessage({
        status: 'info',
        title: `Deleted "${route.name}"`,
        ...(unlinked > 0 ? { description: unlinkedNote(unlinked) } : {}),
      });
    } catch (error: unknown) {
      setMessage({
        status: 'error',
        title: 'Could not delete the route',
        description: routeErrorMessage(error, 'The route was not deleted.'),
      });
    } finally {
      setDeletingId(null);
    }
  }

  return { saveDraft, importGpx, confirmDelete };
}
