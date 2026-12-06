// Vitest runs in Node, so the decoder tests read the synthetic fixtures with node:fs and
// switch the process time zone with node:process. The project has no @types/node (the app
// runs in a webview), so these declarations cover only what those tests use.
// App code must not import these modules: the webview has no Node.
declare module 'node:fs' {
  export function readFileSync(path: string): Uint8Array;
}

declare module 'node:process' {
  export const env: Record<string, string | undefined>;
}
