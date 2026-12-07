// Hook managing iCloud Drive availability, enable/auto-sync toggles and explicit sync runs (ADR-016).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import type { IcloudSyncOutcome } from '../../../ipc/bindings/IcloudSyncOutcome';
import {
  icloudSyncStatus,
  openIcloudBackupFolder,
  setIcloudSyncSettings,
  syncIcloudBackup,
} from '../../../ipc/icloud';
import { IpcError } from '../../../ipc/invoke';

export function useIcloudSync() {
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [outcome, setOutcome] = useState<IcloudSyncOutcome | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const status = useQuery({
    queryKey: ['icloud-status'],
    queryFn: icloudSyncStatus,
  });

  async function updateSettings(enabled: boolean, autoSync: boolean) {
    setErrorText(null);
    setSaving(true);
    try {
      const next = await setIcloudSyncSettings(enabled, autoSync);
      queryClient.setQueryData(['icloud-status'], next);
      await queryClient.invalidateQueries({ queryKey: ['icloud-status'] });
    } catch (err: unknown) {
      setErrorText(err instanceof IpcError ? err.message : 'Could not save iCloud Drive settings.');
    } finally {
      setSaving(false);
    }
  }

  async function syncNow() {
    setErrorText(null);
    setSyncing(true);
    try {
      const next = await syncIcloudBackup();
      setOutcome(next);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['icloud-status'] }),
        queryClient.invalidateQueries({ queryKey: ['profiles'] }),
      ]);
    } catch (err: unknown) {
      setErrorText(err instanceof IpcError ? err.message : 'iCloud Drive sync failed.');
    } finally {
      setSyncing(false);
    }
  }

  async function openFolder() {
    setErrorText(null);
    try {
      await openIcloudBackupFolder();
    } catch (err: unknown) {
      setErrorText(
        err instanceof IpcError ? err.message : 'Could not open iCloud Drive in Finder.',
      );
    }
  }

  return {
    status,
    saving,
    syncing,
    outcome,
    dismissOutcome: () => {
      setOutcome(null);
    },
    errorText,
    updateSettings,
    syncNow,
    openFolder,
  };
}
