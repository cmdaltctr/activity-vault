// The "Update available" notice (task 11.1, spec app-updates): a compact banner with
// a one-line summary, "What's new" dialog for plain-English release notes, "Later" and
// "Update and restart", then download progress, then any failure.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/Layout';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Text } from '@astryxdesign/core/Text';
import { useMemo, useState } from 'react';

import { useUpdates } from '../hooks/use-updates';
import { bannerSummary, parseReleaseNotes } from '../lib/release-notes';
import { downloadPercent, isNoticeShown } from '../lib/update-state';
import { ReleaseNotesDialog } from './ReleaseNotesDialog';

export function UpdateNotice() {
  const { state, install, later } = useUpdates();
  const [isNotesOpen, setNotesOpen] = useState(false);
  const { phase } = state;
  const rawNotes = phase.name === 'available' ? phase.info.notes : null;
  const sections = useMemo(() => parseReleaseNotes(rawNotes), [rawNotes]);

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

  const hasNotes = sections.length > 0;
  const summary = bannerSummary(phase.info.notes, phase.info.currentVersion);
  const handleLater = () => {
    setNotesOpen(false);
    later();
  };
  const handleInstall = () => {
    setNotesOpen(false);
    install();
  };

  return (
    <>
      <Banner
        status="info"
        container="section"
        title={`Update available: version ${phase.info.version}`}
        description={
          <Text type="supporting" maxLines={1}>
            {summary}
          </Text>
        }
        endContent={
          <HStack gap={2}>
            {hasNotes && (
              <Button
                label="What's new"
                size="sm"
                onClick={() => {
                  setNotesOpen(true);
                }}
              />
            )}
            <Button label="Later" size="sm" onClick={handleLater} />
            <Button
              label="Update and restart"
              size="sm"
              variant="primary"
              onClick={handleInstall}
            />
          </HStack>
        }
      />
      {isNotesOpen && hasNotes && (
        <ReleaseNotesDialog
          version={phase.info.version}
          sections={sections}
          onClose={() => {
            setNotesOpen(false);
          }}
          onLater={handleLater}
          onInstall={handleInstall}
        />
      )}
    </>
  );
}
