// Local-only check on the owner's real watch backups (task 5.9, design D10, AGENTS.md
// sections 7 and 8). It is skipped unless ACTIVITY_VAULT_REAL_DATA_DIR is set, so CI and
// other Macs never read private data.
//
// The test decodes every activity file in the newest backup of each watch, checks the
// counts, and writes the normalised activities to a JSON file in the OS temp folder. The
// Rust test crates/vault-core/tests/real_data.rs then saves them twice and deletes the file.
// Messages hold counts only: never a path, file name, serial or position.
import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { env } from 'node:process';
import { describe, expect, test } from 'vitest';
import type { ParsedActivity } from '../../../ipc/bindings/ParsedActivity';
import { decode } from './decode';

// node-test.d.ts declares only what the fixture tests use; these are the extra calls here.
declare module 'node:fs' {
  export function readdirSync(path: string): string[];
  export function statSync(path: string): { isDirectory: () => boolean };
  export function rmSync(path: string, options: { force: boolean }): void;
  export function writeFileSync(path: string, data: string, options: { mode: number }): void;
}

/** Activity files per watch, from docs/research.md. The key is the backup folder prefix. */
const EXPECTED_COUNTS: Record<string, number> = { fenix3hr: 72, fenix5s: 197 };
/** Used only for a file without local time; every file in these backups has one. */
const HOME_ZONE = 'Europe/London';

const dataDir = env.ACTIVITY_VAULT_REAL_DATA_DIR;

interface BackupFile {
  watch: string;
  path: string;
}

/** One saved line of the JSON file. The Rust test reads the same field names. */
interface Entry {
  watch: string;
  sha256: string;
  /** The file's activities, one per session (a multisport file has several). */
  activities: ParsedActivity[];
}

const entries = (folder: string): string[] => readdirSync(folder).sort();
const isFolder = (path: string): boolean => statSync(path).isDirectory();
const findName = (folder: string, name: string): string | undefined =>
  entries(folder).find((entry) => entry.toUpperCase() === name);

/** `GARMIN/ACTIVITY` (any letter case) for a full-folder backup, else the date folder. */
function activityFolder(dateFolder: string): string {
  const garmin = findName(dateFolder, 'GARMIN');
  if (garmin === undefined) return dateFolder;
  const activity = findName(`${dateFolder}/${garmin}`, 'ACTIVITY');
  if (activity === undefined) throw new Error('A full-folder backup has no ACTIVITY folder.');
  return `${dateFolder}/${garmin}/${activity}`;
}

/** The `.fit` files of the newest dated backup of each watch (`backups/<watch>-<id>/<date>/`). */
function backupFiles(root: string): BackupFile[] {
  const backups = `${root}/backups`;
  return entries(backups)
    .filter((name) => isFolder(`${backups}/${name}`))
    .flatMap((name) => {
      const watchFolder = `${backups}/${name}`;
      const newest = entries(watchFolder)
        .filter((date) => isFolder(`${watchFolder}/${date}`))
        .at(-1);
      if (newest === undefined) return [];
      const folder = activityFolder(`${watchFolder}/${newest}`);
      const watch = name.split('-')[0] ?? name;
      return entries(folder)
        .filter((file) => file.toLowerCase().endsWith('.fit'))
        .map((file) => ({ watch, path: `${folder}/${file}` }));
    });
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The JSON file shared with the Rust test: a fixed name in the OS temp folder, derived from
 * the data folder so two data folders never share one file. Rust builds the same name from
 * `std::env::temp_dir()`, which also reads `TMPDIR`.
 */
async function sharedJsonPath(root: string): Promise<string> {
  const tmp = (env.TMPDIR ?? '/tmp').replace(/\/+$/, '');
  const tag = (await sha256Hex(new TextEncoder().encode(root))).slice(0, 16);
  return `${tmp}/activity-vault-real-data-${tag}.json`;
}

describe.skipIf(dataDir === undefined)('real watch backups (local only)', () => {
  test('decodes every activity of each watch and writes them for the Rust test', async () => {
    const root = dataDir ?? '';
    const saved: Entry[] = [];
    const counts: Record<string, number> = {};
    let notActivities = 0;
    for (const { watch, path } of backupFiles(root)) {
      const bytes = readFileSync(path);
      const result = decode(bytes, HOME_ZONE);
      if (result.kind !== 'activity') {
        notActivities += 1;
        continue;
      }
      counts[watch] = (counts[watch] ?? 0) + 1;
      saved.push({ watch, sha256: await sha256Hex(bytes), activities: result.activities });
    }
    expect(notActivities).toBe(0);
    expect(counts).toEqual(EXPECTED_COUNTS);

    const out = await sharedJsonPath(root);
    rmSync(out, { force: true }); // `mode` applies only when the file is created.
    writeFileSync(out, JSON.stringify({ files: saved }), { mode: 0o600 });
  }, 120_000);
});
