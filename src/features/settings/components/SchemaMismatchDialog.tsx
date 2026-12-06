// Shown when `open_profile` fails with kind `schema_mismatch`: the profile's database is
// from another app version (`user_version` differs), so it must be rebuilt from the
// original files before the profile can open (task 7.4, design D13).
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import type { Profile } from '../../../ipc/bindings/Profile';

interface SchemaMismatchDialogProps {
  profile: Profile;
  onClose: () => void;
  /**
   * Slot (task 5.8, rebuild runner): starts the database rebuild. The "Rebuild database"
   * button shows only when this is given.
   */
  onRebuild?: (profile: Profile) => void;
}

export function SchemaMismatchDialog({ profile, onClose, onRebuild }: SchemaMismatchDialogProps) {
  return (
    <Dialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      width={480}
    >
      <Layout
        header={<DialogHeader title="This database needs a rebuild" onOpenChange={onClose} />}
        content={
          <LayoutContent>
            <Text>
              {`The database of ${profile.name} was made by another version of Activity Vault. Rebuild it from the original files to open the profile. The original files do not change.`}
            </Text>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Not now" onClick={onClose} />
              {onRebuild && (
                <Button
                  label="Rebuild database"
                  variant="primary"
                  onClick={() => {
                    onRebuild(profile);
                  }}
                />
              )}
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
