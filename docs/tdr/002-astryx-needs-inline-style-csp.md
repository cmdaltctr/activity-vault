# TDR-002: Astryx needs `style-src 'unsafe-inline'` in the CSP

- **Date:** 2026-12-05
- **Status:** Accepted
- **Deciders:** Project owner
- **Tags:** tauri, csp, astryx, build

## Context

Design D8 lists the CSP sources for map tiles, workers and images. It does not set `style-src`. With `default-src 'self'` alone, inline `<style>` elements are blocked. Task 2.7 checked whether the UI libraries add such elements.

### Root cause

Astryx 0.7.19 adds `<style>` elements at runtime and has no nonce option:

- `Theme.js` adds one for themes with overrides.
- `Layer/layerSlideRules.js` adds one. Dialog, Popover, Tooltip, DropdownMenu and Selector use it.

Evidence: `dist/` was served with a strict `style-src 'self'` header, and a `<style>` element added at runtime was blocked. MapLibre GL 6.21 and uPlot 1.6.32 add no `<style>` elements.

Tauri 2.13 adds a style nonce only when the HTML has inline style tags (`manager/mod.rs`). The built `index.html` has none, so `'unsafe-inline'` stays in effect.

## Decision

Set `style-src 'self' 'unsafe-inline'` in `src-tauri/tauri.conf.json`. The full tested CSP is in `docs/api/integrations.md`.

## Consequences

### Positive

- Astryx dialogs, popovers and themes render correctly.

### Negative

- Inline styles are allowed. Scripts stay strict (no `'unsafe-inline'` in `script-src`), so the risk is limited to style injection.

### Neutral

- No change for MapLibre or uPlot.

## Alternatives Considered

| Option                              | Rejected because                                          |
| ----------------------------------- | --------------------------------------------------------- |
| **Strict `style-src 'self'`**       | Breaks Astryx layers and themed components.               |
| **Nonce or hash for Astryx styles** | Astryx creates the elements at runtime with no nonce API. |

## How to recognise and handle this again

1. Symptom: a dialog, popover or tooltip has no slide animation or no theme colours. WebKit logs a CSP `style-src` violation.
2. Diagnose: open the Web Inspector console in a dev build and look for "Refused to apply a stylesheet".
3. Check `style-src` in `src-tauri/tauri.conf.json` still has `'unsafe-inline'`.

## Revisit triggers

- Astryx adds a nonce option or stops adding runtime `<style>` elements.

## References

- [Research](../research.md), [ADR-005](../adr/005-maplibre-and-openfreemap.md), `src-tauri/tauri.conf.json`, `docs/api/integrations.md`
