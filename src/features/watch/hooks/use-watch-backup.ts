// Hook managing snapshot queries, auto-backup toggle, manual snapshot and verification.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { SnapshotExportOutcome } from '../../../ipc/bindings/SnapshotExportOutcome';
import type { SnapshotSummary } from '../../../ipc/bindings/SnapshotSummary';
import type { SnapshotVerification } from '../../../ipc/bindings/SnapshotVerification';
import type { WatchProgress } from '../../../ipc/bindings/WatchProgress';
import { IpcError } from '../../../ipc/invoke';
import {
  deleteWatchSnapshot,
  exportWatchSnapshot,
  listWatchSnapshots,
  setWatchAutoBackup,
  takeWatchSnapshot,
  verifyWatchSnapshot,
} from '../../../ipc/watch-ops';

export function useWatchBackupCard(
  profileId: string,
  unitId: number,
  onProfileChanged: (profile: Profile) => void,
) {
  const queryClient = useQueryClient();
  const [taking, setTaking] = useState(false);
  const [backupProgress, setBackupProgress] = useState<WatchProgress | null>(null);
  const [toggling, setToggling] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [verification, setVerification] = useState<SnapshotVerification | null>(null);
  const [exported, setExported] = useState<SnapshotExportOutcome | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<SnapshotSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SnapshotSummary | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const snapshotsKey = ['profile', profileId, 'watch-snapshots', unitId];
  const snapshots = useQuery({
    queryKey: snapshotsKey,
    queryFn: () => listWatchSnapshots(unitId),
  });

  async function toggleAutoBackup(enabled: boolean) {
    setProblem(null);
    setToggling(true);
    try {
      onProfileChanged(await setWatchAutoBackup(profileId, unitId, enabled));
    } catch (err: unknown) {
      setProblem(err instanceof IpcError ? err.message : 'Could not save auto-backup setting.');
    } finally {
      setToggling(false);
    }
  }

  async function takeNow() {
    setProblem(null);
    setTaking(true);
    setBackupProgress(null);
    try {
      await takeWatchSnapshot(unitId, (progress) => {
        setBackupProgress(progress);
      });
      await queryClient.invalidateQueries({ queryKey: snapshotsKey });
    } catch (err: unknown) {
      setProblem(err instanceof IpcError ? err.message : 'Watch backup failed.');
    } finally {
      setTaking(false);
      setBackupProgress(null);
    }
  }

  async function verify(snapshotId: string) {
    setProblem(null);
    setVerifyingId(snapshotId);
    try {
      setVerification(await verifyWatchSnapshot(unitId, snapshotId));
      await queryClient.invalidateQueries({ queryKey: snapshotsKey });
    } catch (err: unknown) {
      setProblem(err instanceof IpcError ? err.message : 'Verification failed.');
    } finally {
      setVerifyingId(null);
    }
  }

  async function download(snapshotId: string) {
    setProblem(null);
    setDownloadingId(snapshotId);
    try {
      const outcome = await exportWatchSnapshot(unitId, snapshotId);
      if (outcome !== null) setExported(outcome);
    } catch (err: unknown) {
      setProblem(err instanceof IpcError ? err.message : 'Could not save snapshot zip.');
    } finally {
      setDownloadingId(null);
    }
  }

  async function remove(snapshotId: string) {
    setProblem(null);
    setDeletingId(snapshotId);
    try {
      await deleteWatchSnapshot(unitId, snapshotId);
      setDeleteTarget(null);
      if (verification?.snapshotId === snapshotId) setVerification(null);
      await queryClient.invalidateQueries({ queryKey: snapshotsKey });
    } catch (err: unknown) {
      setDeleteTarget(null);
      setProblem(err instanceof IpcError ? err.message : 'Could not delete watch backup.');
    } finally {
      setDeletingId(null);
    }
  }

  return {
    snapshots,
    taking,
    backupProgress,
    toggling,
    verifyingId,
    downloadingId,
    deletingId,
    verification,
    dismissVerification: () => {
      setVerification(null);
    },
    exported,
    dismissExported: () => {
      setExported(null);
    },
    restoreTarget,
    setRestoreTarget,
    deleteTarget,
    setDeleteTarget,
    problem,
    toggleAutoBackup,
    takeNow,
    verify,
    download,
    remove,
  };
}
