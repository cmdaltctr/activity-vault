// The progress and result of a rebuild (task 5.8), shared by the rebuild section in
// Settings and the schema-mismatch dialog. Renders nothing before the first run.
import { Banner } from '@astryxdesign/core/Banner';
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Text } from '@astryxdesign/core/Text';

import type { RebuildState } from '../hooks/use-rebuild';
import { rebuildRows } from '../lib/run-rebuild';

const KEPT = 'The old database is still in use, unchanged.';

export function RebuildStatus({ state }: { state: RebuildState }) {
  switch (state.name) {
    case 'running': {
      const { progress } = state;
      return (
        <ProgressBar
          label={
            state.isCancelling ? 'Cancelling after this file' : 'Rebuilding from the original files'
          }
          value={progress?.done ?? 0}
          max={progress?.total || 1}
          isIndeterminate={progress === null}
          hasValueLabel
          formatValueLabel={(done, total) => `${String(done)} of ${String(total)} files`}
        />
      );
    }
    case 'done':
      return (
        <Banner status="success" title="Database rebuilt" collapsible={false}>
          <MetadataList>
            {rebuildRows(state.counts).map((row) => (
              <MetadataListItem key={row.label} label={row.label}>
                <Text hasTabularNumbers>{String(row.value)}</Text>
              </MetadataListItem>
            ))}
          </MetadataList>
        </Banner>
      );
    case 'failed':
      return (
        <Banner
          status="error"
          title="The rebuild stopped"
          description={`${state.message} ${KEPT}`}
        />
      );
    case 'cancelled':
      return <Text role="status">{`Rebuild cancelled. ${KEPT}`}</Text>;
    default:
      return null;
  }
}
