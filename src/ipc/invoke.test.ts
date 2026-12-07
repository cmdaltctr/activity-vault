import { mockIPC } from '@tauri-apps/api/mocks';
import { describe, expect, it } from 'vitest';

import { INTERNAL_KIND, IpcError, invokeTyped } from './invoke';
import { throwValue } from './test-helpers';

describe('invokeTyped', () => {
  it('sends the command and arguments and returns the result', async () => {
    const calls: [string, unknown][] = [];
    mockIPC((cmd, payload) => {
      calls.push([cmd, payload]);
      return 42;
    });
    await expect(invokeTyped<number>('answer', { question: 'q' })).resolves.toBe(42);
    expect(calls).toEqual([['answer', { question: 'q' }]]);
  });

  it('turns an error payload into an IpcError with its kind and message', async () => {
    mockIPC(() => throwValue({ kind: 'not_found', message: 'This profile does not exist.' }));
    const error: unknown = await invokeTyped('open_profile').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IpcError);
    expect(error).toMatchObject({ kind: 'not_found', message: 'This profile does not exist.' });
  });

  // Tauri rejects bad arguments with a plain string that can echo the input, so its text is dropped.
  it.each([
    ['a plain string', 'invalid args `name`: invalid type: string "Alex"'],
    ['null', null],
    ['an object without a message', { kind: 'io' }],
    ['an object without a kind', { message: 'm' }],
    ['a kind that is not text', { kind: 3, message: 'm' }],
    ['a message that is not text', { kind: 'io', message: 3 }],
  ])('treats %s as an internal error with a plain message', async (_label, reason) => {
    mockIPC(() => throwValue(reason));
    const error: unknown = await invokeTyped('x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IpcError);
    expect(error).toMatchObject({ kind: INTERNAL_KIND });
    expect((error as IpcError).message).toMatch(/^Something went wrong inside Activity Vault/);
  });
});
