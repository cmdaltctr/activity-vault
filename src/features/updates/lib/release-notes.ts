// Parses curated or semantic-release Markdown release notes into structured plain-English
// sections for the What's New dialog and a one-line summary for the compact update banner.

export type ReleaseNoteKind = 'highlight' | 'details' | 'added' | 'changed' | 'fixed';

export interface ReleaseNoteSection {
  readonly kind: ReleaseNoteKind;
  readonly title: string;
  readonly paragraphs: readonly string[];
  readonly items: readonly string[];
}

interface MutableSection {
  kind: ReleaseNoteKind;
  title: string;
  paragraphs: string[];
  items: string[];
}

const MAX_BANNER_SUMMARY = 110;
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const VERSION_HEADING_RE = /^#{1,2}\s+\[?v?\d+\.\d+\.\d+/i;
const SECTION_HEADING_RE = /^#{2,3}\s+(.+)$/;
const BULLET_RE = /^[-*]\s+(.+)$/;
const COMMIT_REF_RE = /\s*\(\[[0-9a-f]{7,40}\](?:\([^)]+\))?\)(?=[.!?]?$)/i;
const MARKDOWN_LINK_RE = /\[([^\]]+)\]\([^)]+\)/g;
const INLINE_CODE_RE = /`([^`]+)`/g;
const BOLD_STAR_RE = /\*\*([^*]+)\*\*/g;

const HEADING_MAP: Readonly<Record<string, { kind: ReleaseNoteKind; title: string }>> = {
  highlights: { kind: 'highlight', title: 'HIGHLIGHTS' },
  details: { kind: 'details', title: 'DETAILS' },
  added: { kind: 'added', title: 'ADDED' },
  features: { kind: 'added', title: 'ADDED' },
  changed: { kind: 'changed', title: 'CHANGED' },
  'performance improvements': { kind: 'changed', title: 'CHANGED' },
  refactoring: { kind: 'changed', title: 'CHANGED' },
  reverts: { kind: 'changed', title: 'CHANGED' },
  fixed: { kind: 'fixed', title: 'FIXED' },
  'bug fixes': { kind: 'fixed', title: 'FIXED' },
};

function cleanInlineMarkdown(raw: string): string {
  const withoutCommit = raw.replace(COMMIT_REF_RE, '');
  const withoutLinks = withoutCommit.replace(MARKDOWN_LINK_RE, '$1');
  const plain = withoutLinks
    .replace(INLINE_CODE_RE, '$1')
    .replace(BOLD_STAR_RE, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length === 0) return '';
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}

function classifyHeading(rawHeading: string): { kind: ReleaseNoteKind; title: string } {
  const cleaned = cleanInlineMarkdown(rawHeading);
  return HEADING_MAP[cleaned.toLowerCase()] ?? { kind: 'highlight', title: cleaned.toUpperCase() };
}

function findOrCreateSection(
  sections: MutableSection[],
  heading: { kind: ReleaseNoteKind; title: string },
): MutableSection {
  const existing = sections.find((s) => s.title === heading.title);
  if (existing) return existing;
  const created: MutableSection = {
    kind: heading.kind,
    title: heading.title,
    paragraphs: [],
    items: [],
  };
  sections.push(created);
  return created;
}

function pushHighlight(sections: MutableSection[], text: string): MutableSection {
  const target = findOrCreateSection(sections, { kind: 'highlight', title: 'HIGHLIGHTS' });
  target.items.push(text);
  return target;
}

function applyNoteLine(
  line: string,
  sections: MutableSection[],
  current: MutableSection | null,
): MutableSection | null {
  if (line.length === 0 || VERSION_HEADING_RE.test(line)) return current;

  const headingMatch = SECTION_HEADING_RE.exec(line);
  if (headingMatch?.[1]) return findOrCreateSection(sections, classifyHeading(headingMatch[1]));

  const bulletMatch = BULLET_RE.exec(line);
  const text = cleanInlineMarkdown(bulletMatch?.[1] ?? line);
  if (text.length === 0) return current;

  if (current === null) return pushHighlight(sections, text);
  if (bulletMatch) current.items.push(text);
  else current.paragraphs.push(text);
  return current;
}

/** Parses raw release notes into clean sections with no Markdown syntax or commit hashes. */
export function parseReleaseNotes(notes: string | null | undefined): ReleaseNoteSection[] {
  if (!notes) return [];
  const stripped = notes.replace(HTML_COMMENT_RE, '');
  const sections: MutableSection[] = [];
  let current: MutableSection | null = null;
  for (const rawLine of stripped.split(/\r?\n/)) {
    current = applyNoteLine(rawLine.trim(), sections, current);
  }
  return sections.filter((s) => s.items.length > 0 || s.paragraphs.length > 0);
}

function plural(count: number, singular: string, pluralWord: string): string {
  return `${String(count)} ${count === 1 ? singular : pluralWord}`;
}

function joinList(parts: readonly string[]): string {
  const head = parts.slice(0, -1);
  const tail = parts[parts.length - 1];
  if (head.length === 0) return String(tail);
  return `${head.join(', ')} and ${String(tail)}`;
}

function countSummary(sections: readonly ReleaseNoteSection[]): string | null {
  const counts = { added: 0, changed: 0, fixed: 0 };
  for (const section of sections) {
    if (section.kind === 'added') counts.added += section.items.length;
    if (section.kind === 'changed') counts.changed += section.items.length;
    if (section.kind === 'fixed') counts.fixed += section.items.length;
  }
  const parts: string[] = [];
  if (counts.added > 0) parts.push(plural(counts.added, 'addition', 'additions'));
  if (counts.changed > 0) parts.push(plural(counts.changed, 'change', 'changes'));
  if (counts.fixed > 0) parts.push(plural(counts.fixed, 'fix', 'fixes'));
  return parts.length > 0 ? `${joinList(parts)}.` : null;
}

/** Returns one short plain-English line for the compact top update banner. */
export function bannerSummary(notes: string | null | undefined, currentVersion: string): string {
  const sections = parseReleaseNotes(notes);
  if (sections.length === 0) return `You have version ${currentVersion}.`;

  const highlight = sections.find((s) => s.kind === 'highlight');
  const firstHighlight = highlight?.items[0] ?? highlight?.paragraphs[0];
  if (firstHighlight && firstHighlight.length <= MAX_BANNER_SUMMARY) {
    return firstHighlight;
  }

  return countSummary(sections) ?? `You have version ${currentVersion}.`;
}
