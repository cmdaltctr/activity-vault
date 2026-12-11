// The app sidebar while a profile is open (task 7.3, design D7): the profile, navigation,
// the profile menu, "Import folder or zip" and the quick-action footer bar.
import { ButtonGroup } from '@astryxdesign/core/ButtonGroup';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import {
  SideNav,
  SideNavCollapseButton,
  SideNavHeading,
  SideNavItem,
  SideNavSection,
} from '@astryxdesign/core/SideNav';
import { Text } from '@astryxdesign/core/Text';
import { type ReactNode, useState } from 'react';

import { ColourSwatch } from '../features/profiles/components/ColourSwatch';
import { ProfileMenu } from '../features/profiles/components/ProfileMenu';
import type { Profile } from '../ipc/bindings/Profile';
import type { WatchStatus } from '../ipc/bindings/WatchStatus';
import { IpcError } from '../ipc/invoke';
import { ejectWatch, openRepositoryUrl } from '../ipc/watch';
import {
  ActivitiesIcon,
  CalendarIcon,
  EjectIcon,
  GitHubIcon,
  HeartRateIcon,
  MoonIcon,
  RecordsIcon,
  SleepNavIcon,
  StepsNavIcon,
  SunIcon,
  TotalsIcon,
  TrainingFitnessIcon,
  WorkoutsIcon,
} from '../shared/lib/icons';
import { setThemeMode, useAppearance } from '../shared/lib/use-appearance';
import { useSidebarCollapsed } from '../shared/lib/use-layout-prefs';
import type { View } from './views';

interface AppHeaderSlots {
  /** Slot (task 5.5): the "Import folder or zip" button. */
  importAction?: ReactNode;
}

interface AppHeaderProps extends AppHeaderSlots {
  profile: Profile;
  view: View;
  mountedWatches: WatchStatus[];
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
    label: 'Sleep',
    view: { name: 'sleep' } as View,
    selectedFor: ['sleep'] as View['name'][],
    icon: SleepNavIcon,
  },
  {
    label: 'Training & Fitness',
    view: { name: 'training-fitness' } as View,
    selectedFor: ['training-fitness'] as View['name'][],
    icon: TrainingFitnessIcon,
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

function useWatchEject(watch: WatchStatus | null) {
  const [isEjecting, setEjecting] = useState(false);
  const [ejectError, setEjectError] = useState<string | null>(null);

  const label =
    watch === null
      ? 'No watch connected'
      : isEjecting
        ? `Ejecting ${watch.model}...`
        : `${watch.model} connected. Click to eject.`;

  async function eject() {
    if (watch === null || isEjecting) return;
    setEjectError(null);
    setEjecting(true);
    try {
      await ejectWatch(watch.unitId);
    } catch (error: unknown) {
      setEjectError(error instanceof IpcError ? error.message : 'Could not eject the watch.');
    } finally {
      setEjecting(false);
    }
  }

  return { isEjecting, ejectError, label, eject };
}

function SidebarFooterActions({
  mountedWatches,
  orientation,
  onSwitchProfile,
}: {
  mountedWatches: WatchStatus[];
  orientation: 'horizontal' | 'vertical';
  onSwitchProfile: () => void;
}) {
  const appearance = useAppearance();
  const watch = mountedWatches[0] ?? null;
  const watchEject = useWatchEject(watch);
  const isDark = appearance === 'dark';
  const themeLabel = isDark ? 'Switch to light mode' : 'Switch to dark mode';
  const isHorizontal = orientation === 'horizontal';
  const widthProp = isHorizontal ? { width: '25%' as const } : {};
  const iconSize = isHorizontal ? 'md' : 'sm';

  return (
    <VStack gap={1.5} width="100%" hAlign={isHorizontal ? 'stretch' : 'center'}>
      <ButtonGroup
        label="Quick actions"
        orientation={orientation}
        size={isHorizontal ? 'md' : 'sm'}
      >
        <IconButton
          label="Switch profile"
          tooltip="Switch profile"
          icon={<Icon icon="arrowsUpDown" size={iconSize} />}
          {...widthProp}
          onClick={onSwitchProfile}
        />
        <IconButton
          label={themeLabel}
          tooltip={themeLabel}
          icon={<Icon icon={isDark ? SunIcon : MoonIcon} size={iconSize} />}
          {...widthProp}
          onClick={() => {
            setThemeMode(isDark ? 'light' : 'dark');
          }}
        />
        <IconButton
          label={watchEject.label}
          tooltip={watchEject.label}
          icon={
            <Icon icon={EjectIcon} size={iconSize} color={watch === null ? 'inherit' : 'success'} />
          }
          {...widthProp}
          isDisabled={watch === null || watchEject.isEjecting}
          onClick={() => {
            void watchEject.eject();
          }}
        />
        <IconButton
          label="Open GitHub repository"
          tooltip="GitHub repository"
          icon={<Icon icon={GitHubIcon} size={iconSize} />}
          {...widthProp}
          onClick={() => {
            void openRepositoryUrl();
          }}
        />
      </ButtonGroup>
      {isHorizontal && watchEject.ejectError !== null && (
        <HStack gap={1} vAlign="center">
          <Icon icon="error" color="error" size="sm" />
          <Text type="supporting" size="2xs" role="alert">
            {watchEject.ejectError}
          </Text>
        </HStack>
      )}
    </VStack>
  );
}

export function AppHeader(props: AppHeaderProps) {
  const { profile, view, mountedWatches } = props;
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
              <SidebarFooterActions
                mountedWatches={mountedWatches}
                orientation="vertical"
                onSwitchProfile={props.onSwitchProfile}
              />
            ),
          }
        : {
            footer: (
              <SidebarFooterActions
                mountedWatches={mountedWatches}
                orientation="horizontal"
                onSwitchProfile={props.onSwitchProfile}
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
