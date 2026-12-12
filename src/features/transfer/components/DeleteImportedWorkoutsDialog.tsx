// Confirmation before deleting imported Garmin Connect workouts from the list (ADR-021).
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

interface DeleteImportedWorkoutsDialogProps {
  /** The workout name when one is deleted; `null` for several. */
  name: string | null;
  count: number;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}

export function DeleteImportedWorkoutsDialog({
  name,
  count,
  onCancel,
  onConfirm,
}: DeleteImportedWorkoutsDialogProps) {
  const what = name === null ? `${String(count)} imported workouts` : `"${name}"`;
  const label = count === 1 ? 'Delete workout' : `Delete ${String(count)} workouts`;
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
        header={
          <DialogHeader
            title={count === 1 ? 'Delete workout?' : 'Delete workouts?'}
            onOpenChange={onCancel}
          />
        }
        content={
          <LayoutContent>
            <VStack gap={3}>
              <Text>{`Delete ${what} from this list?`}</Text>
              <Text type="supporting" color="secondary">
                Your Garmin Connect export stays in the archive, so a rebuild keeps them deleted.
                Workouts you saved in the builder and your watch are not changed.
              </Text>
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Cancel" onClick={onCancel} />
              <Button label={label} variant="destructive" clickAction={onConfirm} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
