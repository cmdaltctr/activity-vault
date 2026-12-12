// The frame around the open profile's pages: AppShell with the header as its top nav
// (the frame of the Astryx `shell-nav` template), the page for the current view, and the
// watch-move warning. Query keys under `['profile', profile.id]` belong to this profile.
// The import runner lives here, so the header button, the watch banner and the empty list
// share one run, and the run ends when the profile closes.
import { AppShell } from '@astryxdesign/core/AppShell';
import { VStack } from '@astryxdesign/core/VStack';
import type { ReactNode } from 'react';

import { ActivitiesPage } from '../features/activities/components/ActivitiesPage';
import { ActivityPage } from '../features/activity/components/ActivityPage';
import { CalendarPage } from '../features/calendar/components/CalendarPage';
import {
  type CalendarPosition,
  useCalendarPosition,
} from '../features/calendar/hooks/use-calendar-position';
import { HeartRatePage } from '../features/heart-rate/components/HeartRatePage';
import { ImportButton } from '../features/import/components/ImportButton';
import { type ImportRunner, useImportRunner } from '../features/import/hooks/use-import-runner';
import { WatchMoveDialog } from '../features/profiles/components/WatchMoveDialog';
import { useWatchMove } from '../features/profiles/hooks/use-watch-move';
import { PersonalRecordsPage } from '../features/records/components/PersonalRecordsPage';
import { AgentAccessSection } from '../features/settings/components/AgentAccessSection';
import { FitnessDetailsSection } from '../features/settings/components/FitnessDetailsSection';
import { AppearanceSection } from '../features/settings/components/AppearanceSection';
import { GarminConnectImportSection } from '../features/settings/components/GarminConnectImportSection';
import { IcloudSyncSection } from '../features/settings/components/IcloudSyncSection';
import { LogsSection } from '../features/settings/components/LogsSection';
import { OfflineMapsSection } from '../features/settings/components/OfflineMapsSection';
import { RebuildSection } from '../features/settings/components/RebuildSection';
import { SettingsPage } from '../features/settings/components/SettingsPage';
import { SleepPage } from '../features/sleep/components/SleepPage';
import { StepsPage } from '../features/steps/components/StepsPage';
import { TotalsPage } from '../features/totals/components/TotalsPage';
import { TrainingFitnessPage } from '../features/training-fitness/components/TrainingFitnessPage';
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
import type { View } from './views';

interface ProfileShellProps {
  app: AppState;
  profile: Profile;
}

interface PageProps {
  app: AppState;
  profile: Profile;
  runner: ImportRunner;
  mountedWatches: WatchStatus[];
  watchProblem: string | null;
  isCheckingWatches: boolean;
  calendarPosition: CalendarPosition | null;
  onCalendarPositionChange: (position: CalendarPosition) => void;
  onImport: () => void;
}

function SettingsView({
  app,
  profile,
  runner,
  mountedWatches,
  watchProblem,
  isCheckingWatches,
}: Omit<PageProps, 'onImport' | 'calendarPosition' | 'onCalendarPositionChange'>) {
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
      garminConnect={<GarminConnectImportSection runner={runner} />}
      updates={<UpdatesSection />}
      rebuild={
        <RebuildSection
          profile={profile}
          onProfileClosed={app.leave}
          onRunningChange={app.setRebuilding}
        />
      }
      agentAccess={<AgentAccessSection profile={profile} onChanged={app.updateProfile} />}
      fitnessDetails={<FitnessDetailsSection profile={profile} onChanged={app.updateProfile} />}
      logs={<LogsSection />}
    />
  );
}

function Page(props: PageProps) {
  const { app, profile, mountedWatches, onImport } = props;
  const { view, navigate } = app;
  const openActivity = (id: number, backTo: 'list' | 'records' | 'calendar') => {
    navigate({ name: 'activity', id, backTo });
  };
  const simpleViews: Partial<Record<View['name'], ReactNode>> = {
    totals: <TotalsPage profileId={profile.id} />,
    records: (
      <PersonalRecordsPage
        profileId={profile.id}
        onOpenActivity={(id) => {
          openActivity(id, 'records');
        }}
      />
    ),
    calendar: (
      <CalendarPage
        profile={profile}
        mountedWatches={mountedWatches}
        position={props.calendarPosition}
        onPositionChange={props.onCalendarPositionChange}
        onOpenActivity={(id) => {
          openActivity(id, 'calendar');
        }}
        onOpenWorkouts={(templateId) => {
          navigate(
            templateId === undefined ? { name: 'workouts' } : { name: 'workouts', templateId },
          );
        }}
      />
    ),
    'heart-rate': <HeartRatePage profileId={profile.id} />,
    steps: <StepsPage profileId={profile.id} />,
    sleep: <SleepPage profileId={profile.id} />,
    'training-fitness': (
      <TrainingFitnessPage
        profileId={profile.id}
        person={{ sex: profile.sex, birthYear: profile.birthYear }}
      />
    ),
    workouts: (
      <WorkoutsPage
        profile={profile}
        mountedWatches={mountedWatches}
        initialTemplateId={view.name === 'workouts' ? view.templateId : undefined}
        onOpenCalendar={() => {
          navigate({ name: 'calendar' });
        }}
      />
    ),
    settings: <SettingsView {...props} />,
  };
  if (view.name === 'activity') {
    return (
      <ActivityPage
        profileId={profile.id}
        activityId={view.id}
        profile={profile}
        mountedWatches={mountedWatches}
        onBack={() => {
          navigate({ name: view.backTo ?? 'list' });
        }}
      />
    );
  }
  return (
    simpleViews[view.name] ?? (
      <ActivitiesPage
        profileId={profile.id}
        onOpen={(id) => {
          openActivity(id, 'list');
        }}
        onImport={onImport}
      />
    )
  );
}

export function ProfileShell({ app, profile }: ProfileShellProps) {
  const runner = useImportRunner(profile.id, profile.timeZone);
  const watch = useWatchImport(profile.id, runner);
  const [calendarPosition, setCalendarPosition] = useCalendarPosition();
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
          mountedWatches={watch.watches}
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
        runner={runner}
        mountedWatches={watch.watches}
        watchProblem={watch.problem}
        isCheckingWatches={watch.isChecking}
        calendarPosition={calendarPosition}
        onCalendarPositionChange={setCalendarPosition}
        onImport={runner.openChooser}
      />
      <WatchMoveDialog move={watchMove} profileName={profile.name} />
    </AppShell>
  );
}
