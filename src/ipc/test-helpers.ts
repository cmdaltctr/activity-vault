import { mockIPC } from '@tauri-apps/api/mocks';
import { expect } from 'vitest';

import type { ErrorPayload } from './bindings/ErrorPayload';
import { IpcError } from './invoke';

/**
 * Throws `value` as is. Tauri rejects a failed command with the plain serialised value, not
 * an `Error`; the mock `invoke` turns this throw into that rejection.
 */
export function throwValue(value: unknown): never {
  throw value;
}

/** One wrapper call and the command and arguments it must send. */
export type WrapperCase = [
  wrapper: string,
  call: () => Promise<unknown>,
  command: string,
  args: Record<string, unknown>,
];

/** Checks that `call` sends exactly `command` with `args` and returns the reply unchanged. */
export async function expectSends(
  call: () => Promise<unknown>,
  command: string,
  args: Record<string, unknown>,
): Promise<void> {
  const sent: [string, unknown][] = [];
  const reply = { reply: command };
  mockIPC((cmd, payload) => {
    sent.push([cmd, payload]);
    return reply;
  });
  await expect(call()).resolves.toBe(reply);
  expect(sent).toEqual([[command, args]]);
}

/** Checks that an error payload from Rust reaches the caller as an `IpcError`. */
export async function expectIpcError(
  call: () => Promise<unknown>,
  payload: ErrorPayload,
): Promise<void> {
  mockIPC(() => throwValue(payload));
  const error: unknown = await call().catch((e: unknown) => e);
  expect(error).toBeInstanceOf(IpcError);
  expect(error).toMatchObject(payload);
}
