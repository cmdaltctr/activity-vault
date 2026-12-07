import { clearMocks } from '@tauri-apps/api/mocks';
import { afterEach } from 'vitest';

// jsdom reuses one window between tests, so remove any mockIPC handler after each test.
afterEach(() => {
  clearMocks();
});
