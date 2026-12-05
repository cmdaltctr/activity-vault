#!/usr/bin/env node
// Fails when a source file is too long (AGENTS.md section 4).
// Counts raw lines in .rs, .ts and .tsx files that git tracks or would track.
// Limit: 500 lines, or 700 for test files. Generated bindings are skipped.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const SOURCE_LIMIT = 500;
const TEST_LIMIT = 700;
const SKIPPED_PREFIXES = ['src/ipc/bindings/'];

function listFiles() {
  const out = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  return [...new Set(out.split('\0').filter(Boolean))];
}

function isSource(path) {
  return /\.(rs|ts|tsx)$/.test(path);
}

function isTest(path) {
  if (/\.test\.tsx?$/.test(path) || /_tests\.rs$/.test(path)) return true;
  // Cross-module Rust tests live in a crate's tests/ folder.
  return /\.rs$/.test(path) && /(^|\/)tests\//.test(path);
}

function countLines(text) {
  if (text.length === 0) return 0;
  const newlines = text.split('\n').length - 1;
  return text.endsWith('\n') ? newlines : newlines + 1;
}

const files = listFiles()
  .filter(isSource)
  .filter((path) => !SKIPPED_PREFIXES.some((prefix) => path.startsWith(prefix)))
  .filter((path) => existsSync(path)); // a tracked file deleted in the working tree

const offenders = [];
for (const path of files) {
  const limit = isTest(path) ? TEST_LIMIT : SOURCE_LIMIT;
  const lines = countLines(readFileSync(path, 'utf8'));
  if (lines > limit) offenders.push({ path, lines, limit });
}

if (offenders.length > 0) {
  for (const { path, lines, limit } of offenders) {
    console.error(`${path}: ${lines} lines (limit ${limit})`);
  }
  console.error(`check-file-length: ${offenders.length} file(s) over the limit.`);
  process.exit(1);
}

console.log(`check-file-length: ${files.length} file(s) checked, all within the limit.`);
