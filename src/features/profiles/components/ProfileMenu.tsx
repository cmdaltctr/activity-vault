// The open profile's menu in the app header: rename and delete (spec profiles). Delete
// closes the profile in Rust, so the app then returns to the picker.
import { MoreMenu } from '@astryxdesign/core/MoreMenu';
import { useState } from 'react';

import type { Profile } from '../../../ipc/bindings/Profile';
import { renameProfile } from '../../../ipc/profiles';
import { DeleteProfileDialog } from './DeleteProfileDialog';
import { ProfileFormDialog } from './ProfileFormDialog';

interface ProfileMenuProps {
  profile: Profile;
  onRenamed: (profile: Profile) => void;
  /** The profile is closed; `problem` says why the delete failed, or is `null`. */
  onDeleted: (problem: string | null) => void;
}

export function ProfileMenu({ profile, onRenamed, onDeleted }: ProfileMenuProps) {
  const [dialog, setDialog] = useState<'rename' | 'delete' | null>(null);
  const close = (isOpen: boolean) => {
    if (!isOpen) setDialog(null);
  };

  return (
    <>
      <MoreMenu
        label="Profile options"
        alignment="end"
        items={[
          {
            label: 'Rename profile',
            onClick: () => {
              setDialog('rename');
            },
          },
          {
            label: 'Delete profile',
            variant: 'destructive',
            onClick: () => {
              setDialog('delete');
            },
          },
        ]}
      />
      {dialog === 'rename' && (
        <ProfileFormDialog
          title="Rename profile"
          submitLabel="Save"
          initialName={profile.name}
          initialColour={profile.colour}
          onOpenChange={close}
          onSubmit={(name, colour) => renameProfile(profile.id, name, colour)}
          onSaved={(renamed) => {
            setDialog(null);
            onRenamed(renamed);
          }}
        />
      )}
      {dialog === 'delete' && (
        <DeleteProfileDialog profile={profile} onOpenChange={close} onDeleted={onDeleted} />
      )}
    </>
  );
}
