// The Updates section of Settings (task 11.1, spec app-updates "Show the installed
// version"): the installed version, "Check for updates" and the result of the check. A
// found update shows in the notice at the top of the window.
import { Button } from '@astryxdesign/core/Button';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import { useAppInfo } from '../hooks/use-app-info';
import { useUpdates } from '../hooks/use-updates';
import { canCheck, isNoticeShown, type UpdateState } from '../lib/update-state';

/** Points to the notice only when it shows and has the button the text names. */
function availableText(state: UpdateState): string | null {
  const { phase } = state;
  if (phase.name !== 'available' && phase.name !== 'install_failed') return null;
  const { version } = phase.info;
  if (phase.name === 'install_failed' && !phase.failure.canRetry) {
    return `Version ${version} could not be installed. The notice at the top of the window says why.`;
  }
  if (!isNoticeShown(state)) {
    return `Version ${version} is available. Choose “Check for updates” to show the notice again.`;
  }
  const action = phase.name === 'available' ? 'Update and restart' : 'Try again';
  return `Version ${version} is available. Use “${action}” at the top of the window.`;
}

function checkResult(state: UpdateState, version: string): string | null {
  const { phase } = state;
  switch (phase.name) {
    case 'latest':
      return `You have the latest version (${version}).`;
    case 'check_failed':
      return phase.message;
    case 'available':
    case 'install_failed':
      return availableText(state);
    default:
      return null;
  }
}

export function UpdatesSection() {
  const { state, check } = useUpdates();
  const info = useAppInfo();
  const version = info.data?.version ?? '';
  const result = checkResult(state, version);
  return (
    <VStack gap={3}>
      <HStack gap={3} vAlign="center">
        <Text hasTabularNumbers>
          {info.isError ? info.error.message : `Installed version: ${version}`}
        </Text>
        <Button
          label="Check for updates"
          isLoading={state.phase.name === 'checking'}
          isDisabled={!canCheck(state)}
          onClick={() => void check()}
        />
      </HStack>
      {result !== null && <Text role="status">{result}</Text>}
    </VStack>
  );
}
