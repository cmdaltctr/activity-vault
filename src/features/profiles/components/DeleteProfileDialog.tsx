// Delete a profile after the user types its name (spec profiles, "Delete a profile").
// Rust closes the profile first and moves its folder to the Bin (design D6).
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import type { Profile } from '../../../ipc/bindings/Profile';
import { IpcError } from '../../../ipc/invoke';
import { deleteProfile } from '../../../ipc/profiles';
import { PROFILES_KEY } from '../hooks/use-profiles';
import { canConfirmDelete } from '../lib/profile-rules';

interface DeleteProfileDialogProps {
  profile: Profile;
  onOpenChange: (isOpen: boolean) => void;
  /**
   * Called when the delete ends. `problem` is `null` on success, else the reason. The
   * profile is closed either way (docs/api/ipc.md, "Delete"), so the app returns to the
   * picker in both cases.
   */
  onDeleted: (problem: string | null) => void;
}

/** Mount it only while it is open, so the typed name starts empty each time. */
export function DeleteProfileDialog({
  profile,
  onOpenChange,
  onDeleted,
}: DeleteProfileDialogProps) {
  const queryClient = useQueryClient();
  const [typed, setTyped] = useState('');
  const isConfirmed = canConfirmDelete(typed, profile.name);
  const close = () => {
    onOpenChange(false);
  };

  async function remove() {
    let problem: string | null = null;
    try {
      await deleteProfile(profile.id);
    } catch (error: unknown) {
      if (!(error instanceof IpcError)) throw error;
      problem = error.message;
    }
    await queryClient.invalidateQueries({ queryKey: PROFILES_KEY });
    onDeleted(problem);
  }

  return (
    <Dialog isOpen onOpenChange={onOpenChange} purpose="form" width={480}>
      <Layout
        header={<DialogHeader title={`Delete “${profile.name}”?`} onOpenChange={close} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              <Text>
                The profile folder, with its database and original files, moves to the Bin. You can
                put it back from the Bin.
              </Text>
              <TextInput
                label={`Type “${profile.name}” to confirm`}
                value={typed}
                onChange={setTyped}
                hasAutoFocus
              />
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Cancel" onClick={close} />
              <Button
                label="Delete profile"
                variant="destructive"
                isDisabled={!isConfirmed}
                clickAction={remove}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
