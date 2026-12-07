// The watch banner's state and its Import action (task 5.6). A watch this profile owns
// imports at once. Any other watch is linked first through `link` from `useWatchMove`
// (spec profiles: "First import from a watch" and "Watch already owned by another
// profile"). `link` calls `onLinked` at once for a free watch, or after the user confirms
// the move; `onLinked` then starts the import of the watch that is waiting. A failed link
// shows beside the watch it belongs to and goes when that watch is removed.
import { useRef, useState } from 'react';

import type { ImportSource } from '../../../ipc/bindings/ImportSource';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { IpcError } from '../../../ipc/invoke';
import { type BannerItem, bannerItems } from '../lib/watch-banner';
import { useWatchPoll } from './use-watch-poll';

/** The part of `ImportRunner` this hook needs. */
export interface WatchImportRunner {
  isBusy: boolean;
  start: (source: ImportSource) => Promise<void>;
}

/** `WatchMove['link']` from `useWatchMove`. */
export type LinkWatch = (unitId: number, model: string) => Promise<void>;

export interface WatchImport {
  watches: WatchStatus[];
  items: BannerItem[];
  /** The "Removable Volumes" message. It replaces the watch items. */
  problem: string | null;
  /** Why linking a watch failed, shown beside the watch items while that watch is mounted. */
  linkProblem: string | null;
  /** True while the initial watch poll has not settled yet. */
  isChecking: boolean;
  importWatch: (watch: WatchStatus, link: LinkWatch) => Promise<void>;
  /** Pass to `useWatchMove` as part of its `onLinked`. */
  onLinked: () => void;
}

const LINK_FAILED = 'The watch could not be linked to this profile. Try again.';

/** A failed link and the watch it belongs to. */
interface LinkProblem {
  unitId: number;
  message: string;
}

export function useWatchImport(profileId: string, runner: WatchImportRunner): WatchImport {
  // Paused while an import runs; it resumes, and so refreshes the counts, when the run ends.
  const poll = useWatchPoll(runner.isBusy);
  const [linkProblem, setLinkProblem] = useState<LinkProblem | null>(null);
  const waiting = useRef<number | null>(null);
  // Removing the watch drops its link error, so plugging it in again starts clean. Setting
  // state while rendering is React's pattern for state that follows a changed input.
  if (linkProblem !== null && !poll.watches.some((w) => w.unitId === linkProblem.unitId)) {
    setLinkProblem(null);
  }

  async function importWatch(watch: WatchStatus, link: LinkWatch) {
    setLinkProblem(null);
    if (watch.ownerId === profileId) {
      waiting.current = null;
      await runner.start({ kind: 'watch', unitId: watch.unitId });
      return;
    }
    waiting.current = watch.unitId;
    try {
      await link(watch.unitId, watch.model);
    } catch (error: unknown) {
      waiting.current = null;
      const message = error instanceof IpcError ? error.message : LINK_FAILED;
      setLinkProblem({ unitId: watch.unitId, message });
    }
  }

  function onLinked() {
    const unitId = waiting.current;
    waiting.current = null;
    if (unitId !== null) void runner.start({ kind: 'watch', unitId });
  }

  return {
    watches: poll.watches,
    items: bannerItems(poll.watches, profileId),
    problem: poll.problem,
    linkProblem: linkProblem?.message ?? null,
    isChecking: poll.isChecking,
    importWatch,
    onLinked,
  };
}
