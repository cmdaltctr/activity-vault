// Settings card for macOS Removable Volumes access, automatic checking, and restart fallback.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Spinner } from '@astryxdesign/core/Spinner';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useEffect, useState } from 'react';

import { restartApp } from '../../../ipc/app';
import { openWatchAccessSettings } from '../../../ipc/watch';

interface WatchAccessCardProps {
  watchProblem: string | null;
}

const GRANT_TIMEOUT_MS = 15_000;

export function WatchAccessCard({ watchProblem }: WatchAccessCardProps) {
  const [errorText, setErrorText] = useState<string | null>(null);
  const [isChecking, setChecking] = useState(false);
  const [timedOut, setTimedOut] = useState(false);

  if (watchProblem === null && (isChecking || timedOut)) {
    setChecking(false);
    setTimedOut(false);
  }

  useEffect(() => {
    if (!isChecking || watchProblem === null || timedOut) return;
    const timer = setTimeout(() => {
      setTimedOut(true);
      setChecking(false);
    }, GRANT_TIMEOUT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [isChecking, watchProblem, timedOut]);

  const needsPermission = watchProblem !== null;
  const statusLabel = needsPermission ? 'Permission needed' : 'Ready';

  async function handleOpen() {
    setErrorText(null);
    if (watchProblem !== null) {
      setTimedOut(false);
      setChecking(true);
    }
    try {
      await openWatchAccessSettings();
    } catch (err) {
      setChecking(false);
      setErrorText(
        err instanceof Error
          ? err.message
          : 'Could not open System Settings. Open Privacy & Security > Files & Folders manually.',
      );
    }
  }

  async function handleRestart() {
    setErrorText(null);
    try {
      await restartApp();
    } catch (err) {
      setErrorText(
        err instanceof Error ? err.message : 'Could not restart Activity Vault automatically.',
      );
    }
  }

  return (
    <Card variant="muted" padding={4}>
      <VStack gap={3}>
        <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
          <Heading level={3}>Watch access (macOS)</Heading>
          <HStack gap={2} vAlign="center">
            <StatusDot variant={needsPermission ? 'error' : 'success'} label={statusLabel} />
            <Text type="supporting" color="secondary">
              {statusLabel}
            </Text>
          </HStack>
        </HStack>
        <Text type="supporting" color="secondary">
          Allow Removable Volumes for Activity Vault under Privacy &amp; Security &gt; Files &amp;
          Folders so macOS can read your watch. Activity Vault checks automatically and usually
          connects within a few seconds without restarting.
        </Text>
        <HStack gap={3} vAlign="center" wrap="wrap">
          <Button
            label="Grant access"
            size="sm"
            variant={needsPermission ? 'primary' : 'secondary'}
            clickAction={handleOpen}
          />
          {isChecking && needsPermission && !timedOut && (
            <HStack gap={2} vAlign="center">
              <Spinner label="Waiting for macOS access" />
              <Text type="supporting" color="secondary">
                Waiting for macOS access...
              </Text>
            </HStack>
          )}
        </HStack>
        {timedOut && needsPermission && (
          <Banner
            status="warning"
            collapsible={false}
            title="Still waiting for macOS permission. Restart Activity Vault to apply it."
            endContent={
              <Button label="Restart app" size="sm" variant="primary" clickAction={handleRestart} />
            }
          />
        )}
        {errorText !== null && <Banner status="error" collapsible={false} title={errorText} />}
      </VStack>
    </Card>
  );
}
