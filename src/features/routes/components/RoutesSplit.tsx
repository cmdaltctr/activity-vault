// The Routes page split view (design D8): the map on the left, kept in view while the page
// scrolls, and the route details or builder on the right, whose width the user drags. Below
// the wide breakpoint the two stack (map, then panel) and there is no handle. It only lays
// out the two panes it is given; the width lives in Astryx `useResizable` (saved per Mac).
import { useMediaQuery } from '@astryxdesign/core/hooks';
import { Stack, StackItem, VStack } from '@astryxdesign/core/Layout';
import { ResizeHandle, useResizable } from '@astryxdesign/core/Resizable';
import { type ReactNode, useRef } from 'react';

/** Viewport width from which the panes sit side by side (the sidebar takes about a quarter). */
const WIDE_QUERY = '(min-width: 1100px)';

/** Panel width when the user has not dragged the handle yet, in CSS pixels. */
const PANEL_DEFAULT_WIDTH = 380;

/** Narrowest the panel gets, so the builder controls stay usable. */
const PANEL_MIN_WIDTH = 300;

/** Widest the panel gets, as a share of the split, so the map always keeps room. */
const PANEL_MAX_SHARE = '60%';

/** The handle is as tall as the map and stays beside it, so its line and grip stay in view. */
const HANDLE_HEIGHT = '70vh';

interface RoutesSplitProps {
  map: ReactNode;
  panel: ReactNode;
}

export function RoutesSplit({ map, panel }: RoutesSplitProps) {
  const isWide = useMediaQuery(WIDE_QUERY);
  const splitRef = useRef<HTMLElement>(null);
  const resizable = useResizable({
    defaultSize: PANEL_DEFAULT_WIDTH,
    minSize: PANEL_MIN_WIDTH,
    maxSize: PANEL_MAX_SHARE,
    containerRef: splitRef,
    autoSaveId: 'av.routesPanelWidth',
  });

  // One stack for both layouts, so the map is not made again when the window crosses the
  // breakpoint. The map pane aligns to the start, so it is only as tall as the map and can
  // stay at the top of the scroll area; the handle and panel stretch the full row. The
  // handle is a 1px line with the same gap on each side, so it sits midway between the two
  // cards; it is as tall as the map and sticks with it, so the grip stays in view.
  return (
    <Stack ref={splitRef} direction={isWide ? 'horizontal' : 'vertical'} gap={isWide ? 4 : 5}>
      <StackItem
        size={isWide ? 'fill' : 'static'}
        crossAlignSelf="start"
        className={isWide ? 'av-sticky-route' : undefined}
      >
        {map}
      </StackItem>
      {isWide ? (
        <StackItem size="static" crossAlignSelf="start" className="av-sticky-route">
          <VStack height={HANDLE_HEIGHT}>
            <ResizeHandle
              direction="horizontal"
              isReversed
              hasDivider
              pillPlacement="center"
              resizable={resizable.props}
              label="Resize route panel"
            />
          </VStack>
        </StackItem>
      ) : null}
      <VStack width={isWide ? resizable.size : '100%'}>{panel}</VStack>
    </Stack>
  );
}
