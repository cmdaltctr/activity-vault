// Confirmation popup before moving a saved watch backup snapshot to the Bin.
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import type { SnapshotSummary } from '../../../ipc/bindings/SnapshotSummary';
import { formatBytes, formatSnapshotDate } from '../lib/snapshot-format';

interface DeleteSnapshotDialogProps {
  watchModel: string;
  snapshot: SnapshotSummary;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}

export function DeleteSnapshotDialog({
  watchModel,
  snapshot,
  onCancel,
  onConfirm,
}: DeleteSnapshotDialogProps) {
  const stamp = formatSnapshotDate(snapshot.createdAt);
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      purpose="required"
      width={460}
    >
      <Layout
        header={<DialogHeader title="Delete watch backup?" onOpenChange={onCancel} />}
        content={
          <LayoutContent>
            <VStack gap={3}>
              <Text>
                Move the backup for {watchModel} from {stamp} ({String(snapshot.fileCount)} files ·{' '}
                {formatBytes(snapshot.totalBytes)}) to the Bin?
              </Text>
              <Text type="supporting" color="secondary">
                You can recover it from the Bin later. Your watch and imported activities are not
                changed.
              </Text>
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Cancel" onClick={onCancel} />
              <Button label="Delete backup" variant="destructive" clickAction={onConfirm} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
