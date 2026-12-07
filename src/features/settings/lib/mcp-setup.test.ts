import { execFileSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';

import {
  claudeCodeCommand,
  claudeDesktopEntry,
  isAgentAccess,
  openCodeEntry,
  shellQuote,
} from './mcp-setup';

const APP = '/Applications/Activity Vault.app/Contents/MacOS/activity-vault';

/** What a POSIX shell makes of `quoted`: proves the quoting, not just its text. */
function throughShell(quoted: string): string {
  return execFileSync('/bin/sh', ['-c', `printf %s ${quoted}`], { encoding: 'utf8' });
}

describe('shellQuote (spec agent-access, "Copy setup": the space in "Activity Vault.app" works)', () => {
  test('wraps a path with spaces in single quotes', () => {
    expect(shellQuote(APP)).toBe(`'${APP}'`);
    expect(throughShell(shellQuote(APP))).toBe(APP);
  });

  test('a single quote in the path survives the shell', () => {
    const path = "/Volumes/Data/Jo's Apps/Activity Vault.app/Contents/MacOS/activity-vault";
    expect(shellQuote(path)).toBe(
      `'/Volumes/Data/Jo'\\''s Apps/Activity Vault.app/Contents/MacOS/activity-vault'`,
    );
    expect(throughShell(shellQuote(path))).toBe(path);
  });

  test('shell characters stay literal', () => {
    const path = '/tmp/a "b" $HOME `id` \\ ; & | * ? ~ !/activity-vault';
    expect(throughShell(shellQuote(path))).toBe(path);
  });
});

describe('claudeCodeCommand', () => {
  test('adds the app for all projects, with the quoted path and the --mcp flag', () => {
    expect(claudeCodeCommand(APP)).toBe(
      `claude mcp add --scope user --transport stdio activity-vault -- '${APP}' --mcp`,
    );
  });

  test('quotes a path with a single quote', () => {
    expect(claudeCodeCommand("/Apps/It's/activity-vault")).toBe(
      `claude mcp add --scope user --transport stdio activity-vault -- '/Apps/It'\\''s/activity-vault' --mcp`,
    );
  });
});

describe('claudeDesktopEntry', () => {
  test('is a JSON mcpServers entry with the real path and the --mcp flag', () => {
    expect(JSON.parse(claudeDesktopEntry(APP))).toEqual({
      mcpServers: { 'activity-vault': { command: APP, args: ['--mcp'] } },
    });
  });

  test('a path with quotes and backslashes stays exact in the JSON', () => {
    const path = '/Volumes/Data/Jo\'s "x" \\ Apps/activity-vault';
    const entry = JSON.parse(claudeDesktopEntry(path)) as {
      mcpServers: Record<string, { command: string }>;
    };
    expect(entry.mcpServers['activity-vault']?.command).toBe(path);
  });

  test('is indented for reading and pasting', () => {
    expect(claudeDesktopEntry(APP)).toContain('\n  "mcpServers": {\n');
  });
});

describe('openCodeEntry', () => {
  test('is an OpenCode local MCP entry with the executable path and --mcp', () => {
    expect(JSON.parse(openCodeEntry(APP))).toEqual({
      mcp: {
        'activity-vault': {
          type: 'local',
          command: [APP, '--mcp'],
          enabled: true,
        },
      },
    });
  });

  test('preserves quotes and backslashes cleanly in command array', () => {
    const path = '/Volumes/Data/Jo\'s "x" \\ Apps/activity-vault';
    const entry = JSON.parse(openCodeEntry(path)) as {
      mcp: Record<string, { command: string[] }>;
    };
    expect(entry.mcp['activity-vault']?.command).toEqual([path, '--mcp']);
  });
});

describe('isAgentAccess', () => {
  test.each(['off', 'stats', 'stats_routes'])('accepts %s', (value) => {
    expect(isAgentAccess(value)).toBe(true);
  });

  test.each(['', 'Off', 'routes', 'stats routes'])('refuses %j', (value) => {
    expect(isAgentAccess(value)).toBe(false);
  });
});
