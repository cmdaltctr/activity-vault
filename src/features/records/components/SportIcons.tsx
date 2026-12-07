// Sport icons rendered through Astryx <Icon> for Personal Records.
import { Icon } from '@astryxdesign/core/Icon';

import type { RecordSportGroup } from '../../../ipc/bindings/RecordSportGroup';
import {
  type AppIconComponent,
  CyclingIcon,
  RunningIcon,
  StepsSportIcon,
  StrengthIcon,
  SwimmingIcon,
  YogaIcon,
} from '../../../shared/lib/icons';
import type { SportIconColor } from '../lib/format';

const SPORT_ICONS: Record<RecordSportGroup, AppIconComponent> = {
  steps: StepsSportIcon,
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
