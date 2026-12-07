// The totals page's selected view and period as React state. The rules live in lib/period.
import { useState } from 'react';

import { canStepNext, currentState, setView, step, type TotalsView } from '../lib/period';

export function usePeriod() {
  const [state, setState] = useState(currentState);
  return {
    state,
    /** False on the current month or year: the page does not move into the future. */
    canNext: canStepNext(state),
    previous: () => {
      setState((s) => step(s, -1));
    },
    next: () => {
      setState((s) => step(s, 1));
    },
    changeView: (view: TotalsView) => {
      setState((s) => setView(s, view));
    },
  };
}
