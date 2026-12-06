// The activity summary (task 8.2, spec activity-detail "Summary"). The rules for what shows
// live in `lib/summary.ts`.
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList';
import { Text } from '@astryxdesign/core/Text';

import type { ActivityDetail } from '../../../ipc/bindings/ActivityDetail';
import { summaryItems } from '../lib/summary';

interface SummaryPanelProps {
  detail: ActivityDetail;
}

export function SummaryPanel({ detail }: SummaryPanelProps) {
  return (
    <MetadataList columns="multi" orientation="vertical" label={{ position: 'top' }}>
      {summaryItems(detail).map((item) => (
        <MetadataListItem key={item.label} label={item.label}>
          <Text hasTabularNumbers>{item.value}</Text>
        </MetadataListItem>
      ))}
    </MetadataList>
  );
}
