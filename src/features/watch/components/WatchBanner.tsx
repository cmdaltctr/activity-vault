// The watch banner in the header (task 5.6, spec activity-import "Detect a plugged-in
// watch"): "fenix 3 HR: 4 new activities" with Import, "Up to date", or the "Removable
// Volumes" message. A failed link shows beside the watch, so Import can try again. While an
// import runs, or its summary shows, the import progress takes its place. Renders nothing
// when no watch is mounted and no import has run.
import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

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
  if (watch.problem !== null) return <Text>{watch.problem}</Text>;
  if (watch.items.length === 0) return null;
  return (
    <HStack gap={3} vAlign="center">
      {watch.items.map((item) => (
        <HStack key={item.watch.unitId} gap={2} vAlign="center">
          <Text hasTabularNumbers>{item.text}</Text>
          {item.canImport && (
            <Button
              label="Import"
              size="sm"
              variant="primary"
              {...(item.isOwnedElsewhere
                ? { tooltip: 'This watch belongs to another profile' }
                : {})}
              clickAction={() => watch.importWatch(item.watch, link)}
            />
          )}
        </HStack>
      ))}
      {watch.linkProblem !== null && <Text>{watch.linkProblem}</Text>}
    </HStack>
  );
}
