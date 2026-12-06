// Target-watch dropdown shown when the open profile owns more than one watch.
import { Selector } from '@astryxdesign/core/Selector';

import type { WatchTargetState } from '../hooks/use-watch-target';

export function WatchTargetSelect({ target }: { target: WatchTargetState }) {
  if (target.watches.length <= 1) return null;
  return (
    <Selector
      label="Target watch"
      value={String(target.unitId)}
      options={target.watches.map((w) => ({
        value: String(w.unitId),
        label: `${w.model} (#${String(w.unitId)})`,
      }))}
      onChange={target.setChoice}
    />
  );
}
