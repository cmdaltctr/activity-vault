// Carries the chart cursor's sample index to the map marker without React state, so a
// hover never re-renders the page (task 8.6).

export interface CursorChannel {
  /** Every synced chart publishes the same index; a repeat is dropped. */
  publish: (index: number | null) => void;
  /** Returns a function that removes the listener. */
  subscribe: (listener: (index: number | null) => void) => () => void;
}

/** A channel from the charts (publishers) to the map marker (listener). */
export function createCursorChannel(): CursorChannel {
  const listeners = new Set<(index: number | null) => void>();
  let last: number | null = null;
  return {
    publish(index) {
      if (index === last) return;
      last = index;
      for (const listener of listeners) listener(index);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
