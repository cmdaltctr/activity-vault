// Dialogs of the Routes page: edit a route's name, sport and notes, and confirm a delete
// (an Astryx dialog, never a browser `confirm`).
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useState } from 'react';

import type { SavedRoute } from '../../../ipc/bindings/SavedRoute';
import type { UpdateRouteMetadataInput } from '../../../ipc/bindings/UpdateRouteMetadataInput';
import { validateWatchName } from '../../transfer/lib/name';
import { routeErrorMessage } from '../hooks/use-routes';
import { notesProblem } from '../lib/draft';
import { routeSport } from '../lib/geo';
import { ROUTE_SPORT_OPTIONS } from '../lib/labels';

interface RouteMetadataDialogProps {
  route: SavedRoute;
  onSave: (input: UpdateRouteMetadataInput) => Promise<unknown>;
  onClose: () => void;
}

export function RouteMetadataDialog({ route, onSave, onClose }: RouteMetadataDialogProps) {
  const [name, setName] = useState(route.name);
  const [sport, setSport] = useState(routeSport(route.sport));
  const [notes, setNotes] = useState(route.notes);
  const [problem, setProblem] = useState<string | null>(null);
  const nameCheck = validateWatchName(name);
  const notesCheck = notesProblem(notes);

  async function save(): Promise<void> {
    if (!nameCheck.ok || notesCheck !== null) return;
    setProblem(null);
    try {
      await onSave({ id: route.id, name: nameCheck.value, sport, notes });
      onClose();
    } catch (error: unknown) {
      setProblem(routeErrorMessage(error, 'Could not save the route details.'));
    }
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
        header={<DialogHeader title="Edit route details" onOpenChange={onClose} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              <TextInput
                label="Route name"
                description="ASCII letters, numbers, spaces and symbols; up to 15 characters."
                value={name}
                onChange={setName}
                hasAutoFocus
                {...(nameCheck.ok ? {} : { status: { type: 'error', message: nameCheck.reason } })}
              />
              <Selector
                label="Sport"
                value={sport}
                options={ROUTE_SPORT_OPTIONS}
                onChange={(value) => {
                  setSport(routeSport(value));
                }}
              />
              <TextArea
                label="Notes"
                isOptional
                value={notes}
                rows={3}
                onChange={setNotes}
                {...(notesCheck === null ? {} : { status: { type: 'error', message: notesCheck } })}
              />
              {problem !== null && <Banner status="error" collapsible={false} title={problem} />}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Cancel" onClick={onClose} />
              <Button
                label="Save details"
                variant="primary"
                isDisabled={!nameCheck.ok || notesCheck !== null}
                clickAction={save}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

interface DeleteRouteDialogProps {
  route: SavedRoute;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}

export function DeleteRouteDialog({ route, onCancel, onConfirm }: DeleteRouteDialogProps) {
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      purpose="required"
      width={460}
    >
      <Layout
        header={<DialogHeader title={`Delete "${route.name}"?`} onOpenChange={onCancel} />}
        content={
          <LayoutContent>
            <VStack gap={3}>
              <Text>{`Delete "${route.name}" from your saved routes?`}</Text>
              <Text type="supporting" color="secondary">
                Calendar workouts linked to it keep their dates but lose the route. Courses already
                on your watch are not changed.
              </Text>
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Cancel" onClick={onCancel} />
              <Button label="Delete route" variant="destructive" clickAction={onConfirm} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
