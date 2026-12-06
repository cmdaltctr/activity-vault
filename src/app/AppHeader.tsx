// The app header while a profile is open (task 7.3, design D7): the profile, navigation
// (List, Totals, Settings), the profile menu and "Switch profile". The import button and
// the watch banner are slots that later tasks fill; an empty slot renders nothing.
import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/Layout';
import { TopNav, TopNavHeading, TopNavItem } from '@astryxdesign/core/TopNav';
import type { ReactNode } from 'react';

import { ColourSwatch } from '../features/profiles/components/ColourSwatch';
import { ProfileMenu } from '../features/profiles/components/ProfileMenu';
import type { Profile } from '../ipc/bindings/Profile';
import type { View } from './views';

export interface AppHeaderSlots {
  /** Slot (task 5.5): the "Import folder or zip" button. */
  importAction?: ReactNode;
  /** Slot (task 5.6): the watch banner: new count, "Up to date", progress, summary. */
  watchStatus?: ReactNode;
}

interface AppHeaderProps extends AppHeaderSlots {
  profile: Profile;
  view: View;
  onNavigate: (view: View) => void;
  onSwitchProfile: () => void;
  onRenamed: (profile: Profile) => void;
  onDeleted: (problem: string | null) => void;
}

// The activity page sits under the list, so List stays selected there.
const NAV: { label: string; view: View; selectedFor: View['name'][] }[] = [
  { label: 'List', view: { name: 'list' }, selectedFor: ['list', 'activity'] },
  { label: 'Totals', view: { name: 'totals' }, selectedFor: ['totals'] },
  { label: 'Settings', view: { name: 'settings' }, selectedFor: ['settings'] },
];

export function AppHeader(props: AppHeaderProps) {
  const { profile, view } = props;
  return (
    <TopNav
      label="Main"
      heading={
        <TopNavHeading
          logo={<ColourSwatch colour={profile.colour} />}
          heading={profile.name}
          superheading="Activity Vault"
        />
      }
      startContent={NAV.map((item) => (
        <TopNavItem
          key={item.label}
          label={item.label}
          isSelected={item.selectedFor.includes(view.name)}
          onClick={() => {
            props.onNavigate(item.view);
          }}
        />
      ))}
      {...(props.watchStatus === undefined ? {} : { centerContent: props.watchStatus })}
      endContent={
        <HStack gap={2} vAlign="center">
          {props.importAction}
          <ProfileMenu profile={profile} onRenamed={props.onRenamed} onDeleted={props.onDeleted} />
          <Button label="Switch profile" onClick={props.onSwitchProfile} />
        </HStack>
      }
    />
  );
}
