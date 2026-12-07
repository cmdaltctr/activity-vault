// Inline modal workout creator launched from ScheduleEntryDialog so users stay on Calendar.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useMemo, useRef, useState } from 'react';

import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { SaveWorkoutTemplateInput } from '../../../ipc/bindings/SaveWorkoutTemplateInput';
import { WorkoutDurationControls } from '../../transfer/components/WorkoutDurationControls';
import { validateWatchName } from '../../transfer/lib/name';
import { countWorkoutSteps, MAX_WORKOUT_STEPS } from '../../transfer/lib/workout';
import {
  buildWorkoutBlocks,
  createDefaultRepeat,
  INITIAL_WORKOUT_DRAFT,
  type RepeatDraft,
  WORKOUT_SPORT_OPTIONS,
  type WorkoutFormDraft,
  type WorkoutSport,
} from '../../transfer/lib/workout-form';

interface QuickWorkoutDialogProps {
  isSaving: boolean;
  error: string | null;
  onCreate: (input: SaveWorkoutTemplateInput) => Promise<SavedWorkoutTemplate | null>;
  onCreated: (template: SavedWorkoutTemplate) => void;
  onBack: () => void;
  onClose: () => void;
}

function QuickRepeatCard({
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
    <Card variant="muted" padding={3} elevation="none">
      <VStack gap={2}>
        <HStack hAlign="between" vAlign="center">
          <Text weight="semibold">Interval block {index + 1}</Text>
          {canRemove && <Button label="Remove" size="sm" variant="ghost" onClick={onRemove} />}
        </HStack>
        <NumberInput
          label="Repeats"
          value={block.repeats}
          min={1}
          max={10}
          isIntegerOnly
          width={110}
          onChange={(repeats) => {
            onUpdate({ ...block, repeats });
          }}
        />
        <WorkoutDurationControls
          compact
          label="Work"
          draft={block.workDuration}
          onChange={(workDuration) => {
            onUpdate({ ...block, workDuration });
          }}
        />
        <WorkoutDurationControls
          compact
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

export function QuickWorkoutDialog({
  isSaving,
  error,
  onCreate,
  onCreated,
  onBack,
  onClose,
}: QuickWorkoutDialogProps) {
  const nextId = useRef(2);
  const [draft, setDraft] = useState<WorkoutFormDraft>(INITIAL_WORKOUT_DRAFT);

  const blocks = useMemo(() => buildWorkoutBlocks(draft), [draft]);
  const stepCount = useMemo(() => countWorkoutSteps(blocks), [blocks]);
  const nameValidation = useMemo(() => validateWatchName(draft.name), [draft.name]);
  const validName = nameValidation.ok ? nameValidation.value : null;
  const canSubmit =
    validName !== null && stepCount > 0 && stepCount <= MAX_WORKOUT_STEPS && !isSaving;

  function updateRepeat(id: number, next: RepeatDraft) {
    setDraft((prev) => ({
      ...prev,
      repeats: prev.repeats.map((item) => (item.id === id ? next : item)),
    }));
  }

  function addRepeat() {
    const id = nextId.current++;
    setDraft((prev) => ({ ...prev, repeats: [...prev.repeats, createDefaultRepeat(id)] }));
  }

  function removeRepeat(id: number) {
    setDraft((prev) => ({ ...prev, repeats: prev.repeats.filter((item) => item.id !== id) }));
  }

  async function handleNext() {
    if (validName === null || !canSubmit) return;
    const saved = await onCreate({ id: null, name: validName, sport: draft.sport, blocks });
    if (saved !== null) onCreated(saved);
  }

  return (
    <Dialog
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      purpose="form"
      width={540}
    >
      <Layout
        header={<DialogHeader title="Create new workout" onOpenChange={onClose} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              <HStack gap={3} wrap="wrap">
                <TextInput
                  label="Workout name"
                  description="Up to 15 ASCII characters."
                  value={draft.name}
                  width={240}
                  {...(nameValidation.ok ? {} : { errorMessage: nameValidation.reason })}
                  onChange={(name) => {
                    setDraft((prev) => ({ ...prev, name }));
                  }}
                />
                <Selector
                  label="Sport"
                  value={draft.sport}
                  options={WORKOUT_SPORT_OPTIONS}
                  width={200}
                  onChange={(sport) => {
                    setDraft((prev) => ({ ...prev, sport: sport as WorkoutSport }));
                  }}
                />
              </HStack>

              <VStack gap={2}>
                <Switch
                  label="Warm-up"
                  value={draft.hasWarmup}
                  onChange={(hasWarmup) => {
                    setDraft((prev) => ({ ...prev, hasWarmup }));
                  }}
                />
                {draft.hasWarmup && (
                  <WorkoutDurationControls
                    compact
                    label="Warm-up"
                    draft={draft.warmup}
                    onChange={(warmup) => {
                      setDraft((prev) => ({ ...prev, warmup }));
                    }}
                  />
                )}
              </VStack>

              <VStack gap={2}>
                <HStack hAlign="between" vAlign="center">
                  <Text weight="semibold">Intervals</Text>
                  <Button label="Add interval block" size="sm" onClick={addRepeat} />
                </HStack>
                {draft.repeats.map((block, index) => (
                  <QuickRepeatCard
                    key={block.id}
                    index={index}
                    block={block}
                    canRemove={draft.repeats.length > 1}
                    onUpdate={(next) => {
                      updateRepeat(block.id, next);
                    }}
                    onRemove={() => {
                      removeRepeat(block.id);
                    }}
                  />
                ))}
              </VStack>

              <VStack gap={2}>
                <Switch
                  label="Cool-down"
                  value={draft.hasCooldown}
                  onChange={(hasCooldown) => {
                    setDraft((prev) => ({ ...prev, hasCooldown }));
                  }}
                />
                {draft.hasCooldown && (
                  <WorkoutDurationControls
                    compact
                    label="Cool-down"
                    draft={draft.cooldown}
                    onChange={(cooldown) => {
                      setDraft((prev) => ({ ...prev, cooldown }));
                    }}
                  />
                )}
              </VStack>

              <Text type="supporting" color="secondary" hasTabularNumbers>
                Workout size: {stepCount} / {MAX_WORKOUT_STEPS} FIT steps
              </Text>

              {stepCount > MAX_WORKOUT_STEPS && (
                <Banner
                  status="warning"
                  collapsible={false}
                  title={`Too many steps (${String(stepCount)} / ${String(MAX_WORKOUT_STEPS)})`}
                  description="Reduce repeats or blocks so the workout fits on the watch."
                />
              )}
              {error !== null && <Banner status="error" collapsible={false} title={error} />}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Back" onClick={onBack} isDisabled={isSaving} />
              <Button
                label={isSaving ? 'Saving...' : 'Next'}
                variant="primary"
                isDisabled={!canSubmit}
                clickAction={handleNext}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
