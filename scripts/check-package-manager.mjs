// Refuses installs through any package manager but npm (TDR-018). The project has one lockfile,
// package-lock.json, and CI runs `npm ci`. A pnpm, yarn or bun install writes a second lockfile
// and a different node_modules layout, which breaks the format check and tool plugin lookup.
// Runs as the `preinstall` script, so it uses only Node built-ins.
import { pathToFileURL } from 'node:url';

/** Returns why this install must stop, or null when npm (or no package manager) runs it. */
export function packageManagerProblem(userAgent) {
  if (userAgent === undefined || userAgent === '') return null;
  const name = userAgent.split('/')[0];
  if (name === 'npm') return null;
  return `This project uses npm, not ${name}. Delete any ${name} lockfile and run \`npm ci\`.`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const problem = packageManagerProblem(process.env.npm_config_user_agent);
  if (problem !== null) {
    console.error(problem);
    process.exit(1);
  }
}
