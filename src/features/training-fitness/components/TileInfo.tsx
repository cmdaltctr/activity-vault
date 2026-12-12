// The "i" help next to a tile's badge: what each load zone means, and Garmin's VO2 Max table
// for the profile's sex and age band.
import { Badge } from '@astryxdesign/core/Badge';
import { InfoTip } from '@astryxdesign/core/InfoTip';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';

import { type LoadZone, type Vo2TileRating, ZONE_BADGE } from '../lib/summary';
import { bandLabel, VO2_RATINGS, vo2Band, vo2Ranges } from '../lib/vo2-rating';

const ZONES: LoadZone[] = ['low', 'optimal', 'high'];

export function LoadZoneInfo() {
  return (
    <InfoTip
      label="About the load tunnel"
      content={
        <VStack gap={2}>
          <Text type="supporting">
            Weekly load is your training load over the last 7 days. Garmin sets the optimal tunnel
            from your recent training and fitness.
          </Text>
          {ZONES.map((zone) => (
            <Text key={zone} type="supporting">
              <Text type="supporting" weight="semibold">
                {ZONE_BADGE[zone].label}:
              </Text>{' '}
              {ZONE_BADGE[zone].meaning}
            </Text>
          ))}
        </VStack>
      }
    />
  );
}

export function Vo2RatingBadge({ vo2 }: { vo2: Vo2TileRating }) {
  const rating = VO2_RATINGS.find((r) => r.rating === vo2.rating);
  if (rating === undefined) return null;
  return <Badge label={rating.label} variant={rating.variant} />;
}

export function Vo2Info({ vo2 }: { vo2: Vo2TileRating | null }) {
  if (vo2 === null) {
    return (
      <InfoTip
        label="About VO2 Max ratings"
        content={
          <Text type="supporting">
            VO2 Max is the most oxygen you can use per minute per kilogram at full effort. Set your
            sex and birth year in Settings to see your rating from Garmin’s table.
          </Text>
        }
      />
    );
  }
  const band = vo2Band(vo2.sex, vo2.age);
  const ranges = vo2Ranges(band);
  return (
    <InfoTip
      label="About VO2 Max ratings"
      content={
        <VStack gap={2}>
          <Text type="supporting">
            VO2 Max is the most oxygen you can use per minute per kilogram at full effort. Ratings
            for {bandLabel(vo2.sex, band)}, ml/kg/min:
          </Text>
          {VO2_RATINGS.map((r) => (
            <HStack key={r.rating} gap={2} vAlign="center" hAlign="between">
              <Badge label={r.label} variant={r.variant} />
              <Text type="supporting" hasTabularNumbers>
                {ranges.find((x) => x.rating === r.rating)?.range}
              </Text>
            </HStack>
          ))}
          <Text type="supporting" color="secondary">
            Source: Garmin, data from The Cooper Institute.
          </Text>
        </VStack>
      }
    />
  );
}
