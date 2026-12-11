// A time typed as m:ss or h:mm:ss (step time, pace). Keeps the text as typed; text it cannot
// read reports 0 seconds, which the step check refuses with a message next to the field.
import { TextInput } from '@astryxdesign/core/TextInput';
import { useState } from 'react';

import { formatClock } from '../../../shared/lib/units';
import { parseClock } from '../lib/workout-form';

interface ClockInputProps {
  label: string;
  description: string;
  seconds: number;
  error: string | null;
  onChange: (seconds: number) => void;
}

export function ClockInput({ label, description, seconds, error, onChange }: ClockInputProps) {
  const [text, setText] = useState(() => formatClock(seconds));
  return (
    <TextInput
      label={label}
      description={description}
      value={text}
      width={160}
      inputMode="numeric"
      {...(error === null ? {} : { status: { type: 'error' as const, message: error } })}
      onChange={(next) => {
        setText(next);
        onChange(parseClock(next) ?? 0);
      }}
    />
  );
}
