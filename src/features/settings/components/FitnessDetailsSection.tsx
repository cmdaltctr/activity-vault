// Settings: the open profile's sex and birth year (ADR-020). Used only to rate VO2 Max
// against Garmin's age and sex table; never shared with AI clients.
import { Banner } from '@astryxdesign/core/Banner';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { Sex } from '../../../ipc/bindings/Sex';
import { useFitnessDetails } from '../hooks/use-fitness-details';

const SEX_OPTIONS = [
  { value: 'unset', label: 'Not set' },
  { value: 'female', label: 'Female' },
  { value: 'male', label: 'Male' },
];

function toSex(value: string): Sex | null {
  return value === 'female' || value === 'male' ? value : null;
}

interface FitnessDetailsSectionProps {
  profile: Profile;
  onChanged: (profile: Profile) => void;
}

export function FitnessDetailsSection({ profile, onChanged }: FitnessDetailsSectionProps) {
  const details = useFitnessDetails(profile, onChanged);
  const thisYear = new Date().getFullYear();
  return (
    <VStack gap={3}>
      <HStack gap={4} wrap="wrap">
        <Selector
          label="Sex"
          value={details.sex ?? 'unset'}
          width={200}
          options={SEX_OPTIONS}
          onChange={(value) => {
            details.save(toSex(value), details.birthYear);
          }}
        />
        <NumberInput
          label="Birth year"
          value={details.birthYear}
          min={1900}
          max={thisYear}
          hasClear
          width={200}
          onChange={(value: number | null) => {
            details.save(details.sex, value);
          }}
        />
      </HStack>
      {details.problem !== null && (
        <Banner status="error" collapsible={false} title={details.problem} />
      )}
    </VStack>
  );
}
