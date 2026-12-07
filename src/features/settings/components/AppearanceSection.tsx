// Global appearance settings: choose System, Light or Dark for the app, and whether the
// route map follows the app or stays Light or Dark. Persists in localStorage across launches.
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Text } from '@astryxdesign/core/Text';

import {
  type MapStylePreference,
  type ThemeMode,
  useMapStyle,
  useThemeMode,
} from '../../../shared/lib/use-appearance';

function asThemeMode(value: string): ThemeMode {
  return value === 'light' || value === 'dark' ? value : 'system';
}

function asMapStyle(value: string): MapStylePreference {
  return value === 'light' || value === 'dark' ? value : 'auto';
}

export function AppearanceSection() {
  const [themeMode, setThemeMode] = useThemeMode();
  const [mapStyle, setMapStyle] = useMapStyle();
  return (
    <VStack gap={4}>
      <HStack hAlign="between" vAlign="center" gap={4} wrap="wrap">
        <VStack gap={1}>
          <Text type="label" weight="semibold">
            Theme
          </Text>
          <Text type="supporting" color="secondary">
            System follows macOS light and dark mode automatically.
          </Text>
        </VStack>
        <SegmentedControl
          label="App theme"
          size="sm"
          value={themeMode}
          onChange={(value) => {
            setThemeMode(asThemeMode(value));
          }}
        >
          <SegmentedControlItem value="system" label="System" />
          <SegmentedControlItem value="light" label="Light" />
          <SegmentedControlItem value="dark" label="Dark" />
        </SegmentedControl>
      </HStack>
      <HStack hAlign="between" vAlign="center" gap={4} wrap="wrap">
        <VStack gap={1}>
          <Text type="label" weight="semibold">
            Map style
          </Text>
          <Text type="supporting" color="secondary">
            Keep routes on a light or dark map independent of the app theme.
          </Text>
        </VStack>
        <SegmentedControl
          label="Map style"
          size="sm"
          value={mapStyle}
          onChange={(value) => {
            setMapStyle(asMapStyle(value));
          }}
        >
          <SegmentedControlItem value="auto" label="Match app" />
          <SegmentedControlItem value="light" label="Light" />
          <SegmentedControlItem value="dark" label="Dark" />
        </SegmentedControl>
      </HStack>
    </VStack>
  );
}
