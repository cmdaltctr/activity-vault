// Vitest runs in Node, so the quoting test runs the quoted path through a real shell. The
// project has no @types/node (the app runs in a webview), so this covers only what that
// test uses. App code must not import this module: the webview has no Node.
declare module 'node:child_process' {
  export function execFileSync(
    file: string,
    args: readonly string[],
    options: { encoding: 'utf8' },
  ): string;
}
