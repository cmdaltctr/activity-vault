// Modal dialog to name and send a course to GARMIN/NEWFILES: either an activity's GPS track or
// a saved route (add-saved-routes-and-routing, design D4/D8).
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useMemo, useState } from 'react';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import type { Profile } from '../../../ipc/bindings/Profile';
import type { SavedRoute } from '../../../ipc/bindings/SavedRoute';
import type { Series } from '../../../ipc/bindings/Series';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { sendCourseToWatch } from '../../../ipc/watch-ops';
import { WatchTargetSelect } from '../../watch/components/WatchTargetSelect';
import type { WatchTargetState } from '../../watch/hooks/use-watch-target';
import { useWatchTransfer } from '../hooks/use-watch-transfer';
import {
  type CoursePointInput,
  courseInputFromSavedRoute,
  encodeCourse,
  MAX_COURSE_POINTS,
} from '../lib/course';
import { validateWatchName } from '../lib/name';
import { extractCoursePoints, initialCourseName } from '../lib/workout-form';

/** What the course is made from: a recorded activity or a saved route, never both. */
type CourseSource =
  | { detail: ActivityDetail; series: Series; route?: undefined }
  | { route: SavedRoute; detail?: undefined; series?: undefined };

type SendCourseDialogProps = CourseSource & {
  profile: Profile;
  mountedWatches: WatchStatus[];
  onClose: () => void;
};

interface PreparedCourse {
  initialName: string;
  pointCount: number;
  /** Encodes the course FIT file under a validated watch name. */
  encode: (name: string) => Uint8Array;
}

function prepareActivityCourse(detail: ActivityDetail, points: CoursePointInput[]): PreparedCourse {
  const totalTimeS = detail.movingTime ?? detail.elapsedTime ?? points.at(-1)?.timeS ?? 0;
  return {
    initialName: initialCourseName(detail.sport),
    pointCount: points.length,
    encode: (name) =>
      encodeCourse({
        name,
        sport: detail.sport,
        startTimeUtc: detail.startTimeUtc,
        totalDistanceM: detail.distance,
        totalTimeS,
        points,
      }),
  };
}

function prepareRouteCourse(route: SavedRoute): PreparedCourse {
  return {
    initialName: route.name,
    pointCount: route.points.length,
    encode: (name) => encodeCourse(courseInputFromSavedRoute(route, name)),
  };
}

function usePreparedCourse(source: CourseSource): PreparedCourse {
  const { detail, series, route } = source;
  const points = useMemo(() => (series === undefined ? [] : extractCoursePoints(series)), [series]);
  return useMemo(
    () => (route === undefined ? prepareActivityCourse(detail, points) : prepareRouteCourse(route)),
    [detail, points, route],
  );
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
  onClose,
  ...source
}: SendCourseDialogProps) {
  const course = usePreparedCourse(source);
  const [name, setName] = useState(course.initialName);
  const transfer = useWatchTransfer(profile.watches, mountedWatches);
  const nameCheck = validateWatchName(name);
  const canSend =
    transfer.target.isMounted && nameCheck.ok && course.pointCount > 0 && !transfer.sending;

  async function handleSend() {
    if (
      !transfer.target.isMounted ||
      !nameCheck.ok ||
      course.pointCount === 0 ||
      transfer.sending
    ) {
      return;
    }
    const courseName = nameCheck.value;
    await transfer.runSend(
      (unitId) => sendCourseToWatch(unitId, courseName, course.encode(courseName)),
      'Could not send course to watch.',
    );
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
                pointCount={course.pointCount}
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
