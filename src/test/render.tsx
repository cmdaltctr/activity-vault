// Renders a component in jsdom for a Vitest test, inside a fresh TanStack Query client.
// It uses React's own `act` and `createRoot`, so the tests need no extra library.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach } from 'vitest';

// Tells React that updates in tests run inside `act`, which silences its warning.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: (() => void)[] = [];

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
});

interface Rendered {
  container: HTMLElement;
  client: QueryClient;
  /** Unmounts now, for tests of cleanup on unmount. Safe to call before the auto-unmount. */
  unmount: () => void;
}

/** Mounts `ui` and waits for the first render and its effects. Unmounted after each test. */
export async function render(ui: ReactNode): Promise<Rendered> {
  const container = document.createElement('section');
  document.body.append(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(container);
  await act(async () => {
    root.render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
    await Promise.resolve();
  });
  let isMounted = true;
  const unmount = () => {
    if (!isMounted) return;
    isMounted = false;
    act(() => {
      root.unmount();
    });
    container.remove();
  };
  mounted.push(unmount);
  return { container, client, unmount };
}

/** Lets pending promises (IPC mocks, query results) settle, then flushes React updates. */
export async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
