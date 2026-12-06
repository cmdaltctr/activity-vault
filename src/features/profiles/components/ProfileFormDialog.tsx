// The create and rename dialog: a name and a colour from the fixed palette (spec profiles,
// "Create a profile" and "Rename a profile"). Rust trims the name and refuses a duplicate
// with kind `invalid_input`; its message shows under the name field.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import type { Profile } from '../../../ipc/bindings/Profile';
import { IpcError } from '../../../ipc/invoke';
import { PROFILES_KEY } from '../hooks/use-profiles';
import { nameProblem, PALETTE } from '../lib/profile-rules';
import { ColourSwatch } from './ColourSwatch';

interface ProfileFormDialogProps {
  title: string;
  submitLabel: string;
  initialName: string;
  initialColour: string;
  onOpenChange: (isOpen: boolean) => void;
  /** Sends the trimmed name and the colour key to Rust. */
  onSubmit: (name: string, colour: string) => Promise<Profile>;
  onSaved: (profile: Profile) => void;
}

function colourName(key: string): string {
  return key.charAt(0).toUpperCase() + key.slice(1);
}

function ColourField({ value, onChange }: { value: string; onChange: (key: string) => void }) {
  return (
    <RadioList label="Colour" value={value} onChange={onChange} orientation="horizontal">
      {PALETTE.map((key) => (
        <RadioListItem
          key={key}
          value={key}
          label={colourName(key)}
          startContent={<ColourSwatch colour={key} size="sm" />}
        />
      ))}
    </RadioList>
  );
}

/** The form state, and Save: `invalid_input` goes under the name field, else to a banner. */
function useProfileForm(props: ProfileFormDialogProps) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(props.initialName);
  const [colour, setColour] = useState(props.initialColour);
  const [nameError, setNameError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function save() {
    setProblem(null);
    try {
      const profile = await props.onSubmit(name.trim(), colour);
      await queryClient.invalidateQueries({ queryKey: PROFILES_KEY });
      props.onSaved(profile);
    } catch (error: unknown) {
      if (!(error instanceof IpcError)) throw error;
      if (error.kind === 'invalid_input') setNameError(error.message);
      else setProblem(error.message);
    }
  }

  function changeName(value: string) {
    setName(value);
    setNameError(null);
  }

  // An empty field is not an error to show; it only keeps Save disabled.
  const shownError = nameError ?? (name.trim() === '' ? null : nameProblem(name));
  return { name, changeName, colour, setColour, shownError, problem, save };
}

/** Mount it only while it is open, so each opening starts from the initial values. */
export function ProfileFormDialog(props: ProfileFormDialogProps) {
  const form = useProfileForm(props);
  const close = () => {
    props.onOpenChange(false);
  };
  const status =
    form.shownError === null
      ? {}
      : { status: { type: 'error' as const, message: form.shownError } };

  return (
    <Dialog isOpen onOpenChange={props.onOpenChange} purpose="form" width={520}>
      <Layout
        header={<DialogHeader title={props.title} onOpenChange={close} />}
        content={
          <LayoutContent>
            <VStack gap={4}>
              {form.problem !== null && <Banner status="error" title={form.problem} />}
              <TextInput
                label="Name"
                value={form.name}
                onChange={form.changeName}
                hasAutoFocus
                {...status}
              />
              <ColourField value={form.colour} onChange={form.setColour} />
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Cancel" onClick={close} />
              <Button
                label={props.submitLabel}
                variant="primary"
                isDisabled={nameProblem(form.name) !== null}
                clickAction={form.save}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
