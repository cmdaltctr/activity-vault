import { Button } from '@astryxdesign/core/Button';
import { VStack } from '@astryxdesign/core/VStack';

// Placeholder screen for the scaffold. The profile picker replaces it in task 7.1.
export function App() {
  return (
    <VStack gap={4} padding={6} hAlign="center">
      <Button label="Activity Vault" variant="primary" />
    </VStack>
  );
}
