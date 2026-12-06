import { invoke, type InvokeArgs } from '@tauri-apps/api/core';

import type { ErrorPayload } from './bindings/ErrorPayload';

/** `kind` when a rejection is not an `ErrorPayload` (for example, Tauri refused the arguments). */
export const INTERNAL_KIND = 'internal';

/** Same text as the Rust `internal` error. The raw rejection is not shown: it can echo input. */
const INTERNAL_MESSAGE =
  'Something went wrong inside Activity Vault. Try again, and restart the app if it keeps happening.';

/** A failed command. The UI matches on `kind`, never on `message`. */
export class IpcError extends Error {
  readonly kind: string;

  constructor(payload: ErrorPayload) {
    super(payload.message);
    this.name = 'IpcError';
    this.kind = payload.kind;
  }
}

function isErrorPayload(value: unknown): value is ErrorPayload {
  if (typeof value !== 'object' || value === null) return false;
  const { kind, message } = value as Record<string, unknown>;
  return typeof kind === 'string' && typeof message === 'string';
}

/**
 * Calls a Tauri command. A rejection always becomes an `IpcError`, so callers handle one
 * error type.
 */
export async function invokeTyped<T>(command: string, args?: InvokeArgs): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (reason: unknown) {
    const payload = isErrorPayload(reason)
      ? reason
      : { kind: INTERNAL_KIND, message: INTERNAL_MESSAGE };
    throw new IpcError(payload);
  }
}
