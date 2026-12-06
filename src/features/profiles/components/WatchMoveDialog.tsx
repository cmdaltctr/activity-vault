// The warning shown when a watch that another profile owns is about to be imported (spec
// profiles, "Watch already owned by another profile"). `useWatchMove` drives it.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import type { WatchMove } from '../hooks/use-watch-move';

interface WatchMoveDialogProps {
  move: WatchMove;
  /** The open profile's name, which the watch would move to. */
  profileName: string;
}

export function WatchMoveDialog({ move, profileName }: WatchMoveDialogProps) {
  const { pending } = move;
  if (!pending) return null;

  return (
    <Dialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) move.cancel();
      }}
      purpose="form"
      width={480}
    >
      <Layout
        header={
          <DialogHeader
            title={`This watch belongs to ${pending.ownerName}`}
            onOpenChange={move.cancel}
          />
        }
        content={
          <LayoutContent>
            <VStack gap={4}>
              {move.problem !== null && <Banner status="error" title={move.problem} />}
              <Text>
                {`The ${pending.model} is linked to ${pending.ownerName}. Move it to ${profileName} before importing? Activities already in ${pending.ownerName} stay there.`}
              </Text>
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Cancel" onClick={move.cancel} />
              <Button
                label={`Move to ${profileName}`}
                variant="primary"
                clickAction={move.confirm}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
