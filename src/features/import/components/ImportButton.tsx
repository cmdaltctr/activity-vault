// The header's "Import folder or zip" action (task 5.5) and the dialog that asks which one.
// Rust opens the macOS dialog for the folder or the zip; the UI never sends a path.
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack, Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import { ImportIcon } from '../../../shared/lib/icons';
import type { ImportRunner } from '../hooks/use-import-runner';

interface ImportButtonProps {
  runner: ImportRunner;
  isSidebar?: boolean;
}

function ImportChooser({ runner }: ImportButtonProps) {
  const choose = (kind: 'folder' | 'zip') => {
    runner.closeChooser();
    void runner.start({ kind });
  };
  return (
    <Dialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) runner.closeChooser();
      }}
      width={480}
    >
      <Layout
        header={<DialogHeader title="Import activities" onOpenChange={runner.closeChooser} />}
        content={
          <LayoutContent>
            <Text>
              Choose a folder of FIT files, or a zip file such as a Garmin Connect export. The files
              are copied; the originals do not change.
            </Text>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              <Button label="Cancel" onClick={runner.closeChooser} />
              <Button
                label="Choose folder"
                onClick={() => {
                  choose('folder');
                }}
              />
              <Button
                label="Choose zip file"
                variant="primary"
                onClick={() => {
                  choose('zip');
                }}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

export function ImportButton({ runner, isSidebar = false }: ImportButtonProps) {
  return (
    <>
      <Button
        label="Import folder or zip"
        variant={isSidebar ? 'primary' : 'secondary'}
        icon={<Icon icon={ImportIcon} size="sm" />}
        {...(isSidebar ? { width: '100%' } : {})}
        isDisabled={runner.isBusy}
        onClick={runner.openChooser}
      />
      {runner.isChooserOpen && <ImportChooser runner={runner} />}
    </>
  );
}
