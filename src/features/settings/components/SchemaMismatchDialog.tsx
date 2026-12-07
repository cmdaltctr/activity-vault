// Shown when `open_profile` fails with kind `schema_mismatch`: the profile's database is
// from another app version (`user_version` differs), so it must be rebuilt from the
// original files before the profile can open (tasks 7.4 and 5.8, design D13). The rebuild
// runs in this dialog, which cannot be closed mid-run (Cancel stops it and keeps the old one).
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import type { Profile } from '../../../ipc/bindings/Profile';
import { type Rebuild, useRebuild } from '../hooks/use-rebuild';
import { RebuildStatus } from './RebuildStatus';

interface SchemaMismatchDialogProps {
  profile: Profile;
  onClose: () => void;
  /**
   * Called from "Open profile" after a good rebuild. Rust already has the rebuilt profile
   * open (docs/api/ipc.md, "Rebuild"), so the app only has to show it. Without it, "Open
   * profile" just closes the dialog.
   */
  onRebuilt?: (profile: Profile) => void;
}

function Actions({
  rebuild,
  onClose,
  onOpen,
}: {
  rebuild: Rebuild;
  onClose: () => void;
  onOpen: () => void;
}) {
  switch (rebuild.state.name) {
    case 'running':
      return (
        <Button label="Cancel" isDisabled={rebuild.state.isCancelling} onClick={rebuild.cancel} />
      );
    case 'done':
      return <Button label="Open profile" variant="primary" onClick={onOpen} />;
    case 'failed':
      return (
        <>
          <Button label="Close" onClick={onClose} />
          <Button label="Try again" variant="primary" onClick={rebuild.start} />
        </>
      );
    default:
      return (
        <>
          <Button label="Not now" onClick={onClose} />
          <Button label="Rebuild database" variant="primary" onClick={rebuild.start} />
        </>
      );
  }
}

/** Mount it only while it shows: closing it mid-run then cancels the rebuild. */
export function SchemaMismatchDialog({ profile, onClose, onRebuilt }: SchemaMismatchDialogProps) {
  const rebuild = useRebuild(profile);
  // A late commit would open this profile over one opened meanwhile, so the dialog stays.
  const close = () => {
    if (rebuild.state.name !== 'running') onClose();
  };
  return (
    <Dialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) close();
      }}
      width={480}
    >
      <Layout
        header={<DialogHeader title="This database needs a rebuild" onOpenChange={close} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              <Text>
                {`The database of ${profile.name} was made by another version of Activity Vault. Rebuild it from the original files to open the profile. The original files do not change.`}
              </Text>
              <RebuildStatus state={rebuild.state} />
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Actions
                rebuild={rebuild}
                onClose={onClose}
                onOpen={() => {
                  if (onRebuilt) onRebuilt(profile);
                  else onClose();
                }}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
