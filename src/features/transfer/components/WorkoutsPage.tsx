// Structured workout builder page: warm-up, interval blocks, cool-down and send to watch.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack, Layout, LayoutContent, LayoutHeader, VStack } from '@astryxdesign/core/Layout';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useMemo, useRef, useState } from 'react';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import type { WriteOutcome } from '../../../ipc/bindings/WriteOutcome';
import { sendWorkoutToWatch } from '../../../ipc/watch-ops';
import { WatchTargetSelect } from '../../watch/components/WatchTargetSelect';
import type { WatchTargetState } from '../../watch/hooks/use-watch-target';
import { useWatchTransfer } from '../hooks/use-watch-transfer';
import { validateWatchName } from '../lib/name';
import { countWorkoutSteps, encodeWorkout, MAX_WORKOUT_STEPS } from '../lib/workout';
import {
  buildWorkoutBlocks,
  createDefaultRepeat,
  type DurationDraft,
  type DurationMode,
  INITIAL_WORKOUT_DRAFT,
  type RepeatDraft,
  type TargetMode,
  WORKOUT_SPORT_OPTIONS,
  type WorkoutFormDraft,
  type WorkoutSport,
} from '../lib/workout-form';
import { SaveAndScheduleCard } from './SaveAndScheduleCard';

interface WorkoutsPageProps {
  profile: Profile;
  mountedWatches: WatchStatus[];
  onOpenCalendar?: () => void;
}

function DurationControls({
  label,
  draft,
  onChange,
}: {
  label: string;
  draft: DurationDraft;
  onChange: (next: DurationDraft) => void;
}) {
  return (
    <HStack gap={3} vAlign="end" wrap="wrap">
      <SegmentedControl
        label={`${label} unit`}
        value={draft.mode}
        onChange={(value) => {
          onChange({ ...draft, mode: value as DurationMode });
        }}
      >
        <SegmentedControlItem value="time" label="Time" />
        <SegmentedControlItem value="distance" label="Distance" />
      </SegmentedControl>
      {draft.mode === 'time' ? (
        <NumberInput
          label={`${label} (minutes)`}
          value={draft.minutes}
          min={1}
          max={600}
          step={1}
          isIntegerOnly
          units="min"
          width={150}
          onChange={(minutes) => {
            onChange({ ...draft, minutes });
          }}
        />
      ) : (
        <NumberInput
          label={`${label} (metres)`}
          value={draft.metres}
          min={50}
          max={100000}
          step={50}
          isIntegerOnly
          units="m"
          width={150}
          onChange={(metres) => {
            onChange({ ...draft, metres });
          }}
        />
      )}
    </HStack>
  );
}

function WorkTargetFields({
  block,
  onUpdate,
}: {
  block: RepeatDraft;
  onUpdate: (next: RepeatDraft) => void;
}) {
  if (block.targetMode === 'heart_rate') {
    return (
      <HStack gap={3} wrap="wrap">
        <NumberInput
          label="Low heart rate"
          value={block.hrLow}
          min={60}
          max={230}
          isIntegerOnly
          units="bpm"
          width={160}
          onChange={(hrLow) => {
            onUpdate({ ...block, hrLow });
          }}
        />
        <NumberInput
          label="High heart rate"
          value={block.hrHigh}
          min={60}
          max={230}
          isIntegerOnly
          units="bpm"
          width={160}
          onChange={(hrHigh) => {
            onUpdate({ ...block, hrHigh });
          }}
        />
      </HStack>
    );
  }
  if (block.targetMode === 'pace') {
    return (
      <HStack gap={3} wrap="wrap">
        <NumberInput
          label="Fastest pace"
          value={block.paceFastSecPerKm}
          min={120}
          max={1200}
          isIntegerOnly
          units="s/km"
          width={160}
          onChange={(paceFastSecPerKm) => {
            onUpdate({ ...block, paceFastSecPerKm });
          }}
        />
        <NumberInput
          label="Slowest pace"
          value={block.paceSlowSecPerKm}
          min={120}
          max={1200}
          isIntegerOnly
          units="s/km"
          width={160}
          onChange={(paceSlowSecPerKm) => {
            onUpdate({ ...block, paceSlowSecPerKm });
          }}
        />
      </HStack>
    );
  }
  return null;
}

function RepeatBlockCard({
  index,
  block,
  canRemove,
  onUpdate,
  onRemove,
}: {
  index: number;
  block: RepeatDraft;
  canRemove: boolean;
  onUpdate: (next: RepeatDraft) => void;
  onRemove: () => void;
}) {
  return (
    <Card variant="muted" padding={4}>
      <VStack gap={3}>
        <HStack hAlign="between" vAlign="center" gap={3}>
          <Heading level={3}>{`Interval block ${String(index + 1)}`}</Heading>
          {canRemove && <Button label="Remove block" size="sm" onClick={onRemove} />}
        </HStack>
        <HStack gap={3} vAlign="end" wrap="wrap">
          <NumberInput
            label="Repeats"
            value={block.repeats}
            min={1}
            max={50}
            isIntegerOnly
            width={130}
            onChange={(repeats) => {
              onUpdate({ ...block, repeats });
            }}
          />
          <Selector
            label="Work target"
            value={block.targetMode}
            options={[
              { value: 'open', label: 'No target (open)' },
              { value: 'heart_rate', label: 'Heart rate zone (bpm)' },
              { value: 'pace', label: 'Pace range (s/km)' },
            ]}
            onChange={(value) => {
              onUpdate({ ...block, targetMode: value as TargetMode });
            }}
          />
        </HStack>
        <WorkTargetFields block={block} onUpdate={onUpdate} />
        <DurationControls
          label="Work"
          draft={block.workDuration}
          onChange={(workDuration) => {
            onUpdate({ ...block, workDuration });
          }}
        />
        <DurationControls
          label="Rest"
          draft={block.restDuration}
          onChange={(restDuration) => {
            onUpdate({ ...block, restDuration });
          }}
        />
      </VStack>
    </Card>
  );
}

function WorkoutStepLimitBanners({ stepCount }: { stepCount: number }) {
  return (
    <>
      <Text type="supporting" color="secondary" hasTabularNumbers>
        {`Workout size: ${String(stepCount)} / ${String(MAX_WORKOUT_STEPS)} FIT steps`}
      </Text>
      {stepCount > MAX_WORKOUT_STEPS && (
        <Banner
          status="error"
          collapsible={false}
          title={`Garmin FIT workouts allow at most ${String(MAX_WORKOUT_STEPS)} steps (currently ${String(stepCount)}).`}
          description="Remove an interval block or turn off warm-up or cool-down before sending."
        />
      )}
      {stepCount === 0 && (
        <Banner
          status="warning"
          collapsible={false}
          title="Add at least one step to send a workout."
        />
      )}
    </>
  );
}

function WorkoutEditorCard({
  draft,
  nameError,
  stepCount,
  onDraftChange,
  onAddRepeat,
}: {
  draft: WorkoutFormDraft;
  nameError: string | null;
  stepCount: number;
  onDraftChange: (updater: (curr: WorkoutFormDraft) => WorkoutFormDraft) => void;
  onAddRepeat: () => void;
}) {
  return (
    <Card elevation="low" padding={5}>
      <VStack gap={4}>
        <Grid columns={2} gap={4} align="end">
          <TextInput
            label="Workout name"
            description="ASCII letters, numbers, spaces, - and _; up to 15 characters."
            value={draft.name}
            width="100%"
            onChange={(name) => {
              onDraftChange((curr) => ({ ...curr, name }));
            }}
            {...(nameError === null ? {} : { status: { type: 'error', message: nameError } })}
          />
          <Selector
            label="Sport"
            description="Activity type on the watch."
            value={draft.sport}
            width="100%"
            options={WORKOUT_SPORT_OPTIONS}
            onChange={(value) => {
              onDraftChange((curr) => ({ ...curr, sport: value as WorkoutSport }));
            }}
          />
        </Grid>

        <Switch
          label="Warm-up"
          value={draft.hasWarmup}
          onChange={(hasWarmup) => {
            onDraftChange((curr) => ({ ...curr, hasWarmup }));
          }}
        />
        {draft.hasWarmup && (
          <DurationControls
            label="Warm-up"
            draft={draft.warmup}
            onChange={(warmup) => {
              onDraftChange((curr) => ({ ...curr, warmup }));
            }}
          />
        )}

        <VStack gap={3}>
          <HStack hAlign="between" vAlign="center" gap={3}>
            <Heading level={2}>Intervals</Heading>
            <Button label="Add interval block" size="sm" onClick={onAddRepeat} />
          </HStack>
          {draft.repeats.map((block, index) => (
            <RepeatBlockCard
              key={block.id}
              index={index}
              block={block}
              canRemove={draft.repeats.length > 1}
              onUpdate={(next) => {
                onDraftChange((curr) => ({
                  ...curr,
                  repeats: curr.repeats.map((item) => (item.id === block.id ? next : item)),
                }));
              }}
              onRemove={() => {
                onDraftChange((curr) => ({
                  ...curr,
                  repeats: curr.repeats.filter((item) => item.id !== block.id),
                }));
              }}
            />
          ))}
        </VStack>

        <Switch
          label="Cool-down"
          value={draft.hasCooldown}
          onChange={(hasCooldown) => {
            onDraftChange((curr) => ({ ...curr, hasCooldown }));
          }}
        />
        {draft.hasCooldown && (
          <DurationControls
            label="Cool-down"
            draft={draft.cooldown}
            onChange={(cooldown) => {
              onDraftChange((curr) => ({ ...curr, cooldown }));
            }}
          />
        )}

        <WorkoutStepLimitBanners stepCount={stepCount} />
      </VStack>
    </Card>
  );
}

function WorkoutSendCard({
  target,
  canSend,
  sending,
  problem,
  outcome,
  onSend,
}: {
  target: WatchTargetState;
  canSend: boolean;
  sending: boolean;
  problem: string | null;
  outcome: WriteOutcome | null;
  onSend: () => Promise<void>;
}) {
  return (
    <Card elevation="low" padding={5}>
      <VStack gap={3}>
        <WatchTargetSelect target={target} />
        <HStack gap={3} vAlign="center" wrap="wrap">
          <Button
            label={sending ? 'Sending...' : 'Send to watch'}
            variant="primary"
            isDisabled={!canSend}
            {...(target.isMounted ? {} : { tooltip: 'Plug in your watch' })}
            clickAction={onSend}
          />
          {!target.isMounted && (
            <Text type="supporting" color="secondary">
              {target.hasWatch
                ? 'Plug in your watch'
                : 'Link a Garmin watch during import first, then plug it in.'}
            </Text>
          )}
        </HStack>
        {problem !== null && <Banner status="error" collapsible={false} title={problem} />}
        {outcome !== null && (
          <Banner
            status="success"
            collapsible={false}
            title={`Workout written to GARMIN/NEWFILES (${outcome.written[0]?.watchName ?? ''})`}
            description="Eject the watch cleanly from Finder so the watch imports the workout."
          />
        )}
      </VStack>
    </Card>
  );
}

export function WorkoutsPage({ profile, mountedWatches, onOpenCalendar }: WorkoutsPageProps) {
  const nextId = useRef(2);
  const [draft, setDraft] = useState<WorkoutFormDraft>(INITIAL_WORKOUT_DRAFT);
  const transfer = useWatchTransfer(profile.watches, mountedWatches);

  const blocks = useMemo(() => buildWorkoutBlocks(draft), [draft]);
  const stepCount = countWorkoutSteps(blocks);
  const nameCheck = validateWatchName(draft.name);
  const validWorkoutName =
    nameCheck.ok && stepCount > 0 && stepCount <= MAX_WORKOUT_STEPS ? nameCheck.value : null;
  const canSend = transfer.target.isMounted && validWorkoutName !== null && !transfer.sending;

  function addRepeatBlock() {
    const id = nextId.current;
    nextId.current += 1;
    setDraft((curr) => ({ ...curr, repeats: [...curr.repeats, createDefaultRepeat(id)] }));
  }

  async function handleSend() {
    if (!transfer.target.isMounted || validWorkoutName === null || transfer.sending) return;
    const workoutName = validWorkoutName;
    await transfer.runSend((unitId) => {
      const bytes = encodeWorkout({ name: workoutName, sport: draft.sport, blocks });
      return sendWorkoutToWatch(unitId, workoutName, bytes);
    }, 'Could not send workout to watch.');
  }

  return (
    <Layout
      height="fill"
      contentWidth={760}
      header={
        <LayoutHeader hasDivider padding={5}>
          <VStack gap={1}>
            <Heading level={1}>Workouts</Heading>
            <Text type="supporting" color="secondary">
              Build structured interval workouts and copy them into GARMIN/NEWFILES.
            </Text>
          </VStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={6}>
          <VStack gap={5}>
            <WorkoutEditorCard
              draft={draft}
              nameError={nameCheck.ok ? null : nameCheck.reason}
              stepCount={stepCount}
              onDraftChange={setDraft}
              onAddRepeat={addRepeatBlock}
            />
            <SaveAndScheduleCard
              profileId={profile.id}
              workoutName={nameCheck.ok ? nameCheck.value : null}
              sport={draft.sport}
              blocks={blocks}
              stepCount={stepCount}
              onOpenCalendar={onOpenCalendar}
            />
            <WorkoutSendCard
              target={transfer.target}
              canSend={canSend}
              sending={transfer.sending}
              problem={transfer.problem}
              outcome={transfer.outcome}
              onSend={handleSend}
            />
          </VStack>
        </LayoutContent>
      }
    />
  );
}
