// Sport icons rendered through Astryx <Icon> for Personal Records.
import { Icon } from '@astryxdesign/core/Icon';

import type { RecordSportGroup } from '../../../ipc/bindings/RecordSportGroup';
import {
  ActivitiesIcon,
  type AppIconComponent,
  CyclingIcon,
  HikingIcon,
  RunningIcon,
  StepsSportIcon,
  StrengthIcon,
  SwimmingIcon,
  YogaIcon,
} from '../../../shared/lib/icons';
import type { SportIconColor } from '../lib/format';

const SPORT_ICONS: Partial<Record<string, AppIconComponent>> = {
  steps: StepsSportIcon,
  running: RunningIcon,
  cycling: CyclingIcon,
  pool_swimming: SwimmingIcon,
  swimming: SwimmingIcon,
  strength: StrengthIcon,
  yoga: YogaIcon,
  hiking: HikingIcon,
  walking: StepsSportIcon,
  indoor_walking: StepsSportIcon,
  casual_walking: StepsSportIcon,
  speed_walking: StepsSportIcon,
};

interface SportIconProps {
  group: RecordSportGroup;
  color: SportIconColor | 'tertiary';
}

/** Sport glyph rendered through Astryx Icon for a Personal Records row. */
export function SportIcon({ group, color }: SportIconProps) {
  const Glyph = SPORT_ICONS[group] ?? ActivitiesIcon;
  return <Icon icon={Glyph} size="sm" color={color} />;
}
