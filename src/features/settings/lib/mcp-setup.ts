// The setup text in the agent access section (task 10.4, spec agent-access "Connection
// instructions", docs/api/mcp.md "Transport"). The app path holds a space
// ("Activity Vault.app"), so the shell command quotes it and the JSON entry escapes it.
import type { AgentAccess } from '../../../ipc/bindings/AgentAccess';

/** The server name in Claude Code and Claude Desktop. */
const SERVER_NAME = 'activity-vault';

const LEVELS: readonly string[] = ['off', 'stats', 'stats_routes'] satisfies AgentAccess[];

/**
 * Quotes `value` for a POSIX shell (zsh, bash, sh). Inside single quotes nothing is
 * special, so each single quote in the value closes the quotes, adds an escaped quote and
 * opens them again.
 */
export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/**
 * The Terminal command that adds the app to Claude Code for every project. Everything
 * after `--` is the server command, so `--mcp` reaches the app, not `claude`.
 */
export function claudeCodeCommand(executablePath: string): string {
  return `claude mcp add --scope user --transport stdio ${SERVER_NAME} -- ${shellQuote(executablePath)} --mcp`;
}

/** The `mcpServers` entry for Claude Desktop, Antigravity, Cursor and standard stdio MCP clients. */
export function claudeDesktopEntry(executablePath: string): string {
  const entry = { mcpServers: { [SERVER_NAME]: { command: executablePath, args: ['--mcp'] } } };
  return JSON.stringify(entry, null, 2);
}

/** The `mcp` entry for OpenCode's `opencode.json` or `opencode.jsonc`. */
export function openCodeEntry(executablePath: string): string {
  const entry = {
    mcp: {
      [SERVER_NAME]: {
        type: 'local',
        command: [executablePath, '--mcp'],
        enabled: true,
      },
    },
  };
  return JSON.stringify(entry, null, 2);
}

/** True when `value` (from a radio input) is an access level. */
export function isAgentAccess(value: string): value is AgentAccess {
  return LEVELS.includes(value);
}
