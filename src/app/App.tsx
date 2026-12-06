// The app root: one TanStack Query client for the whole app (design D7), then the picker
// while no profile is open, or the open profile's shell.
import { AppShell } from '@astryxdesign/core/AppShell';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { ProfilePicker } from '../features/profiles/components/ProfilePicker';
import { SchemaMismatchDialog } from '../features/settings/components/SchemaMismatchDialog';
import { ProfileShell } from './ProfileShell';
import { useAppState } from './use-app-state';

// A failed command fails the same way again (local IPC, no network), so a retry would only
// delay the error message.
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

function Root() {
  const app = useAppState();
  return (
    <>
      {app.profile ? (
        <ProfileShell app={app} profile={app.profile} />
      ) : (
        <AppShell>
          <ProfilePicker isOpening={app.isOpening} notice={app.notice} onOpen={app.open} />
        </AppShell>
      )}
      {app.mismatch && (
        <SchemaMismatchDialog profile={app.mismatch} onClose={app.dismissMismatch} />
      )}
    </>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Root />
    </QueryClientProvider>
  );
}
