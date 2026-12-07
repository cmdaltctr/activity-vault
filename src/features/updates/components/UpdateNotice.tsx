// The "Update available" notice (task 11.1, spec app-updates): the new version and its
// release notes with "Update and restart" and "Later", then download progress, then any
// failure. It goes in the AppShell `banner` slot of both the picker and the profile shell.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/Layout';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';

import { useUpdates } from '../hooks/use-updates';
import { downloadPercent, isNoticeShown } from '../lib/update-state';

export function UpdateNotice() {
  const { state, install, later } = useUpdates();
  const { phase } = state;
  if (!isNoticeShown(state)) return null;

  if (phase.name === 'installing') {
    const percent = downloadPercent(phase.progress);
    return (
      <Banner
        status="info"
        container="section"
        title={`Installing version ${phase.info.version}`}
        description={
          <ProgressBar
            label="Downloading the update. The app restarts when it is installed."
            value={percent ?? 0}
            isIndeterminate={percent === null}
            hasValueLabel
          />
        }
      />
    );
  }

  if (phase.name === 'install_failed') {
    const { failure } = phase;
    return (
      <Banner
        status="error"
        container="section"
        title={failure.title}
        description={failure.message}
        endContent={
          <HStack gap={2}>
            <Button label="Later" size="sm" onClick={later} />
            {failure.canRetry && (
              <Button label="Try again" size="sm" variant="primary" onClick={install} />
            )}
          </HStack>
        }
      />
    );
  }

  if (phase.name !== 'available') return null;
  return (
    <Banner
      status="info"
      container="section"
      title={`Update available: version ${phase.info.version}`}
      description={phase.info.notes ?? `You have version ${phase.info.currentVersion}.`}
      endContent={
        <HStack gap={2}>
          <Button label="Later" size="sm" onClick={later} />
          <Button label="Update and restart" size="sm" variant="primary" onClick={install} />
        </HStack>
      }
    />
  );
}
