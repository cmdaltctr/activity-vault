// Shared 20x20 / 24x24 SVG icon components rendered through Astryx <Icon> and <IconButton>.
// Centralised here so feature components never inline raw <svg> markup.
import { createElement, type ComponentType, type SVGProps } from 'react';

type IconSvgProps = SVGProps<SVGSVGElement>;
export type AppIconComponent = ComponentType<IconSvgProps>;

interface StrokeSpec {
  readonly viewBox?: string;
  readonly strokeWidth?: string;
  readonly circles?: readonly { cx: string; cy: string; r: string; strokeOpacity?: string }[];
  readonly paths?: readonly string[];
}

function makeStrokeIcon({
  viewBox = '0 0 20 20',
  strokeWidth = '1.7',
  circles = [],
  paths = [],
}: StrokeSpec): AppIconComponent {
  return function StrokeIcon(props: IconSvgProps) {
    return createElement(
      'svg',
      { viewBox, fill: 'none', stroke: 'currentColor', strokeWidth, ...props },
      ...circles.map((c, idx) => createElement('circle', { key: `c${String(idx)}`, ...c })),
      ...paths.map((d, idx) =>
        createElement('path', {
          key: `p${String(idx)}`,
          d,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      ),
    );
  };
}

export const ActivitiesIcon = makeStrokeIcon({
  paths: ['M3 10h3l2.2-5 3.6 10 2.2-5H17'],
});

export const CalendarIcon = makeStrokeIcon({
  paths: [
    'M4 6.5A1.5 1.5 0 0 1 5.5 5h9A1.5 1.5 0 0 1 16 6.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 15.5v-9ZM7 3.5V6M13 3.5V6M4 9h12',
  ],
});

export const PulseIcon = makeStrokeIcon({
  viewBox: '0 0 24 24',
  paths: ['M3 12h4l2.5-6 5 12 2.5-6H21'],
});

export const TotalsIcon = makeStrokeIcon({
  paths: ['M4 16V10M10 16V4M16 16V7'],
});

export const WorkoutsIcon = makeStrokeIcon({
  paths: ['M4 7v6M16 7v6M7 5v10M13 5v10M7 10h6'],
});

/** A winding path between a start and a finish point, for saved routes. */
export const RoutesIcon = makeStrokeIcon({
  circles: [
    { cx: '4.5', cy: '15.5', r: '1.5' },
    { cx: '15.5', cy: '4.5', r: '1.5' },
  ],
  paths: ['M6 15.5h5a2.5 2.5 0 0 0 0-5H9a2.5 2.5 0 0 1 0-5h5'],
});

export const RecordsIcon = makeStrokeIcon({
  paths: [
    'M6 4h8v4a4 4 0 0 1-8 0V4ZM6 6H4a1.5 1.5 0 0 0 0 3h2M14 6h2a1.5 1.5 0 0 1 0 3h-2M10 12v4M7 16h6',
  ],
});

export const HeartRateIcon = makeStrokeIcon({
  paths: ['M10 16.5s-6-3.7-6-8.3A3.5 3.5 0 0 1 10 5.6a3.5 3.5 0 0 1 6 2.6c0 4.6-6 8.3-6 8.3Z'],
});

export const StepsNavIcon = makeStrokeIcon({
  paths: [
    'M7.5 3.5c1.2 0 2 1.2 2 2.8S8.7 9 7.5 9s-2-1-2-2.7 0.8-2.8 2-2.8ZM7 11.2h1.2M12.5 8.5c1.2 0 2 1.2 2 2.8s-.8 2.7-2 2.7-2-1-2-2.7.8-2.8 2-2.8ZM12 16.2h1.2',
  ],
});

export const SleepNavIcon = makeStrokeIcon({
  paths: ['M3 15V6M3 12h14v3M17 12v-1.5A2.5 2.5 0 0 0 14.5 8H9v4M6 10.5a1.5 1.5 0 1 0 0-.01'],
});

export const TrainingFitnessIcon = makeStrokeIcon({
  paths: ['M3.5 14a6.5 6.5 0 1 1 13 0M10 14l3-4.5M3.5 17h13'],
});

export const StepsSportIcon = makeStrokeIcon({
  paths: [
    'M7.2 3.5c-1.4 0-2.2 1.3-2 2.8.2 1.2.7 2.2 1.5 2.5.9.3 1.8-.3 2-1.4.3-1.8-.1-3.9-1.5-3.9Zm-.5 6.8c-.7 0-1.2.6-1.1 1.3.1.8.6 1.4 1.3 1.4s1.1-.6 1-1.4c-.1-.7-.6-1.3-1.2-1.3Zm6.1-2.5c-1.4 0-1.8 2.1-1.5 3.9.2 1.1 1.1 1.7 2 1.4.8-.3 1.3-1.3 1.5-2.5.2-1.5-.6-2.8-2-2.8Zm.5 6.8c-.6 0-1.1.6-1.2 1.3-.1.8.3 1.4 1 1.4s1.2-.6 1.3-1.4c.1-.7-.4-1.3-1.1-1.3Z',
  ],
});

export const RunningIcon = makeStrokeIcon({
  circles: [{ cx: '12.5', cy: '4', r: '1.5' }],
  paths: ['M5.5 9.5 8 7.5l3 .5 2 2.5h2.5M10 8l-1.5 4 3 2-1 3.5M8.5 12 6 15.5l-2-.5'],
});

export const CyclingIcon = makeStrokeIcon({
  circles: [
    { cx: '5', cy: '14', r: '2.75' },
    { cx: '15', cy: '14', r: '2.75' },
  ],
  paths: ['M5 14 8.5 8h4l2.5 6M8.5 8 7 6h2M12.5 8l-2 6H5'],
});

export const SwimmingIcon = makeStrokeIcon({
  circles: [{ cx: '14', cy: '6.5', r: '1.5' }],
  paths: [
    'M4.5 11.5 8 8.5l3 1.5 2.5-1M2.5 15c1.2-1 2.3-1 3.5 0s2.3 1 3.5 0 2.3-1 3.5 0 2.3 1 3.5 0',
  ],
});

export const StrengthIcon = makeStrokeIcon({
  paths: ['M4 7v6M16 7v6M7 5v10M13 5v10M7 10h6'],
});

export const YogaIcon = makeStrokeIcon({
  circles: [{ cx: '10', cy: '4.5', r: '1.5' }],
  paths: [
    'M10 7.5v4.5M6 10.5l4-2 4 2M4.5 15.5c1.8-.5 3.5-1.5 5.5-1.5s3.7 1 5.5 1.5M6.5 14l3.5-2 3.5 2',
  ],
});

export const HikingIcon = makeStrokeIcon({
  paths: ['M2.5 15.5 8 6.5l3.5 5.5 2.5-3.5 3.5 7h-15Z', 'M6.3 9.3 8 10.6 9.5 9.1'],
});

export const TrashIcon = makeStrokeIcon({
  paths: [
    'M3.5 5.5h13M8 5.5V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M6 5.5l.7 10a1.5 1.5 0 0 0 1.5 1.4h3.6a1.5 1.5 0 0 0 1.5-1.4l.7-10M8.5 9v4.5M11.5 9v4.5',
  ],
});

export const AddIcon = makeStrokeIcon({
  viewBox: '0 0 24 24',
  strokeWidth: '1.8',
  circles: [{ cx: '12', cy: '12', r: '10', strokeOpacity: '0.45' }],
  paths: ['M12 8v8M8 12h8'],
});

export const ImportIcon = makeStrokeIcon({
  paths: [
    'M10 3.5v8.5M6.5 8.5 10 12l3.5-3.5M4 13.5v1.5a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5v-1.5',
  ],
});

export const SearchIcon = makeStrokeIcon({
  circles: [{ cx: '8.75', cy: '8.75', r: '5.25' }],
  paths: ['M12.6 12.6 16.5 16.5'],
});

export const MoonIcon = makeStrokeIcon({
  paths: ['M15.5 12.2A5.8 5.8 0 0 1 7.8 4.5a6.2 6.2 0 1 0 7.7 7.7Z'],
});

export const SunIcon = makeStrokeIcon({
  circles: [{ cx: '10', cy: '10', r: '3.2' }],
  paths: [
    'M10 3v1.5M10 15.5V17M3 10h1.5M15.5 10H17M5.1 5.1l1.1 1.1M13.8 13.8l1.1 1.1M14.9 5.1l-1.1 1.1M6.2 13.8l-1.1 1.1',
  ],
});

export const EjectIcon = makeStrokeIcon({
  paths: ['M10 4.5 15.5 11.5h-11L10 4.5ZM4.5 15h11'],
});

export const ReleaseDotIcon: AppIconComponent = function ReleaseDotGlyph(props: IconSvgProps) {
  return createElement(
    'svg',
    { viewBox: '0 0 20 20', fill: 'currentColor', ...props },
    createElement('circle', { cx: '10', cy: '10', r: '6.5' }),
  );
};

export const ReleaseAddedIcon: AppIconComponent = function ReleaseAddedGlyph(props: IconSvgProps) {
  return createElement(
    'svg',
    { viewBox: '0 0 20 20', ...props },
    createElement('circle', { cx: '10', cy: '10', r: '8', fill: 'currentColor' }),
    createElement('path', {
      d: 'M10 6.5v7M6.5 10h7',
      fill: 'none',
      stroke: 'var(--color-on-accent)',
      strokeWidth: '1.9',
      strokeLinecap: 'round',
    }),
  );
};

export const ReleaseChangedIcon: AppIconComponent = function ReleaseChangedGlyph(
  props: IconSvgProps,
) {
  return createElement(
    'svg',
    { viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: '1.6', ...props },
    createElement('path', { d: 'M3 5.5h14M3 10h14M3 14.5h14', strokeLinecap: 'round' }),
    createElement('circle', { cx: '7', cy: '5.5', r: '1.8', fill: 'currentColor' }),
    createElement('circle', { cx: '13', cy: '10', r: '1.8', fill: 'currentColor' }),
    createElement('circle', { cx: '8', cy: '14.5', r: '1.8', fill: 'currentColor' }),
  );
};

export const ReleaseFixedIcon: AppIconComponent = function ReleaseFixedGlyph(props: IconSvgProps) {
  return createElement(
    'svg',
    { viewBox: '0 0 20 20', ...props },
    createElement('circle', { cx: '10', cy: '10', r: '8', fill: 'currentColor' }),
    createElement('path', {
      d: 'M6.5 10.2 8.8 12.5 13.7 7.6',
      fill: 'none',
      stroke: 'var(--color-on-accent)',
      strokeWidth: '1.9',
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
    }),
  );
};

export const GitHubIcon: AppIconComponent = function GitHubGlyph(props: IconSvgProps) {
  return createElement(
    'svg',
    { viewBox: '0 0 20 20', fill: 'currentColor', ...props },
    createElement('path', {
      fillRule: 'evenodd',
      clipRule: 'evenodd',
      d: 'M10 2a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8 8 0 0 0 10 2Z',
    }),
  );
};

/** Round swatch icon (disc, selected ring, or initial monogram) tinted with an Astryx CSS token. */
export function makeSwatchIcon(
  tokenVar: string,
  options: { isSelected: boolean; initial: string; isXl: boolean },
): AppIconComponent {
  const { isSelected, initial, isXl } = options;
  return function SwatchGlyph({ style, ...props }: IconSvgProps) {
    const mergedStyle = {
      ...style,
      color: `var(${tokenVar})`,
      ...(isXl ? { width: 'var(--size-element-lg)', height: 'var(--size-element-lg)' } : {}),
    };
    if (isSelected) {
      return createElement(
        'svg',
        { viewBox: '0 0 16 16', style: mergedStyle, ...props },
        createElement('circle', {
          cx: '8',
          cy: '8',
          r: '7',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: '2',
        }),
        createElement('circle', { cx: '8', cy: '8', r: '4', fill: 'currentColor' }),
      );
    }
    if (initial !== '') {
      return createElement(
        'svg',
        { viewBox: '0 0 24 24', style: mergedStyle, ...props },
        createElement('circle', { cx: '12', cy: '12', r: '12', fill: 'currentColor' }),
        createElement(
          'text',
          {
            x: '12',
            y: '12.5',
            textAnchor: 'middle',
            dominantBaseline: 'central',
            fill: 'var(--color-on-accent)',
            fontSize: '11',
            fontWeight: '600',
          },
          initial,
        ),
      );
    }
    return createElement(
      'svg',
      { viewBox: '0 0 16 16', style: mergedStyle, ...props },
      createElement('circle', { cx: '8', cy: '8', r: '8', fill: 'currentColor' }),
    );
  };
}

export const InfoIcon = makeStrokeIcon({
  circles: [{ cx: '10', cy: '10', r: '7.2' }],
  paths: ['M10 9v4.5', 'M10 6.4v.1'],
});
