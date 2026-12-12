// The VO2 Max rating card, as Garmin Connect shows it: a gauge in the five rating colours with
// the value in the middle, the rating under it and where the value stands for the person's age
// and sex (ADR-020).
import { Card } from '@astryxdesign/core/Card';
import { Center } from '@astryxdesign/core/Center';
import { VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';

import type { Vo2TileRating } from '../lib/summary';
import { VO2_RATINGS, vo2Band, vo2GaugePosition, vo2Sentence } from '../lib/vo2-rating';
import { oneDecimal } from '../../../shared/lib/units';
import { Vo2GaugeGraphic } from './vo2-gauge-graphic';

export function Vo2RatingCard({ value, rated }: { value: number; rated: Vo2TileRating }) {
  const band = vo2Band(rated.sex, rated.age);
  const sentence = vo2Sentence(value, rated.sex, band);
  const label = VO2_RATINGS.find((r) => r.rating === rated.rating)?.label ?? '';
  return (
    <Card elevation="low" padding={5}>
      <VStack gap={3} hAlign="center">
        <Heading level={3}>VO2 Max rating</Heading>
        <Center width="100%">
          <VStack gap={1} hAlign="center" width="100%">
            <Vo2GaugeGraphic
              position={vo2GaugePosition(value, band)}
              value={oneDecimal.format(value)}
            />
            <Heading level={3}>{label}</Heading>
          </VStack>
        </Center>
        <Text justify="center">
          {sentence.lead} You are <Text weight="bold">{sentence.standing}</Text> for your age and
          sex.
        </Text>
      </VStack>
    </Card>
  );
}
