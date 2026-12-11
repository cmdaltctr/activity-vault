// The app's one tab pattern: a wrapping row of pill buttons (selected = primary), each with an
// optional count badge, over a divider. Use it for every tab set instead of the underlined
// Astryx TabList (AGENTS.md section 10).
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Divider } from '@astryxdesign/core/Divider';
import { HStack, VStack } from '@astryxdesign/core/Layout';

interface PillTab<T extends string> {
  id: T;
  label: string;
  /** Shown as a badge when above zero. */
  count?: number;
}

interface PillTabsProps<T extends string> {
  label: string;
  tabs: readonly PillTab<T>[];
  value: T;
  onChange: (value: T) => void;
  /** The id of the element with `role="tabpanel"` that the tabs control. */
  panelId: string;
  hasDivider?: boolean;
}

export function PillTabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
  panelId,
  hasDivider = true,
}: PillTabsProps<T>) {
  return (
    <VStack gap={3}>
      <HStack role="tablist" aria-label={label} gap={2} wrap="wrap">
        {tabs.map((tab) => {
          const isSelected = tab.id === value;
          return (
            <Button
              key={tab.id}
              role="tab"
              aria-selected={isSelected}
              aria-controls={panelId}
              label={tab.label}
              size="sm"
              variant={isSelected ? 'primary' : 'secondary'}
              {...(tab.count !== undefined && tab.count > 0
                ? { endContent: <Badge variant="neutral" label={String(tab.count)} /> }
                : {})}
              onClick={() => {
                onChange(tab.id);
              }}
            />
          );
        })}
      </HStack>
      {hasDivider && <Divider />}
    </VStack>
  );
}
