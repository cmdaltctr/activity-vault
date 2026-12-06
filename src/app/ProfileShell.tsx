// The frame around the open profile's pages: AppShell with the header as its top nav
// (the frame of the Astryx `shell-nav` template), the page for the current view, and the
// watch-move warning. Query keys under `['profile', profile.id]` belong to this profile.
import { AppShell } from '@astryxdesign/core/AppShell';
import type { ReactNode } from 'react';

import { ActivitiesPage } from '../features/activities/components/ActivitiesPage';
import { ActivityPage } from '../features/activity/components/ActivityPage';
import { WatchMoveDialog } from '../features/profiles/components/WatchMoveDialog';
import { useWatchMove } from '../features/profiles/hooks/use-watch-move';
import { SettingsPage } from '../features/settings/components/SettingsPage';
import { TotalsPage } from '../features/totals/components/TotalsPage';
import type { Profile } from '../ipc/bindings/Profile';
import { AppHeader, type AppHeaderSlots } from './AppHeader';
import type { AppState } from './use-app-state';
import type { View } from './views';

interface ProfileShellProps extends AppHeaderSlots {
  app: AppState;
  profile: Profile;
  /** Slot (task 11.1): the update notice, shown above the header. */
  updateNotice?: ReactNode;
}

function Page({
  profile,
  view,
  navigate,
}: {
  profile: Profile;
  view: View;
  navigate: (view: View) => void;
}) {
  switch (view.name) {
    case 'activity':
      return (
        <ActivityPage
          profileId={profile.id}
          activityId={view.id}
          onBack={() => {
            navigate({ name: 'list' });
          }}
        />
      );
    case 'totals':
      return <TotalsPage profileId={profile.id} />;
    case 'settings':
      return <SettingsPage />;
    // The picker never shows while a profile is open; `picker` is here only to cover the union.
    case 'list':
    case 'picker':
      return (
        <ActivitiesPage
          profileId={profile.id}
          onOpen={(id) => {
            navigate({ name: 'activity', id });
          }}
        />
      );
  }
}

export function ProfileShell({ app, profile, updateNotice, ...slots }: ProfileShellProps) {
  // The watch import (task 5.6) links a watch through `watchMove.link`.
  const watchMove = useWatchMove(profile.id, app.updateProfile);
  return (
    <AppShell
      {...(updateNotice === undefined ? {} : { banner: updateNotice })}
      topNav={
        <AppHeader
          {...slots}
          profile={profile}
          view={app.view}
          onNavigate={app.navigate}
          onSwitchProfile={() => void app.switchProfile()}
          onRenamed={app.updateProfile}
          onDeleted={app.leave}
        />
      }
    >
      <Page profile={profile} view={app.view} navigate={app.navigate} />
      <WatchMoveDialog move={watchMove} profileName={profile.name} />
    </AppShell>
  );
}
