// Modal dialog to name and send an activity's GPS route as a course to GARMIN/NEWFILES.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useMemo, useState } from 'react';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import type { Profile } from '../../../ipc/bindings/Profile';
import type { Series } from '../../../ipc/bindings/Series';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { sendCourseToWatch } from '../../../ipc/watch-ops';
import { WatchTargetSelect } from '../../watch/components/WatchTargetSelect';
import type { WatchTargetState } from '../../watch/hooks/use-watch-target';
import { useWatchTransfer } from '../hooks/use-watch-transfer';
import { encodeCourse, MAX_COURSE_POINTS } from '../lib/course';
import { validateWatchName } from '../lib/name';
import { extractCoursePoints, initialCourseName } from '../lib/workout-form';

interface SendCourseDialogProps {
  profile: Profile;
  mountedWatches: WatchStatus[];
  detail: ActivityDetail;
  series: Series;
  onClose: () => void;
}

function WatchAvailabilityNotice({ target }: { target: WatchTargetState }) {
  if (!target.hasWatch) {
    return (
      <Banner
        status="warning"
        collapsible={false}
        title="No watch linked to this profile"
        description="Plug in your watch and import once before sending courses to it."
      />
    );
  }
  return (
    <>
      <WatchTargetSelect target={target} />
      {!target.isMounted && (
        <Banner
          status="info"
          collapsible={false}
          title="Plug in your watch"
          description="Plug in your watch to write this course into GARMIN/NEWFILES."
        />
      )}
    </>
  );
}

function CoursePointsNote({ count }: { count: number }) {
  const text =
    count > MAX_COURSE_POINTS
      ? `${String(count)} GPS points will be thinned evenly to ${String(MAX_COURSE_POINTS)} for watch memory.`
      : `${String(count)} GPS points ready to encode.`;
  return (
    <Text type="supporting" color="secondary" hasTabularNumbers>
      {text}
    </Text>
  );
}

function DialogBody({
  target,
  name,
  nameError,
  pointCount,
  problem,
  outcomeWatchName,
  onNameChange,
}: {
  target: WatchTargetState;
  name: string;
  nameError: string | null;
  pointCount: number;
  problem: string | null;
  outcomeWatchName: string | null;
  onNameChange: (next: string) => void;
}) {
  if (outcomeWatchName !== null) {
    return (
      <Banner
        status="success"
        collapsible={false}
        title={`Course written to GARMIN/NEWFILES (${outcomeWatchName})`}
        description="Eject the watch cleanly from Finder so the watch imports the course."
      />
    );
  }
  return (
    <>
      <WatchAvailabilityNotice target={target} />
      <TextInput
        label="Course name"
        description="ASCII letters, numbers, spaces, - and _; up to 15 characters."
        value={name}
        onChange={onNameChange}
        hasAutoFocus
        {...(nameError === null ? {} : { status: { type: 'error', message: nameError } })}
      />
      <CoursePointsNote count={pointCount} />
      {problem !== null && <Banner status="error" collapsible={false} title={problem} />}
    </>
  );
}

export function SendCourseDialog({
  profile,
  mountedWatches,
  detail,
  series,
  onClose,
}: SendCourseDialogProps) {
  const [name, setName] = useState(() => initialCourseName(detail.sport));
  const transfer = useWatchTransfer(profile.watches, mountedWatches);
  const points = useMemo(() => extractCoursePoints(series), [series]);
  const nameCheck = validateWatchName(name);
  const canSend =
    transfer.target.isMounted && nameCheck.ok && points.length > 0 && !transfer.sending;

  async function handleSend() {
    if (!transfer.target.isMounted || !nameCheck.ok || points.length === 0 || transfer.sending) {
      return;
    }
    const courseName = nameCheck.value;
    const totalTimeS = detail.movingTime ?? detail.elapsedTime ?? points.at(-1)?.timeS ?? 0;
    await transfer.runSend((unitId) => {
      const bytes = encodeCourse({
        name: courseName,
        sport: detail.sport,
        startTimeUtc: detail.startTimeUtc,
        totalDistanceM: detail.distance,
        totalTimeS,
        points,
      });
      return sendCourseToWatch(unitId, courseName, bytes);
    }, 'Could not send course to watch.');
  }

  return (
    <Dialog
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      purpose="form"
      width={480}
    >
      <Layout
        header={<DialogHeader title="Send course to watch" onOpenChange={onClose} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              <DialogBody
                target={transfer.target}
                name={name}
                nameError={nameCheck.ok ? null : nameCheck.reason}
                pointCount={points.length}
                problem={transfer.problem}
                outcomeWatchName={
                  transfer.outcome === null ? null : (transfer.outcome.written[0]?.watchName ?? '')
                }
                onNameChange={setName}
              />
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label={transfer.outcome !== null ? 'Done' : 'Cancel'} onClick={onClose} />
              {transfer.outcome === null && (
                <Button
                  label={transfer.sending ? 'Sending...' : 'Send course'}
                  variant="primary"
                  isDisabled={!canSend}
                  {...(transfer.target.isMounted ? {} : { tooltip: 'Plug in your watch' })}
                  clickAction={handleSend}
                />
              )}
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
