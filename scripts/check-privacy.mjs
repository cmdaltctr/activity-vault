#!/usr/bin/env node
// Privacy check for a public repo (AGENTS.md sections 7 and 12).
//
// Usage:
//   node scripts/check-privacy.mjs            scan files git tracks or would track
//   node scripts/check-privacy.mjs --history  scan every blob reachable from any ref
//
// It flags:
//   - home folder paths (macOS, Linux and Windows style)
//   - email addresses
//   - any value listed in the git-ignored .privacy-deny file (case-insensitive).
//     LICENSE is exempt from this rule only, because it holds the owner's name.
//   - .fit files outside fixtures/fit/, and .db or .sqlite files
//
// Findings never print the matched text: CI logs are public, and the match is the private part.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readlinkSync } from 'node:fs';

const DENY_FILE = '.privacy-deny';
const DENY_EXEMPT = new Set(['LICENSE']);
const FIXTURE_DIR = 'fixtures/fit/';

// A name segment cannot start with "<" or "$", so placeholders such as
// "/Users/<name>/" or "/home/$USER/" can describe the pattern in docs.
const NAME = String.raw`[^\s/\\<>$"'\x60*{}()\[\]]+`;
const TEXT_RULES = [
  { label: 'home folder path', re: new RegExp(String.raw`/(?:Users|home)/${NAME}/`) },
  { label: 'home folder path', re: new RegExp(String.raw`[A-Za-z]:\\{1,2}Users\\{1,2}${NAME}\\`) },
  // The top-level domain must be letters, so npm specifiers like "pkg@1.2.3" do not match.
  // "@2x." is skipped, so Retina icon names like "128x128@2x.png" do not match.
  {
    label: 'email address',
    re: /[A-Za-z0-9._%+-]+@(?!\d+x\.)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/,
  },
];

function git(args, input) {
  return execFileSync('git', args, { input, maxBuffer: 1024 * 1024 * 1024 });
}

function loadDenyList() {
  if (!existsSync(DENY_FILE)) {
    console.log(
      `check-privacy: notice: ${DENY_FILE} not found, so the deny-list check is skipped.`,
    );
    return [];
  }
  return readFileSync(DENY_FILE, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((value) => value.toLowerCase());
}

function pathFindings(path) {
  const lower = path.toLowerCase();
  if (lower.endsWith('.fit') && !path.startsWith(FIXTURE_DIR)) {
    return ['FIT file outside fixtures/fit/ (real activity data must not be committed)'];
  }
  if (/\.(db|sqlite3?)$/.test(lower)) return ['database file (must not be committed)'];
  return [];
}

// Returns the 1-based numbers of the deny entries that occur in the text.
function denyMatches(text, denyList) {
  const lower = text.toLowerCase();
  const hits = [];
  denyList.forEach((value, index) => {
    if (lower.includes(value)) hits.push(index + 1);
  });
  return hits;
}

function contentFindings(path, buffer, denyList) {
  if (buffer.includes(0)) return []; // binary file
  const checkDeny = !DENY_EXEMPT.has(path);
  const findings = [];
  const lines = buffer.toString('utf8').split('\n');
  lines.forEach((line, index) => {
    const where = `${path}:${index + 1}`;
    const labels = new Set(
      TEXT_RULES.filter((rule) => rule.re.test(line)).map((rule) => rule.label),
    );
    for (const label of labels) findings.push(`${where}: ${label}`);
    if (!checkDeny) return;
    for (const n of denyMatches(line, denyList)) {
      findings.push(`${where}: matches a ${DENY_FILE} entry (#${n})`);
    }
  });
  return findings;
}

// A file name can hold a private value (for example a backup folder named after a serial).
// The name is then the private part, so it is reported by its position in the list only.
function nameFindings(label, path, denyList) {
  return denyMatches(path, denyList).map(
    (n) => `${label}: file name matches a ${DENY_FILE} entry (#${n})`,
  );
}

function isSymlink(path) {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

// Git stores a symlink as its target path, so scan that text (it may hold a home path).
function workingTreeContent(path) {
  if (isSymlink(path)) return Buffer.from(readlinkSync(path), 'utf8');
  return readFileSync(path);
}

function scanWorkingTree(denyList) {
  const out = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard']).toString(
    'utf8',
  );
  const paths = [...new Set(out.split('\0').filter(Boolean))];
  const findings = [];
  paths.forEach((path, index) => {
    const nameHits = nameFindings(
      `file #${index + 1} of 'git ls-files --cached --others --exclude-standard'`,
      path,
      denyList,
    );
    if (nameHits.length > 0) {
      findings.push(...nameHits);
      return;
    }
    findings.push(...pathFindings(path).map((message) => `${path}: ${message}`));
    if (!existsSync(path) && !isSymlink(path)) return; // deleted in the working tree
    findings.push(...contentFindings(path, workingTreeContent(path), denyList));
  });
  return { findings, scanned: paths.length, unit: 'file(s)' };
}

function reachableBlobs() {
  const out = git(['rev-list', '--objects', '--all', '--filter=object:type=blob']).toString('utf8');
  const blobs = new Map();
  for (const line of out.split('\n')) {
    const space = line.indexOf(' ');
    if (space < 0) continue; // a commit line, or the empty last line
    const sha = line.slice(0, space);
    if (!blobs.has(sha)) blobs.set(sha, line.slice(space + 1));
  }
  return blobs;
}

// Reads all blobs with one `git cat-file --batch` call.
function readBlobs(shas) {
  const out = git(['cat-file', '--batch'], `${shas.join('\n')}\n`);
  const contents = new Map();
  let offset = 0;
  while (offset < out.length) {
    const headerEnd = out.indexOf(0x0a, offset);
    const [sha, type, size] = out.subarray(offset, headerEnd).toString('utf8').split(' ');
    if (type !== 'blob') throw new Error(`git cat-file: unexpected object ${sha} (${type})`);
    const start = headerEnd + 1;
    const end = start + Number(size);
    contents.set(sha, out.subarray(start, end));
    offset = end + 1; // skip the newline after each object
  }
  return contents;
}

function scanHistory(denyList) {
  const blobs = reachableBlobs();
  const contents = readBlobs([...blobs.keys()]);
  const findings = [];
  for (const [sha, path] of blobs) {
    const id = `blob ${sha.slice(0, 12)}`;
    const nameHits = nameFindings(id, path, denyList);
    if (nameHits.length > 0) {
      findings.push(...nameHits);
      continue;
    }
    findings.push(...pathFindings(path).map((message) => `${id} ${path}: ${message}`));
    const blob = contents.get(sha);
    if (blob) findings.push(...contentFindings(path, blob, denyList).map((f) => `${id} ${f}`));
  }
  return { findings, scanned: blobs.size, unit: 'blob(s) in the history' };
}

function main() {
  const args = process.argv.slice(2);
  const history = args.includes('--history');
  if (args.some((arg) => arg !== '--history')) {
    console.error('Usage: node scripts/check-privacy.mjs [--history]');
    process.exit(2);
  }

  const denyList = loadDenyList();
  const { findings, scanned, unit } = history ? scanHistory(denyList) : scanWorkingTree(denyList);

  if (findings.length > 0) {
    for (const finding of findings) console.error(finding);
    console.error(
      `check-privacy: ${findings.length} finding(s). Remove the private data before you commit.`,
    );
    process.exit(1);
  }
  console.log(`check-privacy: ${scanned} ${unit} checked, nothing private found.`);
}

main();
