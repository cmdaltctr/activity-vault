// The menu on a step or repeat card: Edit, Duplicate, Move up, Move down and Delete.
import type { DropdownMenuOption } from '@astryxdesign/core/DropdownMenu';

import type { WorkoutEditorActions } from '../hooks/use-workout-editor';

export interface ItemPlace {
  /** Position shown to the reader, e.g. "2" or "3.1" for the first step of repeat 3. */
  position: string;
  isFirst: boolean;
  isLast: boolean;
  canDuplicate: boolean;
}

/** Edit, Duplicate, Move up, Move down and Delete for a step or a repeat. */
export function itemMenu(
  id: number,
  place: ItemPlace,
  actions: WorkoutEditorActions,
  canEdit: boolean,
): DropdownMenuOption[] {
  return [
    ...(canEdit
      ? [
          {
            label: 'Edit',
            onClick: () => {
              actions.edit(id);
            },
          },
        ]
      : []),
    {
      label: 'Duplicate',
      isDisabled: !place.canDuplicate,
      onClick: () => {
        actions.duplicate(id);
      },
    },
    {
      label: 'Move up',
      isDisabled: place.isFirst,
      onClick: () => {
        actions.move(id, -1);
      },
    },
    {
      label: 'Move down',
      isDisabled: place.isLast,
      onClick: () => {
        actions.move(id, 1);
      },
    },
    { type: 'divider' as const },
    {
      label: 'Delete',
      variant: 'destructive' as const,
      onClick: () => {
        actions.remove(id);
      },
    },
  ];
}
