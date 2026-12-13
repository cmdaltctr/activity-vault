// Modal dialog to save an activity's recorded GPS track as a named route (spec saved-routes
// "Save a route from a recorded activity"). The track is read and stored by Rust.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import { saveActivityAsRoute } from '../../../ipc/routes';
import { validateWatchName } from '../../transfer/lib/name';
import { initialCourseName } from '../../transfer/lib/workout-form';

interface SaveAsRouteDialogProps {
  profileId: string;
  detail: ActivityDetail;
  /** Opens the saved route in the Routes view; the "Open route" button shows only with it. */
  onOpenRoute?: (routeId: string) => void;
  onClose: () => void;
}

function failureMessage(error: Error | null): string | null {
  if (error === null) return null;
  return error.message.length > 0 ? error.message : 'Could not save the route.';
}

export function SaveAsRouteDialog({
  profileId,
  detail,
  onOpenRoute,
  onClose,
}: SaveAsRouteDialogProps) {
  const client = useQueryClient();
  const [name, setName] = useState(() => initialCourseName(detail.sport));
  const nameCheck = validateWatchName(name);
  const saving = useMutation({
    mutationFn: (routeName: string) => saveActivityAsRoute(detail.id, routeName),
    onSuccess: () => client.invalidateQueries({ queryKey: ['profile', profileId, 'routes'] }),
  });
  const saved = saving.data;
  const problem = failureMessage(saving.error);

  async function handleSave() {
    if (!nameCheck.ok || saving.isPending) return;
    await saving.mutateAsync(nameCheck.value).catch(() => undefined);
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
        header={<DialogHeader title="Save as route" onOpenChange={onClose} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              {saved === undefined ? (
                <>
                  <TextInput
                    label="Route name"
                    description="ASCII letters, numbers, spaces, - and _; up to 15 characters. This is also the name on the watch."
                    value={name}
                    onChange={setName}
                    hasAutoFocus
                    {...(nameCheck.ok
                      ? {}
                      : { status: { type: 'error', message: nameCheck.reason } })}
                  />
                  {problem !== null && (
                    <Banner status="error" collapsible={false} title={problem} />
                  )}
                </>
              ) : (
                <Banner
                  status="success"
                  collapsible={false}
                  title={`Route saved as "${saved.name}"`}
                  description="Find it under Routes to send it to your watch or link it on the calendar."
                />
              )}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label={saved === undefined ? 'Cancel' : 'Done'} onClick={onClose} />
              {saved === undefined && (
                <Button
                  label={saving.isPending ? 'Saving...' : 'Save route'}
                  variant="primary"
                  isDisabled={!nameCheck.ok || saving.isPending}
                  clickAction={handleSave}
                />
              )}
              {saved !== undefined && onOpenRoute !== undefined && (
                <Button
                  label="Open route"
                  variant="primary"
                  onClick={() => {
                    onOpenRoute(saved.id);
                    onClose();
                  }}
                />
              )}
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
