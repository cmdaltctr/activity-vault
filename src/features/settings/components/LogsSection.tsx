// Settings Log tab (ADR-015): filterable, auto-refreshing diagnostic log viewer with
// Pause, Refresh, Copy visible records, Copy log path and Clear actions.
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Text } from '@astryxdesign/core/Text';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import type { LogEntry } from '../../../ipc/bindings/LogEntry';
import type { LogLevel } from '../../../ipc/bindings/LogLevel';
import { clearAppLogs, getAppLogs } from '../../../ipc/logs';

type LevelFilter = 'all' | 'warn' | 'error';

const POLL_MS = 2000;
const OPS_TARGETS = new Set(['import', 'rebuild', 'watch', 'icloud', 'mcp']);

const LEVEL_BUTTONS: readonly { id: LevelFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'warn', label: 'Warning' },
  { id: 'error', label: 'Error' },
];

const pad = (n: number): string => String(n).padStart(2, '0');

/** Formats Unix UTC seconds as compact local `MM-DD HH:MM:SS` for the log console. */
function formatLogTime(timestampUtc: number): string {
  const d = new Date(timestampUtc * 1000);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function levelBadgeVariant(level: LogLevel): 'blue' | 'warning' | 'error' {
  if (level === 'error') return 'error';
  if (level === 'warn') return 'warning';
  return 'blue';
}

function formatEntryLine(entry: LogEntry): string {
  const base = `${formatLogTime(entry.timestampUtc)} [${entry.level}] ${entry.target}: ${entry.message}`;
  return entry.fields === undefined || entry.fields === null ? base : `${base} ${entry.fields}`;
}

function copyText(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || typeof navigator.clipboard.writeText !== 'function') {
    return Promise.resolve(false);
  }
  return navigator.clipboard
    .writeText(text)
    .then(() => true)
    .catch(() => false);
}

function LogRow({ entry }: { entry: LogEntry }) {
  const details =
    entry.fields === undefined || entry.fields === null
      ? entry.message
      : `${entry.message} ${entry.fields}`;
  return (
    <HStack gap={2} vAlign="start">
      <Text type="supporting" color="secondary" hasTabularNumbers>
        {formatLogTime(entry.timestampUtc)}
      </Text>
      <Badge variant={levelBadgeVariant(entry.level)} label={entry.level} />
      <Text type="supporting" color="secondary">
        {entry.target}
      </Text>
      <Text type="supporting">{details}</Text>
    </HStack>
  );
}

function LogConsole({ entries, isLoading }: { entries: readonly LogEntry[]; isLoading: boolean }) {
  if (isLoading) return <Spinner label="Loading logs" />;
  return (
    <Card variant="muted" padding={3}>
      <VStack gap={1.5} height={320} isScrollable>
        {entries.length === 0 ? (
          <Text type="supporting" color="secondary">
            No log entries match the current filter.
          </Text>
        ) : (
          entries.map((entry, idx) => (
            <LogRow
              key={`${String(entry.timestampUtc)}-${entry.target}-${String(idx)}`}
              entry={entry}
            />
          ))
        )}
      </VStack>
    </Card>
  );
}

interface LogActionsProps {
  isPaused: boolean;
  copiedNotice: 'records' | 'path' | null;
  hasEntries: boolean;
  hasPath: boolean;
  onTogglePause: () => void;
  onRefresh: () => Promise<void>;
  onCopyVisible: () => Promise<void>;
  onCopyPath: () => Promise<void>;
  onClear: () => Promise<void>;
}

function LogActions({
  isPaused,
  copiedNotice,
  hasEntries,
  hasPath,
  onTogglePause,
  onRefresh,
  onCopyVisible,
  onCopyPath,
  onClear,
}: LogActionsProps) {
  return (
    <HStack gap={2} vAlign="center" wrap="wrap">
      <Button
        label={isPaused ? 'Resume' : 'Pause'}
        size="sm"
        variant="secondary"
        onClick={onTogglePause}
      />
      <Button label="Refresh" size="sm" variant="secondary" clickAction={onRefresh} />
      <Button
        label={copiedNotice === 'records' ? 'Copied records' : 'Copy visible records'}
        size="sm"
        variant="secondary"
        isDisabled={!hasEntries}
        clickAction={onCopyVisible}
      />
      <Button
        label={copiedNotice === 'path' ? 'Copied path' : 'Copy log path'}
        size="sm"
        variant="secondary"
        isDisabled={!hasPath}
        clickAction={onCopyPath}
      />
      <Button
        label="Clear"
        size="sm"
        variant="ghost"
        isDisabled={!hasEntries}
        clickAction={onClear}
      />
    </HStack>
  );
}

export function LogsSection() {
  const queryClient = useQueryClient();
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('all');
  const [opsOnly, setOpsOnly] = useState(false);
  const [isPaused, setPaused] = useState(false);
  const [copiedNotice, setCopiedNotice] = useState<'records' | 'path' | null>(null);

  const queryLevel: LogLevel | null = levelFilter === 'all' ? null : levelFilter;
  const query = useQuery({
    queryKey: ['app-logs', queryLevel],
    queryFn: () => getAppLogs(queryLevel, null, 200),
    refetchInterval: isPaused ? false : POLL_MS,
  });

  const visibleEntries = (query.data?.entries ?? []).filter(
    (entry) => !opsOnly || OPS_TARGETS.has(entry.target),
  );

  async function handleCopyVisible() {
    if (await copyText(visibleEntries.map(formatEntryLine).join('\n'))) setCopiedNotice('records');
  }

  async function handleCopyPath() {
    const path = query.data?.logPath;
    if (path !== undefined && (await copyText(path))) setCopiedNotice('path');
  }

  async function handleClear() {
    await clearAppLogs();
    setCopiedNotice(null);
    await queryClient.invalidateQueries({ queryKey: ['app-logs'] });
  }

  return (
    <VStack gap={3}>
      <HStack gap={2} vAlign="center" wrap="wrap">
        {LEVEL_BUTTONS.map((item) => (
          <Button
            key={item.id}
            label={item.label}
            size="sm"
            variant={levelFilter === item.id ? 'primary' : 'secondary'}
            onClick={() => {
              setLevelFilter(item.id);
              setCopiedNotice(null);
            }}
          />
        ))}
        <CheckboxInput
          label="Import & watch only"
          size="sm"
          value={opsOnly}
          onChange={setOpsOnly}
        />
      </HStack>

      <LogActions
        isPaused={isPaused}
        copiedNotice={copiedNotice}
        hasEntries={visibleEntries.length > 0}
        hasPath={query.data !== undefined}
        onTogglePause={() => {
          setPaused((current) => !current);
        }}
        onRefresh={async () => {
          await query.refetch();
        }}
        onCopyVisible={handleCopyVisible}
        onCopyPath={handleCopyPath}
        onClear={handleClear}
      />

      {query.data !== undefined && (
        <Text type="supporting" color="secondary">
          {query.data.logPath}
        </Text>
      )}

      {query.error !== null && (
        <Banner
          status="error"
          title="Could not read diagnostic logs"
          description={query.error.message}
        />
      )}

      <LogConsole entries={visibleEntries} isLoading={query.isLoading} />
    </VStack>
  );
}
