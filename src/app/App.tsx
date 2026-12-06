// The app root: one TanStack Query client for the whole app (design D7), then the picker
// while no profile is open, or the open profile's shell.
import { AppShell } from '@astryxdesign/core/AppShell';
import { Theme } from '@astryxdesign/core/theme';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { defaultThemeSlug, themes } from '../astryx-themes';
import { ProfilePicker } from '../features/profiles/components/ProfilePicker';
import { SchemaMismatchDialog } from '../features/settings/components/SchemaMismatchDialog';
import { UpdateNotice } from '../features/updates/components/UpdateNotice';
import { UpdatesProvider } from '../features/updates/components/UpdatesProvider';
import { useThemeMode } from '../shared/lib/use-appearance';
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
        // The launch update check comes before any profile is open (spec app-updates).
        <AppShell variant="surface" banner={<UpdateNotice />}>
          <ProfilePicker isOpening={app.isOpening} notice={app.notice} onOpen={app.open} />
        </AppShell>
      )}
      {app.mismatch && (
        <SchemaMismatchDialog
          profile={app.mismatch}
          onClose={app.dismissMismatch}
          // Rust has the rebuilt profile open; opening it again is harmless and reuses the
          // normal open path (view, notice and mismatch state).
          onRebuilt={(profile) => {
            app.open(profile);
          }}
        />
      )}
    </>
  );
}

export function App() {
  const [mode] = useThemeMode();
  return (
    <Theme theme={themes[defaultThemeSlug]} mode={mode}>
      <QueryClientProvider client={queryClient}>
        <UpdatesProvider>
          <Root />
        </UpdatesProvider>
      </QueryClientProvider>
    </Theme>
  );
}
