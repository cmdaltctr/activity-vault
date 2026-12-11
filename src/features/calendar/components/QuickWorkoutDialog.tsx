// Inline modal workout creator launched from ScheduleEntryDialog so users stay on Calendar.
// It uses the same step editor as the Workouts page, in its compact form.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';

import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { SaveWorkoutTemplateInput } from '../../../ipc/bindings/SaveWorkoutTemplateInput';
import { WorkoutEditorFields } from '../../transfer/components/WorkoutEditorFields';
import { useWorkoutEditor } from '../../transfer/hooks/use-workout-editor';

interface QuickWorkoutDialogProps {
  isSaving: boolean;
  error: string | null;
  onCreate: (input: SaveWorkoutTemplateInput) => Promise<SavedWorkoutTemplate | null>;
  onCreated: (template: SavedWorkoutTemplate) => void;
  onBack: () => void;
  onClose: () => void;
}

export function QuickWorkoutDialog({
  isSaving,
  error,
  onCreate,
  onCreated,
  onBack,
  onClose,
}: QuickWorkoutDialogProps) {
  const state = useWorkoutEditor();
  const workout = state.validInput;
  const canSubmit = workout !== null && !isSaving;

  async function handleNext() {
    if (workout === null || isSaving) return;
    const saved = await onCreate({ id: null, ...workout });
    if (saved !== null) onCreated(saved);
  }

  return (
    <Dialog
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      purpose="form"
      width={640}
    >
      <Layout
        header={<DialogHeader title="Create new workout" onOpenChange={onClose} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              <WorkoutEditorFields state={state} isCompact />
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
