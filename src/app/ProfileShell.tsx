// The frame around the open profile's pages: AppShell with the header as its top nav
// (the frame of the Astryx `shell-nav` template), the page for the current view, and the
// watch-move warning. Query keys under `['profile', profile.id]` belong to this profile.
// The import runner lives here, so the header button, the watch banner and the empty list
// share one run, and the run ends when the profile closes.
import { AppShell } from '@astryxdesign/core/AppShell';
import { VStack } from '@astryxdesign/core/VStack';

import { ActivitiesPage } from '../features/activities/components/ActivitiesPage';
import { ActivityPage } from '../features/activity/components/ActivityPage';
import { ImportButton } from '../features/import/components/ImportButton';
import { useImportRunner } from '../features/import/hooks/use-import-runner';
import { WatchMoveDialog } from '../features/profiles/components/WatchMoveDialog';
import { useWatchMove } from '../features/profiles/hooks/use-watch-move';
import { AgentAccessSection } from '../features/settings/components/AgentAccessSection';
import { AppearanceSection } from '../features/settings/components/AppearanceSection';
import { IcloudSyncSection } from '../features/settings/components/IcloudSyncSection';
import { OfflineMapsSection } from '../features/settings/components/OfflineMapsSection';
import { RebuildSection } from '../features/settings/components/RebuildSection';
import { SettingsPage } from '../features/settings/components/SettingsPage';
import { TotalsPage } from '../features/totals/components/TotalsPage';
import { WorkoutsPage } from '../features/transfer/components/WorkoutsPage';
import { UpdateNotice } from '../features/updates/components/UpdateNotice';
import { UpdatesSection } from '../features/updates/components/UpdatesSection';
import { WatchBackupsSection } from '../features/watch/components/WatchBackupsSection';
import { WatchBanner } from '../features/watch/components/WatchBanner';
import { useWatchImport } from '../features/watch/hooks/use-watch-import';
import type { Profile } from '../ipc/bindings/Profile';
import type { WatchStatus } from '../ipc/bindings/WatchStatus';
import { AppHeader } from './AppHeader';
import type { AppState } from './use-app-state';

interface ProfileShellProps {
  app: AppState;
  profile: Profile;
}

interface PageProps {
  app: AppState;
  profile: Profile;
  mountedWatches: WatchStatus[];
  watchProblem: string | null;
  isCheckingWatches: boolean;
  onImport: () => void;
}

function Page({
  app,
  profile,
  mountedWatches,
  watchProblem,
  isCheckingWatches,
  onImport,
}: PageProps) {
  const { view, navigate } = app;
  switch (view.name) {
    case 'activity':
      return (
        <ActivityPage
          profileId={profile.id}
          activityId={view.id}
          profile={profile}
          mountedWatches={mountedWatches}
          onBack={() => {
            navigate({ name: 'list' });
          }}
        />
      );
    case 'totals':
      return <TotalsPage profileId={profile.id} />;
    case 'workouts':
      return <WorkoutsPage profile={profile} mountedWatches={mountedWatches} />;
    case 'settings':
      return (
        <SettingsPage
          appearance={<AppearanceSection />}
          offlineMaps={<OfflineMapsSection />}
          watchBackups={
            <WatchBackupsSection
              profile={profile}
              mountedWatches={mountedWatches}
              watchProblem={watchProblem}
              isCheckingWatches={isCheckingWatches}
              onProfileChanged={app.updateProfile}
            />
          }
          icloudSync={<IcloudSyncSection profileId={profile.id} />}
          updates={<UpdatesSection />}
          rebuild={
            <RebuildSection
              profile={profile}
              onProfileClosed={app.leave}
              onRunningChange={app.setRebuilding}
            />
          }
          agentAccess={<AgentAccessSection profile={profile} onChanged={app.updateProfile} />}
        />
      );
    // The picker never shows while a profile is open; `picker` is here only to cover the union.
    case 'list':
    case 'picker':
      return (
        <ActivitiesPage
          profileId={profile.id}
          onOpen={(id) => {
            navigate({ name: 'activity', id });
          }}
          onImport={onImport}
        />
      );
  }
}

export function ProfileShell({ app, profile }: ProfileShellProps) {
  const runner = useImportRunner(profile.id, profile.timeZone);
  const watch = useWatchImport(profile.id, runner);
  // A watch is linked before its first import; once linked, the watch import starts.
  const watchMove = useWatchMove(profile.id, (linked) => {
    app.updateProfile(linked);
    watch.onLinked();
  });
  return (
    <AppShell
      variant="surface"
      banner={
        <VStack gap={0}>
          <UpdateNotice />
          <WatchBanner runner={runner} watch={watch} link={watchMove.link} />
        </VStack>
      }
      sideNav={
        <AppHeader
          importAction={<ImportButton runner={runner} isSidebar />}
          profile={profile}
          view={app.view}
          onNavigate={app.navigate}
          onSwitchProfile={() => void app.switchProfile()}
          onRenamed={app.updateProfile}
          onDeleted={app.leave}
        />
      }
    >
      <Page
        app={app}
        profile={profile}
        mountedWatches={watch.watches}
        watchProblem={watch.problem}
        isCheckingWatches={watch.isChecking}
        onImport={runner.openChooser}
      />
      <WatchMoveDialog move={watchMove} profileName={profile.name} />
    </AppShell>
  );
}
