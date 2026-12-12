// The app's "i" help: an icon button that opens a themed card with room for a few lines,
// a table or badges. Astryx InfoTip is a one-line tooltip (inverted colours, tight padding),
// so longer help uses this instead.
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { Popover } from '@astryxdesign/core/Popover';
import type { ReactNode } from 'react';

import { InfoIcon } from '../lib/icons';

interface InfoPopoverProps {
  /** Accessible name of the "i" button, for example "About the load tunnel". */
  label: string;
  content: ReactNode;
}

export function InfoPopover({ label, content }: InfoPopoverProps) {
  return (
    <Popover label={label} content={content} padding={5} width={340} placement="below">
      <Button
        label={label}
        isIconOnly
        size="sm"
        variant="ghost"
        icon={<Icon icon={InfoIcon} size="sm" />}
      />
    </Popover>
  );
}
