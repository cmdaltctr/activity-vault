// The watch banner in the app banner slot (task 5.6, spec activity-import "Detect a
// plugged-in watch"): "fenix 3 HR: 4 new activities" with Import, "Up to date", or the
// "Removable Volumes" message. A failed link shows beside the watch, so Import can try
// again. While an import runs, or its summary shows, the import progress takes its place.
// Renders nothing when no watch is mounted and no import has run.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { VStack } from '@astryxdesign/core/VStack';

import { openWatchAccessSettings } from '../../../ipc/watch';
import { ImportProgress } from '../../import/components/ImportProgress';
import type { ImportRunner } from '../../import/hooks/use-import-runner';
import type { LinkWatch, WatchImport } from '../hooks/use-watch-import';

interface WatchBannerProps {
  runner: ImportRunner;
  watch: WatchImport;
  /** `link` from the shell's `useWatchMove`. */
  link: LinkWatch;
}

export function WatchBanner({ runner, watch, link }: WatchBannerProps) {
  if (runner.phase.name !== 'idle') return <ImportProgress runner={runner} />;
  if (watch.problem !== null) {
    return (
      <Banner
        key={watch.problem}
        status="error"
        container="section"
        collapsible={false}
        isDismissable
        dismissLabel="Close banner"
        title={watch.problem}
        endContent={
          <Button
            label="Grant access"
            size="sm"
            variant="primary"
            clickAction={() => openWatchAccessSettings()}
          />
        }
      />
    );
  }
  if (watch.items.length === 0) return null;
  return (
    <VStack gap={0}>
      {watch.items.map((item) => (
        <Banner
          key={`${String(item.watch.unitId)}-${item.text}`}
          status={item.canImport ? 'info' : 'success'}
          container="section"
          collapsible={false}
          isDismissable
          dismissLabel="Close banner"
          title={item.text}
          {...(watch.linkProblem !== null ? { description: watch.linkProblem } : {})}
          {...(item.canImport
            ? {
                endContent: (
                  <Button
                    label="Import"
                    size="sm"
                    variant="primary"
                    {...(item.isOwnedElsewhere
                      ? { tooltip: 'This watch belongs to another profile' }
                      : {})}
                    clickAction={() => watch.importWatch(item.watch, link)}
                  />
                ),
              }
            : {})}
        />
      ))}
    </VStack>
  );
}
