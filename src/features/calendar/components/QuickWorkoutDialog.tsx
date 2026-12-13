// Inline modal workout creator launched from ScheduleEntryDialog so users stay on Calendar.
// It uses the same step editor as the Workouts page, in its compact form, and the same optional
// default route picker (ADR-025).
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';

import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { SaveWorkoutTemplateInput } from '../../../ipc/bindings/SaveWorkoutTemplateInput';
import { WorkoutEditorFields } from '../../transfer/components/WorkoutEditorFields';
import { useWorkoutEditor } from '../../transfer/hooks/use-workout-editor';
import { useCalendarRoutes } from '../hooks/calendar-routes';
import { useRouteChoice } from '../hooks/use-route-choice';
import { RouteSelector } from './RouteSelector';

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
  const route = useRouteChoice(null);
  const { onNewRoute } = useCalendarRoutes();
  const workout = state.validInput;
  const canSubmit = workout !== null && !isSaving;

  async function handleNext() {
    if (workout === null || isSaving) return;
    const saved = await onCreate({ id: null, ...workout, ...route.fields });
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
              <RouteSelector
                routes={route.routes}
                value={route.value}
                onChange={route.onChange}
                label="Route (optional)"
                description="Dates you schedule for this workout use this route unless you pick another."
                onNewRoute={
                  onNewRoute === undefined
                    ? undefined
                    : () => {
                        onNewRoute({ draft: state.draft });
                      }
                }
              />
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
