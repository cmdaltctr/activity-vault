// @ts-check
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import { reactRefresh } from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const tauriImportMessage =
  'Only src/ipc/ may import @tauri-apps/*. Use the typed wrappers in src/ipc/.';
// The webview has no Node. Only tests (run by Vitest in Node) may import node:* modules.
const nodeImportPattern = { regex: '^node:', message: 'App code runs in a webview without Node.' };

export default defineConfig(
  {
    ignores: [
      'dist/',
      'target/',
      'src-tauri/target/',
      'src-tauri/gen/',
      'src/ipc/bindings/',
      'src/themes/*/*.js',
      'src/themes/*/*.d.ts',
      'coverage/',
      'reports/',
      '.stryker-tmp/',
    ],
  },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite()],
    languageOptions: { globals: globals.browser },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { regex: '^@tauri-apps/', message: tauriImportMessage },
            nodeImportPattern,
            {
              regex: '^@astryxdesign/core/TabList$',
              message:
                'Use PillTabs from src/shared/ui/PillTabs.tsx: the app has one tab style (AGENTS.md section 10).',
            },
          ],
        },
      ],
    },
  },
  {
    // Tests mock Tauri IPC with mockIPC, so they may import the mocks module and nothing else from Tauri.
    files: ['src/**/*.test.{ts,tsx}', 'src/test/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ regex: '^@tauri-apps/(?!api/mocks$)', message: tauriImportMessage }] },
      ],
    },
  },
  {
    files: ['src/ipc/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [nodeImportPattern] }],
    },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },
);
