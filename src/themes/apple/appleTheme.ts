import { defineTheme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';

export const appleTheme = defineTheme({
  name: 'apple',
  extends: neutralTheme,
  typography: {
    scale: { base: 14, ratio: 1.18 },
    body: {
      family: '-apple-system',
      fallbacks: 'BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", system-ui, sans-serif',
    },
    heading: {
      family: '-apple-system',
      fallbacks: 'BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", system-ui, sans-serif',
    },
    code: {
      family: 'ui-monospace',
      fallbacks: '"SF Mono", Menlo, Monaco, Consolas, monospace',
    },
  },
  radius: { base: 4, multiplier: 1.25 },
  motion: { tempo: 0.85, character: 'crisp' },
  tokens: {
    '--color-background-body': ['#F5F5F7', '#000000'],
    '--color-background-surface': ['#FFFFFF', '#1C1C1E'],
    '--color-background-card': ['#FFFFFF', '#1C1C1E'],
    '--color-background-muted': ['#EBEBF0', '#2C2C2E'],
    '--color-accent': ['#007AFF', '#0A84FF'],
    '--color-accent-muted': ['rgba(0, 122, 255, 0.12)', 'rgba(10, 132, 255, 0.18)'],
    '--color-on-accent': ['#FFFFFF', '#FFFFFF'],
    '--color-text-primary': ['#1D1D1F', '#F5F5F7'],
    '--color-text-secondary': ['#6E6E73', '#98989D'],
    '--color-text-accent': ['#0066CC', '#409CFF'],
    '--color-icon-accent': ['#007AFF', '#0A84FF'],
    '--color-border': ['rgba(0, 0, 0, 0.08)', 'rgba(255, 255, 255, 0.10)'],
    '--color-border-emphasized': ['rgba(0, 0, 0, 0.16)', 'rgba(255, 255, 255, 0.18)'],
    '--color-shadow': ['rgba(0, 0, 0, 0.06)', 'rgba(0, 0, 0, 0.45)'],
  },
  components: {
    card: {
      base: {
        borderRadius: 'var(--radius-container)',
      },
    },
    'side-nav-item': {
      selected: {
        fontWeight: '600',
      },
    },
  },
});
