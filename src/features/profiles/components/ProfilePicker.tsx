// The profile picker at launch (spec profiles, "Profile picker at launch"). Built from the
// Astryx `library` template: centered welcome stage, then a grid of tiles. Each tile is a
// ClickableCard, so Tab moves from tile to tile with a focus ring and Return opens the
// focused profile (spec appearance, "Tab through the picker").
import { Banner } from '@astryxdesign/core/Banner';
import { ClickableCard } from '@astryxdesign/core/ClickableCard';
import { Grid } from '@astryxdesign/core/Grid';
import { Icon } from '@astryxdesign/core/Icon';
import { Layout, LayoutContent, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { type SVGProps, useState } from 'react';

import type { Profile } from '../../../ipc/bindings/Profile';
import { createProfile } from '../../../ipc/profiles';
import { useProfiles } from '../hooks/use-profiles';
import { nextColour } from '../lib/profile-rules';
import { ColourSwatch } from './ColourSwatch';
import { ProfileFormDialog } from './ProfileFormDialog';

interface ProfilePickerProps {
  /** True while a profile opens; the tiles are disabled meanwhile. */
  isOpening: boolean;
  /** A problem to show above the tiles, for example why a profile did not open. */
  notice: string | null;
  onOpen: (profile: Profile) => void;
}

function AddIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" {...props}>
      <circle cx="12" cy="12" r="10" strokeOpacity="0.45" />
      <path d="M12 8v8M8 12h8" strokeLinecap="round" />
    </svg>
  );
}

function watchLine(profile: Profile): string {
  if (profile.watches.length === 0) return 'No watch yet';
  return profile.watches.map((watch) => watch.model).join(', ');
}

function ProfileTile({
  profile,
  isDisabled,
  onOpen,
}: {
  profile: Profile;
  isDisabled: boolean;
  onOpen: (profile: Profile) => void;
}) {
  return (
    <ClickableCard
      label={`Open ${profile.name}`}
      isDisabled={isDisabled}
      elevation="low"
      padding={6}
      onClick={() => {
        onOpen(profile);
      }}
    >
      <VStack gap={4} hAlign="center">
        <ColourSwatch colour={profile.colour} size="xl" monogram={profile.name} />
        <VStack gap={1} hAlign="center">
          <Heading level={2} justify="center">
            {profile.name}
          </Heading>
          <Text type="supporting" color="secondary" justify="center">
            {watchLine(profile)}
          </Text>
        </VStack>
      </VStack>
    </ClickableCard>
  );
}

/** The tiles, then "Add profile". With no profile yet, a line first says what one is. */
function ProfileGrid({
  profiles,
  isOpening,
  onOpen,
  onAdd,
}: {
  profiles: Profile[];
  isOpening: boolean;
  onOpen: (profile: Profile) => void;
  onAdd: () => void;
}) {
  return (
    <VStack gap={6}>
      {profiles.length === 0 && (
        <Text color="secondary" justify="center" display="block">
          A profile keeps one person&apos;s activities and watches apart from everyone else&apos;s.
          Add one for each person who uses this Mac.
        </Text>
      )}
      <Grid columns={{ minWidth: 220, max: 3 }} gap={4}>
        {profiles.map((profile) => (
          <ProfileTile key={profile.id} profile={profile} isDisabled={isOpening} onOpen={onOpen} />
        ))}
        <ClickableCard label="Add profile" variant="muted" padding={6} onClick={onAdd}>
          <VStack gap={4} hAlign="center">
            <Icon
              icon={AddIcon}
              size="lg"
              color="secondary"
              style={{ width: 'var(--size-element-lg)', height: 'var(--size-element-lg)' }}
            />
            <VStack gap={1} hAlign="center">
              <Heading level={2} justify="center">
                Add profile
              </Heading>
              <Text type="supporting" color="secondary" justify="center">
                A name and a colour
              </Text>
            </VStack>
          </VStack>
        </ClickableCard>
      </Grid>
    </VStack>
  );
}

export function ProfilePicker({ isOpening, notice, onOpen }: ProfilePickerProps) {
  const profiles = useProfiles();
  const [isAdding, setIsAdding] = useState(false);

  return (
    <Layout
      contentWidth={820}
      content={
        <LayoutContent padding={8}>
          <VStack gap={8}>
            <VStack gap={2} hAlign="center">
              <Heading level={1} type="display-2" justify="center">
                Activity Vault
              </Heading>
              <Text color="secondary" justify="center">
                Choose a profile to open your local Garmin activity archive.
              </Text>
            </VStack>
            {notice !== null && <Banner status="error" title={notice} />}
            {profiles.isError && <Banner status="error" title={profiles.error.message} />}
            {profiles.isSuccess && (
              <ProfileGrid
                profiles={profiles.data}
                isOpening={isOpening}
                onOpen={onOpen}
                onAdd={() => {
                  setIsAdding(true);
                }}
              />
            )}
          </VStack>
          {isAdding && (
            <ProfileFormDialog
              title="Add profile"
              submitLabel="Add profile"
              initialName=""
              initialColour={nextColour(profiles.data ?? [])}
              onOpenChange={setIsAdding}
              onSubmit={createProfile}
              onSaved={() => {
                setIsAdding(false);
              }}
            />
          )}
        </LayoutContent>
      }
    />
  );
}
