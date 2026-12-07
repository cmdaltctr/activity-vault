// The rebuild section of Settings (task 5.8, spec activity-import "Rebuild"): "Rebuild
// database", a confirmation, then progress and the result. The app holds the user on
// Settings while it runs; Cancel stops it, and the old database stays.
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import type { Profile } from '../../../ipc/bindings/Profile';
import { type Rebuild, useRebuild } from '../hooks/use-rebuild';
import { RebuildStatus } from './RebuildStatus';

interface RebuildSectionProps {
  profile: Profile;
  /** A failure left the profile closed in Rust; the app shows the picker with `message`. */
  onProfileClosed: (message: string) => void;
  /** The app holds the user on Settings while a rebuild runs. */
  onRunningChange: (isRunning: boolean) => void;
}

function ConfirmRebuild({ profile, rebuild }: { profile: Profile; rebuild: Rebuild }) {
  return (
    <Dialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) rebuild.dismiss();
      }}
      width={480}
    >
      <Layout
        header={
          <DialogHeader
            title={`Rebuild the database of ${profile.name}?`}
            onOpenChange={rebuild.dismiss}
          />
        }
        content={
          <LayoutContent>
            <Text>
              Activity Vault reads every original file again and builds a new database. The old
              database stays in use until the new one is ready. The original files do not change.
            </Text>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Cancel" onClick={rebuild.dismiss} />
              <Button label="Rebuild database" variant="primary" onClick={rebuild.start} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

export function RebuildSection({ profile, onProfileClosed, onRunningChange }: RebuildSectionProps) {
  const rebuild = useRebuild(profile, { onProfileClosed, onRunningChange });
  const { state } = rebuild;
  const isRunning = state.name === 'running';
  return (
    <VStack gap={3}>
      <HStack gap={2}>
        <Button label="Rebuild database" isDisabled={isRunning} onClick={rebuild.ask} />
        {isRunning && (
          <Button label="Cancel" isDisabled={state.isCancelling} onClick={rebuild.cancel} />
        )}
      </HStack>
      <RebuildStatus state={state} />
      {state.name === 'confirming' && <ConfirmRebuild profile={profile} rebuild={rebuild} />}
    </VStack>
  );
}
