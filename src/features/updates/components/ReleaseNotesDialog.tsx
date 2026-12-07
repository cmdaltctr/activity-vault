// Scrollable "What's new" dialog that presents parsed plain-English release notes with
// uppercase section headings and accent category icons (dot, plus, sliders, check).
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack, Layout, LayoutContent, LayoutFooter, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import {
  type AppIconComponent,
  ReleaseAddedIcon,
  ReleaseChangedIcon,
  ReleaseDotIcon,
  ReleaseFixedIcon,
} from '../../../shared/lib/icons';
import type { ReleaseNoteKind, ReleaseNoteSection } from '../lib/release-notes';

interface ReleaseNotesDialogProps {
  version: string;
  sections: readonly ReleaseNoteSection[];
  onClose: () => void;
  onLater: () => void;
  onInstall: () => void;
}

const SECTION_ICONS: Readonly<Record<ReleaseNoteKind, AppIconComponent>> = {
  highlight: ReleaseDotIcon,
  details: ReleaseDotIcon,
  added: ReleaseAddedIcon,
  changed: ReleaseChangedIcon,
  fixed: ReleaseFixedIcon,
};

function NotesSection({ section }: { section: ReleaseNoteSection }) {
  const icon = SECTION_ICONS[section.kind];
  return (
    <VStack gap={3}>
      <Text type="label" size="2xs" weight="semibold" color="secondary" display="block">
        {section.title}
      </Text>
      {section.paragraphs.map((paragraph, index) => (
        <Text key={`p-${String(index)}`} type="body" color="primary" display="block">
          {paragraph}
        </Text>
      ))}
      {section.items.length > 0 && (
        <VStack gap={3}>
          {section.items.map((item, index) => (
            <HStack key={`i-${String(index)}`} gap={3} vAlign="start">
              <Icon icon={icon} color="accent" size="sm" />
              <Text type="body" color="primary">
                {item}
              </Text>
            </HStack>
          ))}
        </VStack>
      )}
    </VStack>
  );
}

export function ReleaseNotesDialog({
  version,
  sections,
  onClose,
  onLater,
  onInstall,
}: ReleaseNotesDialogProps) {
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      purpose="info"
      width={560}
      maxHeight="75dvh"
    >
      <Layout
        header={<DialogHeader title={`What's new in version ${version}`} onOpenChange={onClose} />}
        content={
          <LayoutContent>
            <VStack gap={5}>
              {sections.map((section) => (
                <NotesSection key={`${section.kind}-${section.title}`} section={section} />
              ))}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Later" onClick={onLater} />
              <Button label="Update and restart" variant="primary" onClick={onInstall} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
