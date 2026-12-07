#!/usr/bin/env node
// Resolves plain-English release notes for GitHub Releases and updater latest.json.
// Priority: exact ## <version> in RELEASE_NOTES.md -> ## Unreleased (when changed since
// the last tag) -> cleaned semantic-release fallback -> "Activity Vault v<version>".
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const COMMENT_BLOCK = /<!--[\s\S]*?-->/g;
const SECTION_SPLIT = /^##\s+(.+)$/gm;
const FALLBACK_HEADINGS = {
  features: 'Added',
  added: 'Added',
  'bug fixes': 'Fixed',
  fixed: 'Fixed',
  'performance improvements': 'Changed',
  refactoring: 'Changed',
  reverts: 'Changed',
  changed: 'Changed',
};

function stripComments(text) {
  return text.replace(COMMENT_BLOCK, '').trim();
}

function parseTopSections(markdown) {
  const sections = new Map();
  const matches = [...markdown.matchAll(SECTION_SPLIT)];
  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i];
    const title = match[1].trim().replace(/^v/i, '').toLowerCase();
    const start = match.index + match[0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : markdown.length;
    const body = stripComments(markdown.slice(start, end));
    if (body.length > 0 && !sections.has(title)) {
      sections.set(title, body);
    }
  }
  return sections;
}

function cleanCommitLine(line) {
  const trimmed = line
    .replace(/^\s*[-*]\s+/, '')
    .replace(/\s*\(\[[0-9a-f]{7,40}\](?:\([^)]+\))?\)(?=[.!?]?\s*$)/i, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (trimmed.length === 0) return '';
  return trimmed[0].toUpperCase() + trimmed.slice(1);
}

function addBucketItem(buckets, bucket, item) {
  const existing = buckets.get(bucket);
  if (existing) {
    existing.push(item);
    return;
  }
  buckets.set(bucket, [item]);
}

function applyFallbackLine(line, buckets, currentBucket) {
  if (line.length === 0 || /^#{1,2}\s+\[?v?\d+\.\d+\.\d+/i.test(line)) return currentBucket;

  const heading = /^###\s+(.+)$/.exec(line);
  if (heading) {
    const label = heading[1].trim();
    const bucket = FALLBACK_HEADINGS[label.toLowerCase()] ?? label;
    if (!buckets.has(bucket)) buckets.set(bucket, []);
    return bucket;
  }

  if (!/^[-*]\s+/.test(line)) return currentBucket;
  const cleaned = cleanCommitLine(line);
  if (cleaned.length > 0) addBucketItem(buckets, currentBucket ?? 'Changed', cleaned);
  return currentBucket;
}

/** Converts semantic-release commit notes into clean Added / Changed / Fixed Markdown. */
export function cleanFallbackNotes(rawNotes) {
  if (!rawNotes) return '';
  const buckets = new Map();
  let currentBucket = null;

  for (const rawLine of stripComments(rawNotes).split(/\r?\n/)) {
    currentBucket = applyFallbackLine(rawLine.trim(), buckets, currentBucket);
  }

  return [...buckets.entries()]
    .filter(([, items]) => items.length > 0)
    .map(([heading, items]) => `### ${heading}\n${items.map((item) => `- ${item}`).join('\n')}`)
    .join('\n\n');
}

/** Picks curated notes from RELEASE_NOTES.md or falls back to cleaned commit notes. */
export function resolveReleaseNotes({
  version,
  releaseNotesFile,
  fallbackNotes = '',
  releaseNotesChangedSinceLastTag = false,
}) {
  const sections = releaseNotesFile ? parseTopSections(releaseNotesFile) : new Map();
  const normalizedVersion = version.replace(/^v/i, '').toLowerCase();

  const exact = sections.get(normalizedVersion);
  if (exact) return exact;

  if (releaseNotesChangedSinceLastTag) {
    const unreleased = sections.get('unreleased');
    if (unreleased) return unreleased;
  }

  const cleanedFallback = cleanFallbackNotes(fallbackNotes);
  return cleanedFallback.length > 0 ? cleanedFallback : `Activity Vault v${normalizedVersion}`;
}

function didNotesChangeSince(lastTag, notesPath) {
  if (!existsSync(notesPath)) return false;
  if (!lastTag) return true;
  try {
    const output = execFileSync(
      'git',
      ['log', `${lastTag}..HEAD`, '--format=%H', '--', notesPath],
      {
        encoding: 'utf8',
      },
    ).trim();
    return output.length > 0;
  } catch {
    return false;
  }
}

function readArg(args, flag) {
  const index = args.indexOf(flag);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : '';
}

function runCli() {
  const args = process.argv.slice(2);
  const version = readArg(args, '--version');
  if (!version) {
    console.error(
      'Usage: node scripts/resolve-release-notes.mjs --version X.Y.Z [--last-tag vA.B.C] [--fallback-file path]',
    );
    process.exit(2);
  }
  const notesPath = readArg(args, '--notes-file') || 'RELEASE_NOTES.md';
  const lastTag = readArg(args, '--last-tag');
  const fallbackFile = readArg(args, '--fallback-file');

  const releaseNotesFile = existsSync(notesPath) ? readFileSync(notesPath, 'utf8') : null;
  const fallbackNotes =
    fallbackFile && existsSync(fallbackFile) ? readFileSync(fallbackFile, 'utf8') : '';
  const changed = didNotesChangeSince(lastTag, notesPath);

  process.stdout.write(
    resolveReleaseNotes({
      version,
      releaseNotesFile,
      fallbackNotes,
      releaseNotesChangedSinceLastTag: changed,
    }),
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runCli();
}
