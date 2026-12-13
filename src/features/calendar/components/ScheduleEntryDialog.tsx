// Modal dialog to schedule a saved workout onto a YYYY-MM-DD date or reschedule an existing entry.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import type { ISODateString } from '@astryxdesign/core/Calendar';
import { DateInput } from '@astryxdesign/core/DateInput';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import { useMemo, useState } from 'react';

import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { SaveWorkoutTemplateInput } from '../../../ipc/bindings/SaveWorkoutTemplateInput';
import type { SetCalendarEntryInput } from '../../../ipc/bindings/SetCalendarEntryInput';
import { sportName } from '../../../shared/lib/sports';
import { useRouteChoice, type RouteChoice } from '../hooks/use-route-choice';
import type { ScheduledCalendarItem } from '../lib/grid';
import { QuickWorkoutDialog } from './QuickWorkoutDialog';
import { RouteSelector } from './RouteSelector';

interface ScheduleEntryDialogProps {
  templates: SavedWorkoutTemplate[];
  initialDate: string;
  initialTemplateId?: string;
  editingItem?: ScheduledCalendarItem;
  isSaving: boolean;
  error: string | null;
  onSave: (input: SetCalendarEntryInput) => Promise<void>;
  onCreateTemplate: (input: SaveWorkoutTemplateInput) => Promise<SavedWorkoutTemplate | null>;
  onClose: () => void;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function toIsoDate(value: string): ISODateString | undefined {
  return ISO_DATE_RE.test(value) ? (value as ISODateString) : undefined;
}

function EmptyTemplatesNotice({ onCreateWorkout }: { onCreateWorkout: () => void }) {
  return (
    <VStack gap={3} hAlign="start">
      <Banner
        status="info"
        collapsible={false}
        title="No saved workouts yet"
        description="Create a structured workout now, then pick its calendar date."
      />
      <Button label="Create new workout" variant="primary" onClick={onCreateWorkout} />
    </VStack>
  );
}

function ScheduleFormFields({
  templates,
  templateId,
  date,
  onTemplateChange,
  onDateChange,
  onCreateWorkout,
  route,
}: {
  templates: SavedWorkoutTemplate[];
  templateId: string;
  date: ISODateString | undefined;
  onTemplateChange: (value: string) => void;
  onDateChange: (value: ISODateString | undefined) => void;
  onCreateWorkout: () => void;
  route: RouteChoice;
}) {
  const options = templates.map((template) => ({
    value: template.id,
    label: `${template.name} (${sportName(template.sport)})`,
  }));

  return (
    <>
      <VStack gap={2} hAlign="start">
        <Selector
          label="Workout"
          value={templateId}
          options={options}
          width="100%"
          onChange={onTemplateChange}
        />
        <Button
          label="Create new workout"
          size="sm"
          variant="secondary"
          onClick={onCreateWorkout}
        />
      </VStack>
      <DateInput
        label="Date"
        description="Local calendar date (YYYY-MM-DD)."
        value={date}
        weekStartsOn="mon"
        width="100%"
        onChange={onDateChange}
      />
      <RouteSelector routes={route.routes} value={route.value} onChange={route.onChange} />
    </>
  );
}

function submitLabel(isSaving: boolean, isEditing: boolean): string {
  if (isSaving) return 'Saving...';
  return isEditing ? 'Save date' : 'Schedule';
}

function ScheduleDialogBody({
  templates,
  templateId,
  date,
  error,
  onTemplateChange,
  onDateChange,
  onCreateWorkout,
  route,
}: {
  templates: SavedWorkoutTemplate[];
  templateId: string;
  date: ISODateString | undefined;
  error: string | null;
  onTemplateChange: (value: string) => void;
  onDateChange: (value: ISODateString | undefined) => void;
  onCreateWorkout: () => void;
  route: RouteChoice;
}) {
  return (
    <VStack gap={4}>
      {templates.length > 0 ? (
        <ScheduleFormFields
          templates={templates}
          templateId={templateId}
          date={date}
          onTemplateChange={onTemplateChange}
          onDateChange={onDateChange}
          onCreateWorkout={onCreateWorkout}
          route={route}
        />
      ) : (
        <EmptyTemplatesNotice onCreateWorkout={onCreateWorkout} />
      )}
      {error !== null && <Banner status="error" collapsible={false} title={error} />}
    </VStack>
  );
}

function startingTemplateId(
  editingItem: ScheduledCalendarItem | undefined,
  initialTemplateId: string | undefined,
  templates: SavedWorkoutTemplate[],
): string {
  return editingItem?.template.id ?? initialTemplateId ?? templates[0]?.id ?? '';
}

function withCreatedTemplates(
  templates: SavedWorkoutTemplate[],
  created: SavedWorkoutTemplate[],
): SavedWorkoutTemplate[] {
  const knownIds = new Set(templates.map((t) => t.id));
  return [...templates, ...created.filter((t) => !knownIds.has(t.id))];
}

function ScheduleFooter({
  hasTemplates,
  label,
  canSave,
  onClose,
  onSave,
}: {
  hasTemplates: boolean;
  label: string;
  canSave: boolean;
  onClose: () => void;
  onSave: () => Promise<void>;
}) {
  return (
    <LayoutFooter>
      <HStack gap={2} hAlign="end">
        <Button label="Cancel" onClick={onClose} />
        {hasTemplates && (
          <Button label={label} variant="primary" isDisabled={!canSave} clickAction={onSave} />
        )}
      </HStack>
    </LayoutFooter>
  );
}

export function ScheduleEntryDialog({
  templates,
  initialDate,
  initialTemplateId,
  editingItem,
  isSaving,
  error,
  onSave,
  onCreateTemplate,
  onClose,
}: ScheduleEntryDialogProps) {
  const [templateId, setTemplateId] = useState(() =>
    startingTemplateId(editingItem, initialTemplateId, templates),
  );
  const [createdTemplates, setCreatedTemplates] = useState<SavedWorkoutTemplate[]>([]);
  const [isCreatingWorkout, setCreatingWorkout] = useState(false);
  const [date, setDate] = useState<ISODateString | undefined>(() =>
    toIsoDate(editingItem?.entry.date ?? initialDate),
  );
  const allTemplates = useMemo(
    () => withCreatedTemplates(templates, createdTemplates),
    [templates, createdTemplates],
  );
  // A new entry starts at the workout's default route, which the save copies when the picker is
  // left alone; picking "No route" sends a clear (ADR-025). A reschedule keeps the entry's link.
  const route = useRouteChoice(
    editingItem === undefined
      ? allTemplates.find((t) => t.id === templateId)?.routeId
      : editingItem.entry.routeId,
  );

  if (isCreatingWorkout) {
    return (
      <QuickWorkoutDialog
        isSaving={isSaving}
        error={error}
        onCreate={onCreateTemplate}
        onCreated={(saved) => {
          setCreatedTemplates((prev) => [...prev, saved]);
          setTemplateId(saved.id);
          setCreatingWorkout(false);
        }}
        onBack={() => {
          setCreatingWorkout(false);
        }}
        onClose={onClose}
      />
    );
  }

  const isEditing = editingItem !== undefined;
  const hasTemplates = allTemplates.length > 0;
  const canSave = hasTemplates && templateId.length > 0 && date !== undefined && !isSaving;

  async function handleSave() {
    if (date === undefined || !canSave) return;
    await onSave({
      ...(editingItem === undefined ? {} : { id: editingItem.entry.id }),
      templateId,
      date,
      ...route.fields,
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
            <ScheduleDialogBody
              templates={allTemplates}
              templateId={templateId}
              date={date}
              error={error}
              onTemplateChange={setTemplateId}
              onDateChange={setDate}
              onCreateWorkout={() => {
                setCreatingWorkout(true);
              }}
              route={route}
            />
          </LayoutContent>
        }
        footer={
          <ScheduleFooter
            hasTemplates={hasTemplates}
            label={submitLabel(isSaving, isEditing)}
            canSave={canSave}
            onClose={onClose}
            onSave={handleSave}
          />
        }
      />
    </Dialog>
  );
}
