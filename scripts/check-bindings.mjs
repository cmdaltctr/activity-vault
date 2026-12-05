#!/usr/bin/env node
// Fails when the committed TypeScript bindings in src/ipc/bindings/ are out of date (AGENTS.md section 4).
// It runs the ts-rs export tests into a temporary folder and compares the result file by file
// with the committed folder. A missing committed folder counts as empty.
// Fix drift with `npm run gen:types`, then commit the bindings.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

const COMMITTED_DIR = 'src/ipc/bindings';

// Relative paths of all files under dir, sorted. A missing folder gives an empty list.
function listFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .sort();
}

function generate(outDir) {
  // ts-rs reads TS_RS_EXPORT_DIR when the export tests run, so no rebuild is needed.
  const result = spawnSync('cargo', ['test', '--workspace', '--quiet', 'export_bindings'], {
    env: { ...process.env, TS_RS_EXPORT_DIR: outDir },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('the ts-rs export tests failed');
}

function compare(freshDir) {
  const fresh = new Set(listFiles(freshDir));
  const committed = new Set(listFiles(COMMITTED_DIR));
  const problems = [];
  for (const path of fresh) {
    if (!committed.has(path)) {
      problems.push(`${COMMITTED_DIR}/${path}: missing (not generated yet)`);
    } else if (
      !readFileSync(join(freshDir, path)).equals(readFileSync(join(COMMITTED_DIR, path)))
    ) {
      problems.push(`${COMMITTED_DIR}/${path}: out of date`);
    }
  }
  for (const path of committed) {
    if (!fresh.has(path)) problems.push(`${COMMITTED_DIR}/${path}: stale (no Rust type makes it)`);
  }
  return { problems, count: fresh.size };
}

const freshDir = mkdtempSync(join(tmpdir(), 'activity-vault-bindings-'));
try {
  generate(freshDir);
  const { problems, count } = compare(freshDir);
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem);
    console.error(
      `check-bindings: ${problems.length} file(s) differ. Run \`npm run gen:types\` and commit the result.`,
    );
    process.exitCode = 1;
  } else {
    console.log(`check-bindings: ${count} binding file(s) checked, all up to date.`);
  }
} catch (error) {
  console.error(`check-bindings: ${error.message}`);
  process.exitCode = 1;
} finally {
  rmSync(freshDir, { recursive: true, force: true });
}
