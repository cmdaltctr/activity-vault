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
import type { ReactNode } from 'react';

import { ColourSwatch } from '../features/profiles/components/ColourSwatch';
import { ProfileMenu } from '../features/profiles/components/ProfileMenu';
import type { Profile } from '../ipc/bindings/Profile';
import {
  ActivitiesIcon,
  CalendarIcon,
  HeartRateIcon,
  RecordsIcon,
  StepsNavIcon,
  TotalsIcon,
  WorkoutsIcon,
} from '../shared/lib/icons';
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

// When viewing an activity, keep the originating destination selected in the sidebar.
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
    selectedFor: ['list'] as View['name'][],
    icon: ActivitiesIcon,
  },
  {
    label: 'Calendar',
    view: { name: 'calendar' } as View,
    selectedFor: ['calendar'] as View['name'][],
    icon: CalendarIcon,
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
    icon: StepsNavIcon,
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

function effectiveViewName(view: View): View['name'] {
  if (view.name === 'activity') return view.backTo ?? 'list';
  return view.name;
}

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
            isSelected={item.selectedFor.includes(effectiveViewName(view))}
            onClick={() => {
              props.onNavigate(item.view);
            }}
          />
        ))}
      </SideNavSection>
    </SideNav>
  );
}
