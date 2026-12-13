// Modal dialog to preview and sync upcoming workouts + FIT_TYPE_7 schedule to GARMIN/NEWFILES.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Text } from '@astryxdesign/core/Text';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { TrainingCalendar } from '../../../ipc/bindings/TrainingCalendar';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { MAX_WATCH_SCHEDULE_WORKOUTS } from '../../transfer/lib/schedule';
import { WatchTargetSelect } from '../../watch/components/WatchTargetSelect';
import { useCalendarSync, type CalendarSyncState } from '../hooks/use-calendar-sync';

interface SyncCalendarDialogProps {
  profile: Profile;
  mountedWatches: WatchStatus[];
  calendar: TrainingCalendar;
  today: string;
  onClose: () => void;
}

function plural(count: number, singular: string, pluralForm: string): string {
  return `${String(count)} ${count === 1 ? singular : pluralForm}`;
}

function SyncPreviewSection({ sync }: { sync: CalendarSyncState }) {
  const entryCount = sync.plan.localEntries.length;
  const workoutCount = sync.plan.workouts.length;
  const preserved = sync.preservedExternalCount;
  const removed = sync.removedOwnedCount;

  return (
    <>
      {sync.existingSchedule.kind === 'corrupt' && (
        <VStack gap={3}>
          <Banner
            status="warning"
            collapsible={false}
            title="Existing watch schedule could not be read"
            description={`${sync.existingSchedule.reason} Take a watch backup snapshot first if you want a copy before replacing it.`}
          />
          <CheckboxInput
            label="Replace unreadable watch schedule file"
            value={sync.confirmOverwriteCorrupt}
            onChange={sync.setConfirmOverwriteCorrupt}
          />
        </VStack>
      )}
      {sync.plan.exceedsWorkoutLimit && (
        <Banner
          status="warning"
          collapsible={false}
          title={`More than ${String(MAX_WATCH_SCHEDULE_WORKOUTS)} distinct workouts scheduled`}
          description={`This sync includes ${String(workoutCount)} distinct workouts. Older Garmin watches keep at most ${String(MAX_WATCH_SCHEDULE_WORKOUTS)} workouts at once.`}
        />
      )}
      {entryCount === 0 ? (
        <Banner
          status="info"
          collapsible={false}
          title="No upcoming scheduled workouts"
          description="Schedule at least one workout for today or a future date before syncing."
        />
      ) : (
        <VStack gap={3}>
          <Text type="supporting" color="secondary" hasTabularNumbers>
            {`${plural(entryCount, 'upcoming scheduled workout', 'upcoming scheduled workouts')} (${plural(workoutCount, 'distinct workout file', 'distinct workout files')} plus 1 schedule file).`}
            {preserved > 0
              ? ` ${plural(preserved, 'existing watch entry', 'existing watch entries')} will be preserved.`
              : ''}
            {removed > 0
              ? ` ${plural(removed, 'earlier entry', 'earlier entries')} from Activity Vault (past, moved or deleted workouts) will be removed.`
              : ''}
          </Text>
          <Card variant="muted" padding={3} elevation="none">
            <VStack gap={2}>
              <Text type="supporting" weight="semibold">
                Files to copy into GARMIN/NEWFILES
              </Text>
              <List density="compact" edge="flush">
                {sync.previewFileNames.map((fileName) => (
                  <ListItem key={fileName} label={fileName} />
                ))}
              </List>
            </VStack>
          </Card>
        </VStack>
      )}
    </>
  );
}

function MountedWatchStatus({ sync }: { sync: CalendarSyncState }) {
  if (!sync.target.isMounted) {
    return (
      <Banner
        status="info"
        collapsible={false}
        title="Plug in your watch"
        description="Plug in your watch to check schedule support and copy files into GARMIN/NEWFILES."
      />
    );
  }
  if (sync.checkingWatch) {
    return <Spinner label="Checking watch schedule support" />;
  }
  if (sync.watchCheckError !== null) {
    return <Banner status="error" collapsible={false} title={sync.watchCheckError} />;
  }
  if (sync.support?.supported === false) {
    return (
      <Banner
        status="warning"
        collapsible={false}
        title="Watch does not support calendar sync"
        description={
          sync.support.reason ??
          'GarminDevice.xml does not declare FIT_TYPE_7 input into GARMIN/NEWFILES.'
        }
      />
    );
  }
  return <SyncPreviewSection sync={sync} />;
}

function SyncDialogBody({ sync }: { sync: CalendarSyncState }) {
  if (sync.outcome !== null) {
    const writtenNames = sync.outcome.written.map((file) => file.watchName).join(', ');
    return (
      <Banner
        status="success"
        collapsible={false}
        title={`Synced ${plural(sync.outcome.written.length, 'file', 'files')} to GARMIN/NEWFILES (${writtenNames})`}
        description="Eject the watch cleanly from Finder so the watch imports the workouts into its Training Calendar."
      />
    );
  }
  if (!sync.target.hasWatch) {
    return (
      <Banner
        status="warning"
        collapsible={false}
        title="No watch linked to this profile"
        description="Plug in your watch and import once before syncing a training calendar."
      />
    );
  }

  return (
    <>
      <Text type="supporting" color="secondary">
        Puts your scheduled dates on the watch's Training Calendar. To send a route, open the
        workout and use Send workout and route.
      </Text>
      <WatchTargetSelect target={sync.target} />
      <MountedWatchStatus sync={sync} />
      {sync.problem !== null && <Banner status="error" collapsible={false} title={sync.problem} />}
    </>
  );
}

export function SyncCalendarDialog({
  profile,
  mountedWatches,
  calendar,
  today,
  onClose,
}: SyncCalendarDialogProps) {
  const sync = useCalendarSync({ profile, mountedWatches, calendar, today });

  return (
    <Dialog
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      purpose="form"
      width={520}
    >
      <Layout
        header={<DialogHeader title="Sync calendar to watch" onOpenChange={onClose} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              <SyncDialogBody sync={sync} />
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label={sync.outcome !== null ? 'Done' : 'Cancel'} onClick={onClose} />
              {sync.outcome === null && (
                <Button
                  label={sync.syncing ? 'Syncing...' : 'Sync calendar to watch'}
                  variant="primary"
                  isDisabled={!sync.canSync}
                  clickAction={sync.runSync}
                />
              )}
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
