import react from '@vitejs/plugin-react';
import { configDefaults, defineConfig } from 'vitest/config';

// Tauri expects a fixed dev port, so Vite fails instead of picking another one.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**', '**/crates/**', '**/target/**'] },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // A failed StrykerJS run can leave copies of the tests in .stryker-tmp/.
    exclude: [...configDefaults.exclude, '.stryker-tmp/**'],
  },
});
