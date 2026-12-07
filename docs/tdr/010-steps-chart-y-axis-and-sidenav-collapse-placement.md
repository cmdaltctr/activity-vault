# TDR-010: Steps chart Y-axis ceiling, top SideNav collapse button and TanStack Query test settling

- **Date:** 2026-12-07
- **Status:** Accepted
- **Deciders:** Project owner
- **Tags:** ui, uplot, astryx, vitest, tanstack-query

## Context

Live verification of the Schema v2 UI features (Activity Detail, Personal Records, Heart Rate, Steps, Settings) on real Fenix 3 HR data uncovered three concrete quirks:

1. **Steps bar chart poked above top grid line:** In `src/features/steps/lib/chart.ts`, setting uPlot's `scales.y.range` to `[0, max]` let a 13,200-step bar extend past the highest auto-generated tick (`12,500`).
2. **Astryx `SideNav` built-in collapse button sat at the bottom:** Passing `collapsible={{ hasButton: true }}` to `@astryxdesign/core/SideNav` placed the `<` chevron in the sidebar footer next to `Switch profile` instead of the top header.
3. **Single-tick `settle()` raced TanStack Query v5 updates under parallel Vitest load:** `src/test/render.tsx`'s `settle()` awaited a single `setTimeout(0)` tick, occasionally running assertions before TanStack Query v5 notified observers and React committed the updated panel.

## Decision

1. **Steps Y-axis ceiling (`yAxisTicks`):** Compute both the upper bound and explicit `axes[1].splits` by selecting the smallest increment in `Y_INCRS` with at most 6 ticks and rounding `top = Math.ceil(max / step) * step` (`13,200` → `15,000` with `2,500` intervals), guaranteeing every bar stays at or below the top grid line.
2. **Top-mounted sidebar collapse button:** Set `hasButton: false` on `SideNav`'s `collapsible` config and mount Astryx's `<SideNavCollapseButton size="sm" />` in `SideNavHeading`'s `headerEndContent` when expanded and in `topContent` when collapsed (since `SideNavHeading` hides `headerEndContent` while collapsed).
3. **Double-tick `settle()`:** Flush two `setTimeout(0)` cycles inside `act()` in `src/test/render.tsx` so async mocked IPC responses and TanStack Query observer renders complete deterministically across parallel Vitest workers.

## Consequences

### Positive

- Steps chart bars never clip past the top horizontal grid line.
- Collapsing and expanding the sidebar stays anchored at the top edge in both states.
- Full-suite Vitest runs pass deterministically without per-test sleeps.

### Negative

- None observed.

## How to recognise and handle this again

1. Symptom: A uPlot bar extends past the top axis tick. Fix: round `scales.y.range` up to the same step used by `axes[1].splits`.
2. Symptom: `SideNav` collapse button appears in the footer. Fix: set `hasButton: false` and place `<SideNavCollapseButton />` explicitly in the top header and collapsed `topContent`.

## References

- [`chart.ts`](../../src/features/steps/lib/chart.ts)
- [`AppHeader.tsx`](../../src/app/AppHeader.tsx)
- [`render.tsx`](../../src/test/render.tsx)
