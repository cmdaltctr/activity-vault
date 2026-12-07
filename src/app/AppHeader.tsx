// The app sidebar while a profile is open (task 7.3, design D7): the profile, navigation
// (List, Totals, Settings), the profile menu, "Import folder or zip" and "Switch profile".
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav';
import type { ReactNode, SVGProps } from 'react';

import { ColourSwatch } from '../features/profiles/components/ColourSwatch';
import { ProfileMenu } from '../features/profiles/components/ProfileMenu';
import type { Profile } from '../ipc/bindings/Profile';
import { useSidebarCollapsed } from '../shared/lib/use-layout-prefs';
import type { View } from './views';

interface AppHeaderSlots {
  /** Slot (task 5.5): the "Import folder or zip" button. */
  importAction?: ReactNode;
}

interface AppHeaderProps extends AppHeaderSlots {
  profile: Profile;
  view: View;
  onNavigate: (view: View) => void;
  onSwitchProfile: () => void;
  onRenamed: (profile: Profile) => void;
  onDeleted: (problem: string | null) => void;
}

function ActivitiesIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" {...props}>
      <path d="M3 10h3l2.2-5 3.6 10 2.2-5H17" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function TotalsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" {...props}>
      <path d="M4 16V10M10 16V4M16 16V7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function WorkoutsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" {...props}>
      <path d="M4 7v6M16 7v6M7 5v10M13 5v10M7 10h6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// The activity page sits under Activities, so Activities stays selected there.
const NAV = [
  {
    label: 'Overview',
    view: { name: 'totals' } as View,
    selectedFor: ['totals'] as View['name'][],
    icon: TotalsIcon,
  },
  {
    label: 'Activities',
    view: { name: 'list' } as View,
    selectedFor: ['list', 'activity'] as View['name'][],
    icon: ActivitiesIcon,
  },
  {
    label: 'Workouts',
    view: { name: 'workouts' } as View,
    selectedFor: ['workouts'] as View['name'][],
    icon: WorkoutsIcon,
  },
  {
    label: 'Settings',
    view: { name: 'settings' } as View,
    selectedFor: ['settings'] as View['name'][],
    icon: 'wrench' as const,
  },
];

export function AppHeader(props: AppHeaderProps) {
  const { profile, view } = props;
  const [isCollapsed, setCollapsed] = useSidebarCollapsed();
  return (
    <SideNav
      aria-label="Main"
      collapsible={{
        isCollapsed,
        onCollapsedChange: setCollapsed,
        hasButton: true,
        buttonLabel: 'Toggle sidebar',
      }}
      header={
        <SideNavHeading
          icon={<ColourSwatch colour={profile.colour} size="md" />}
          heading={profile.name}
          subheading="Activity Vault"
          headerEndContent={
            <ProfileMenu
              profile={profile}
              onRenamed={props.onRenamed}
              onDeleted={props.onDeleted}
            />
          }
        />
      }
      {...(isCollapsed || props.importAction === undefined
        ? {}
        : { topContent: props.importAction })}
      {...(isCollapsed
        ? {
            footerIcons: (
              <IconButton
                label="Switch profile"
                icon={<Icon icon="arrowsUpDown" />}
                variant="ghost"
                tooltip="Switch profile"
                onClick={props.onSwitchProfile}
              />
            ),
          }
        : {
            footer: (
              <Button
                label="Switch profile"
                variant="ghost"
                width="100%"
                onClick={props.onSwitchProfile}
              />
            ),
          })}
    >
      <SideNavSection title="Vault" isHeaderHidden>
        {NAV.map((item) => (
          <SideNavItem
            key={item.label}
            label={item.label}
            icon={item.icon}
            isSelected={item.selectedFor.includes(view.name)}
            onClick={() => {
              props.onNavigate(item.view);
            }}
          />
        ))}
      </SideNavSection>
    </SideNav>
  );
}
