// The Updates section of Settings (task 11.1, spec app-updates "Show the installed
// version"): the installed version, "Check for updates" and the result of the check. A
// found update shows in the notice at the top of the window.
import { Button } from '@astryxdesign/core/Button';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import { useAppInfo } from '../hooks/use-app-info';
import { useUpdates } from '../hooks/use-updates';
import { canCheck, type UpdatePhase } from '../lib/update-state';

function checkResult(phase: UpdatePhase, version: string): string | null {
  switch (phase.name) {
    case 'latest':
      return `You have the latest version (${version}).`;
    case 'check_failed':
      return phase.message;
    case 'available':
    case 'install_failed':
      return `Version ${phase.info.version} is available. Use “Update and restart” at the top of the window.`;
    default:
      return null;
  }
}

export function UpdatesSection() {
  const { state, check } = useUpdates();
  const info = useAppInfo();
  const version = info.data?.version ?? '';
  const result = checkResult(state.phase, version);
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
