#!/usr/bin/env node
// Sets the app version in every file that holds it (design D12).
// Usage: node scripts/bump-version.mjs X.Y.Z
//
// The release job runs this in its CI checkout only; the repo keeps 0.0.0.
// Each edit changes one exact line and keeps the rest of the file as it is.
// If an expected line is missing, nothing is written and the script fails.
import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const CARGO_PACKAGES = ['vault-core', 'activity-vault'];

function fail(message) {
  console.error(`bump-version: ${message}`);
  process.exit(1);
}

// Replaces the version in the only line that matches `re` inside `text`.
// `re` must capture the text before the version (group 1) and after it (group 2).
function replaceOnce(text, re, version, what) {
  const global = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  const count = [...text.matchAll(global)].length;
  if (count !== 1) fail(`${what}: expected 1 version line, found ${count}`);
  return text.replace(re, (_match, before, after) => `${before}${version}${after}`);
}

// A top-level JSON key is indented by exactly two spaces in these files.
const TOP_LEVEL_JSON_VERSION = /^( {2}"version": ")[^"]*(",?)$/m;

function bumpPackageJson(text, version) {
  return replaceOnce(text, TOP_LEVEL_JSON_VERSION, version, 'package.json');
}

function bumpPackageLock(text, version) {
  let result = replaceOnce(text, TOP_LEVEL_JSON_VERSION, version, 'package-lock.json (top level)');
  const start = result.indexOf('\n    "": {\n');
  if (start < 0) fail('package-lock.json: packages[""] not found');
  const end = result.indexOf('\n    }', start + 1);
  if (end < 0) fail('package-lock.json: end of packages[""] not found');
  const block = replaceOnce(
    result.slice(start, end),
    /^( {6}"version": ")[^"]*(",?)$/m,
    version,
    'package-lock.json (packages[""])',
  );
  result = result.slice(0, start) + block + result.slice(end);
  return result;
}

function bumpCargoToml(text, version) {
  const lines = text.split('\n');
  const headers = lines.flatMap((line, index) =>
    line.trim() === '[workspace.package]' ? [index] : [],
  );
  if (headers.length !== 1)
    fail(`Cargo.toml: expected 1 [workspace.package] section, found ${headers.length}`);
  const start = headers[0] + 1;
  const next = lines.findIndex((line, index) => index >= start && line.startsWith('['));
  const end = next < 0 ? lines.length : next;
  const section = replaceOnce(
    lines.slice(start, end).join('\n'),
    /^(version = ")[^"]*(")$/m,
    version,
    'Cargo.toml [workspace.package]',
  );
  return [...lines.slice(0, start), section, ...lines.slice(end)].join('\n');
}

function bumpCargoLock(text, version) {
  let result = text;
  for (const name of CARGO_PACKAGES) {
    const re = new RegExp(
      String.raw`^(\[\[package\]\]\nname = "${name}"\nversion = ")[^"]*(")$`,
      'm',
    );
    result = replaceOnce(result, re, version, `Cargo.lock package ${name}`);
  }
  return result;
}

function bumpTauriConf(text, version) {
  return replaceOnce(text, TOP_LEVEL_JSON_VERSION, version, 'src-tauri/tauri.conf.json');
}

// Write .tmp, fsync, rename (AGENTS.md section 5).
function writeAtomic(path, text) {
  const tmp = `${path}.tmp`;
  const fd = openSync(tmp, 'w');
  try {
    writeFileSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
}

function main() {
  const version = process.argv[2];
  if (process.argv.length !== 3 || !SEMVER.test(version ?? '')) {
    fail("usage: node scripts/bump-version.mjs X.Y.Z (plain semver, no 'v' prefix)");
  }

  const targets = [
    { file: 'package.json', bump: bumpPackageJson, required: true },
    { file: 'package-lock.json', bump: bumpPackageLock, required: false },
    { file: 'Cargo.toml', bump: bumpCargoToml, required: true },
    { file: 'Cargo.lock', bump: bumpCargoLock, required: true },
    { file: 'src-tauri/tauri.conf.json', bump: bumpTauriConf, required: true },
  ];

  // Compute every edit first, so a failure leaves all files untouched.
  const edits = [];
  for (const { file, bump, required } of targets) {
    const path = join(ROOT, file);
    if (!existsSync(path)) {
      if (required) fail(`${file} not found`);
      continue;
    }
    edits.push({ file, path, text: bump(readFileSync(path, 'utf8'), version) });
  }

  for (const { path, text } of edits) writeAtomic(path, text);
  console.log(`bump-version: set ${version} in ${edits.map((edit) => edit.file).join(', ')}`);
}

main();
