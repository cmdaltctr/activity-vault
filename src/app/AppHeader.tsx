// The app sidebar while a profile is open (task 7.3, design D7): the profile, navigation
// (List, Totals, Settings), the profile menu, "Import folder or zip" and "Switch profile".
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { HStack } from '@astryxdesign/core/Layout';
import {
  SideNav,
  SideNavCollapseButton,
  SideNavHeading,
  SideNavItem,
  SideNavSection,
} from '@astryxdesign/core/SideNav';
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

function RecordsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" {...props}>
      <path
        d="M6 4h8v4a4 4 0 0 1-8 0V4ZM6 6H4a1.5 1.5 0 0 0 0 3h2M14 6h2a1.5 1.5 0 0 1 0 3h-2M10 12v4M7 16h6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function HeartRateIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" {...props}>
      <path
        d="M10 16.5s-6-3.7-6-8.3A3.5 3.5 0 0 1 10 5.6a3.5 3.5 0 0 1 6 2.6c0 4.6-6 8.3-6 8.3Z"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function StepsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" {...props}>
      <path
        d="M7.5 3.5c1.2 0 2 1.2 2 2.8S8.7 9 7.5 9s-2-1-2-2.7 0.8-2.8 2-2.8ZM7 11.2h1.2M12.5 8.5c1.2 0 2 1.2 2 2.8s-.8 2.7-2 2.7-2-1-2-2.7.8-2.8 2-2.8ZM12 16.2h1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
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
    label: 'Personal Records',
    view: { name: 'records' } as View,
    selectedFor: ['records'] as View['name'][],
    icon: RecordsIcon,
  },
  {
    label: 'Activities',
    view: { name: 'list' } as View,
    selectedFor: ['list', 'activity'] as View['name'][],
    icon: ActivitiesIcon,
  },
  {
    label: 'Heart Rate',
    view: { name: 'heart-rate' } as View,
    selectedFor: ['heart-rate'] as View['name'][],
    icon: HeartRateIcon,
  },
  {
    label: 'Steps',
    view: { name: 'steps' } as View,
    selectedFor: ['steps'] as View['name'][],
    icon: StepsIcon,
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
        hasButton: false,
      }}
      header={
        <SideNavHeading
          icon={<ColourSwatch colour={profile.colour} size="md" />}
          heading={profile.name}
          subheading="Activity Vault"
          headerEndContent={
            <HStack gap={1} vAlign="center">
              <ProfileMenu
                profile={profile}
                onRenamed={props.onRenamed}
                onDeleted={props.onDeleted}
              />
              <SideNavCollapseButton label="Collapse sidebar" size="sm" />
            </HStack>
          }
        />
      }
      topContent={
        isCollapsed ? (
          <SideNavCollapseButton label="Expand sidebar" size="sm" />
        ) : (
          props.importAction
        )
      }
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
