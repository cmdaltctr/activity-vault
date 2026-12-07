// Clean 20x20 stroke-based sport icons rendered through Astryx <Icon> for Personal Records.
import { Icon } from '@astryxdesign/core/Icon';
import type { ComponentType, SVGProps } from 'react';

import type { RecordSportGroup } from '../../../ipc/bindings/RecordSportGroup';
import type { SportIconColor } from '../lib/format';

type IconComponent = ComponentType<SVGProps<SVGSVGElement>>;

function StepsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" {...props}>
      <path
        d="M7.2 3.5c-1.4 0-2.2 1.3-2 2.8.2 1.2.7 2.2 1.5 2.5.9.3 1.8-.3 2-1.4.3-1.8-.1-3.9-1.5-3.9Zm-.5 6.8c-.7 0-1.2.6-1.1 1.3.1.8.6 1.4 1.3 1.4s1.1-.6 1-1.4c-.1-.7-.6-1.3-1.2-1.3Zm6.1-2.5c-1.4 0-1.8 2.1-1.5 3.9.2 1.1 1.1 1.7 2 1.4.8-.3 1.3-1.3 1.5-2.5.2-1.5-.6-2.8-2-2.8Zm.5 6.8c-.6 0-1.1.6-1.2 1.3-.1.8.3 1.4 1 1.4s1.2-.6 1.3-1.4c.1-.7-.4-1.3-1.1-1.3Z"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function RunningIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" {...props}>
      <circle cx="12.5" cy="4" r="1.5" />
      <path
        d="M5.5 9.5 8 7.5l3 .5 2 2.5h2.5M10 8l-1.5 4 3 2-1 3.5M8.5 12 6 15.5l-2-.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CyclingIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" {...props}>
      <circle cx="5" cy="14" r="2.75" />
      <circle cx="15" cy="14" r="2.75" />
      <path
        d="M5 14 8.5 8h4l2.5 6M8.5 8 7 6h2M12.5 8l-2 6H5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SwimmingIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" {...props}>
      <circle cx="14" cy="6.5" r="1.5" />
      <path
        d="M4.5 11.5 8 8.5l3 1.5 2.5-1M2.5 15c1.2-1 2.3-1 3.5 0s2.3 1 3.5 0 2.3-1 3.5 0 2.3 1 3.5 0"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function StrengthIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" {...props}>
      <path d="M4 7v6M16 7v6M7 5v10M13 5v10M7 10h6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function YogaIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" {...props}>
      <circle cx="10" cy="4.5" r="1.5" />
      <path
        d="M10 7.5v4.5M6 10.5l4-2 4 2M4.5 15.5c1.8-.5 3.5-1.5 5.5-1.5s3.7 1 5.5 1.5M6.5 14l3.5-2 3.5 2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const SPORT_ICONS: Record<RecordSportGroup, IconComponent> = {
  steps: StepsIcon,
  running: RunningIcon,
  cycling: CyclingIcon,
  pool_swimming: SwimmingIcon,
  strength: StrengthIcon,
  yoga: YogaIcon,
};

interface SportIconProps {
  group: RecordSportGroup;
  color: SportIconColor | 'tertiary';
}

/** Sport glyph rendered through Astryx Icon for a Personal Records row. */
export function SportIcon({ group, color }: SportIconProps) {
  return <Icon icon={SPORT_ICONS[group]} size="sm" color={color} />;
}
