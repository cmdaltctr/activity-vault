// Modal dialog to schedule a saved workout onto a YYYY-MM-DD date or reschedule an existing entry.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import type { ISODateString } from '@astryxdesign/core/Calendar';
import { DateInput } from '@astryxdesign/core/DateInput';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import { useState } from 'react';

import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { SetCalendarEntryInput } from '../../../ipc/bindings/SetCalendarEntryInput';
import { sportName } from '../../../shared/lib/sports';
import type { ScheduledCalendarItem } from '../lib/grid';

interface ScheduleEntryDialogProps {
  templates: SavedWorkoutTemplate[];
  initialDate: string;
  initialTemplateId?: string;
  editingItem?: ScheduledCalendarItem;
  isSaving: boolean;
  error: string | null;
  onSave: (input: SetCalendarEntryInput) => Promise<void>;
  onOpenWorkouts: () => void;
  onClose: () => void;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function toIsoDate(value: string): ISODateString | undefined {
  return ISO_DATE_RE.test(value) ? (value as ISODateString) : undefined;
}

function EmptyTemplatesNotice({ onOpenWorkouts }: { onOpenWorkouts: () => void }) {
  return (
    <VStack gap={3} hAlign="start">
      <Banner
        status="info"
        collapsible={false}
        title="No saved workouts yet"
        description="Save a structured workout in the Workouts builder before scheduling it on the calendar."
      />
      <Button label="Build new workout" variant="primary" onClick={onOpenWorkouts} />
    </VStack>
  );
}

function ScheduleFormFields({
  templates,
  templateId,
  date,
  onTemplateChange,
  onDateChange,
}: {
  templates: SavedWorkoutTemplate[];
  templateId: string;
  date: ISODateString | undefined;
  onTemplateChange: (value: string) => void;
  onDateChange: (value: ISODateString | undefined) => void;
}) {
  const options = templates.map((template) => ({
    value: template.id,
    label: `${template.name} (${sportName(template.sport)})`,
  }));

  return (
    <>
      <Selector
        label="Workout"
        value={templateId}
        options={options}
        width="100%"
        onChange={onTemplateChange}
      />
      <DateInput
        label="Date"
        description="Local calendar date (YYYY-MM-DD)."
        value={date}
        weekStartsOn="mon"
        width="100%"
        onChange={onDateChange}
      />
    </>
  );
}

function submitLabel(isSaving: boolean, isEditing: boolean): string {
  if (isSaving) return 'Saving...';
  return isEditing ? 'Save date' : 'Schedule';
}

export function ScheduleEntryDialog({
  templates,
  initialDate,
  initialTemplateId,
  editingItem,
  isSaving,
  error,
  onSave,
  onOpenWorkouts,
  onClose,
}: ScheduleEntryDialogProps) {
  const defaultTemplateId = editingItem?.template.id ?? initialTemplateId ?? templates[0]?.id ?? '';
  const [templateId, setTemplateId] = useState(defaultTemplateId);
  const [date, setDate] = useState<ISODateString | undefined>(() =>
    toIsoDate(editingItem?.entry.date ?? initialDate),
  );

  const isEditing = editingItem !== undefined;
  const hasTemplates = templates.length > 0;
  const hasValidDate = date !== undefined && ISO_DATE_RE.test(date);
  const canSave = hasTemplates && templateId.length > 0 && hasValidDate && !isSaving;

  async function handleSave() {
    if (date === undefined || !canSave) return;
    await onSave({
      ...(editingItem === undefined ? {} : { id: editingItem.entry.id }),
      templateId,
      date,
    });
  }

  return (
    <Dialog
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      purpose="form"
      width={460}
    >
      <Layout
        header={
          <DialogHeader
            title={isEditing ? 'Reschedule workout' : 'Schedule workout'}
            onOpenChange={onClose}
          />
        }
        content={
          <LayoutContent>
            <VStack gap={4}>
              {hasTemplates ? (
                <ScheduleFormFields
                  templates={templates}
                  templateId={templateId}
                  date={date}
                  onTemplateChange={setTemplateId}
                  onDateChange={setDate}
                />
              ) : (
                <EmptyTemplatesNotice
                  onOpenWorkouts={() => {
                    onClose();
                    onOpenWorkouts();
                  }}
                />
              )}
              {error !== null && <Banner status="error" collapsible={false} title={error} />}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Cancel" onClick={onClose} />
              {hasTemplates && (
                <Button
                  label={submitLabel(isSaving, isEditing)}
                  variant="primary"
                  isDisabled={!canSave}
                  clickAction={handleSave}
                />
              )}
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
