// The route builder (design D8, spec saved-routes "Interactive route preview and waypoint
// builder" and "Opt-in OpenStreetMap snap-to-path routing"): find a place, place and order
// waypoints, choose sport and hill preference, then either keep straight lines (nothing
// leaves the Mac), click "Snap to paths" to ask FOSSGIS Valhalla, or switch on "Follow
// roads" (ADR-024) to ask it after each change, then name and save.
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Divider } from '@astryxdesign/core/Divider';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';

import type { Bbox } from '../../../ipc/bindings/Bbox';
import { validateWatchName } from '../../transfer/lib/name';
import { charCount } from '../../transfer/lib/workout-form';
import type { RouteBuilder } from '../hooks/use-route-builder';
import { MAX_ROUTE_NOTES_CHARS, notesProblem } from '../lib/draft';
import { HILL_OPTIONS, ROUTE_SPORT_OPTIONS } from '../lib/labels';
import { RoutePlaceSearch } from './RoutePlaceSearch';
import { RouteWaypointList } from './RouteWaypointList';

interface RouteBuilderPanelProps {
  builder: RouteBuilder;
  isSaving: boolean;
  saveError: string | null;
  onFindPlace: (bbox: Bbox) => void;
  onSave: () => void;
  onCancel: () => void;
}

function PathStatus({ builder }: { builder: RouteBuilder }) {
  const { draft, followRoads, isSnapping, actions } = builder;
  if (draft.planned !== null) {
    const { elevationAvailable } = draft.planned;
    return (
      <Banner
        status="success"
        collapsible={false}
        title="Snapped to paths"
        description={
          elevationAvailable
            ? 'The route follows OpenStreetMap paths. Save it to keep it.'
            : 'The route follows OpenStreetMap paths. The router sent no elevation, so ascent and descent are missing.'
        }
        {...(followRoads
          ? {}
          : {
              endContent: (
                <Button label="Use straight lines" size="sm" onClick={actions.useStraightLines} />
              ),
            })}
      />
    );
  }
  return (
    <Text type="supporting" color="secondary">
      {followRoads
        ? isSnapping
          ? 'Finding a route along the roads...'
          : 'Follow roads is on. The route snaps a moment after each change.'
        : 'Straight lines join the waypoints. Distance is measured on this Mac and nothing is sent.'}
    </Text>
  );
}

function SnapSection({ builder }: { builder: RouteBuilder }) {
  const { followRoads, isSnapping, snapError, snapBlocked, actions } = builder;
  return (
    <VStack gap={3}>
      <Heading level={3}>Path</Heading>
      <PathStatus builder={builder} />
      <Switch
        label="Follow roads"
        description="While on, the waypoints are sent to the free OpenStreetMap router (FOSSGIS Valhalla) after each change."
        value={followRoads}
        onChange={actions.setFollowRoads}
      />
      <HStack gap={2} vAlign="center" wrap="wrap">
        {!followRoads && (
          <Button
            label={isSnapping ? 'Snapping...' : 'Snap to paths'}
            isDisabled={snapBlocked !== null || isSnapping}
            {...(snapBlocked === null ? {} : { tooltip: snapBlocked })}
            onClick={() => {
              void actions.snap();
            }}
          />
        )}
        {snapBlocked !== null && (
          <Text type="supporting" color="secondary">
            {snapBlocked}
          </Text>
        )}
      </HStack>
      <Text type="supporting" color="secondary">
        Snapping sends only the waypoints, sport and hill preference to the free FOSSGIS Valhalla
        router (valhalla1.openstreetmap.de), when you click Snap to paths or while Follow roads is
        on. Routing by FOSSGIS Valhalla. Map data © OpenStreetMap contributors (ODbL).
      </Text>
      {snapError !== null && (
        <Banner
          status="error"
          collapsible={false}
          title={snapError}
          description="Your waypoints are kept. Try again later or save straight lines."
        />
      )}
    </VStack>
  );
}

function NameAndNotes({ builder }: { builder: RouteBuilder }) {
  const { draft, actions } = builder;
  const name = validateWatchName(draft.name);
  const notes = notesProblem(draft.notes);
  return (
    <VStack gap={3}>
      <TextInput
        label="Route name"
        description="ASCII letters, numbers, spaces and symbols; up to 15 characters."
        value={draft.name}
        width="100%"
        onChange={actions.setName}
        {...(name.ok || draft.name.length === 0
          ? {}
          : { status: { type: 'error' as const, message: name.reason } })}
      />
      <TextArea
        label="Notes"
        isOptional
        description={`${String(charCount(draft.notes))}/${String(MAX_ROUTE_NOTES_CHARS)}`}
        value={draft.notes}
        rows={3}
        width="100%"
        onChange={actions.setNotes}
        {...(notes === null ? {} : { status: { type: 'error' as const, message: notes } })}
      />
    </VStack>
  );
}

export function RouteBuilderPanel(props: RouteBuilderPanelProps) {
  const { builder, isSaving, saveError } = props;
  const { draft, hill, check, actions } = builder;
  return (
    <VStack gap={4}>
      <Heading level={2}>{draft.id === null ? 'New route' : 'Edit route'}</Heading>
      <RoutePlaceSearch onPick={props.onFindPlace} />
      <Divider />
      <RouteWaypointList
        waypoints={draft.waypoints}
        onMove={actions.move}
        onRemove={actions.remove}
        onClear={actions.clear}
      />
      <Selector
        label="Sport"
        value={draft.sport}
        width="100%"
        options={ROUTE_SPORT_OPTIONS}
        onChange={(value) => {
          const option = ROUTE_SPORT_OPTIONS.find((o) => o.value === value);
          if (option !== undefined) actions.setSport(option.value);
        }}
      />
      <Selector
        label="Hills"
        description="Used when snapping to paths."
        value={hill}
        width="100%"
        options={HILL_OPTIONS}
        onChange={(value) => {
          const option = HILL_OPTIONS.find((o) => o.value === value);
          if (option !== undefined) actions.setHill(option.value);
        }}
      />
      <Divider />
      <SnapSection builder={builder} />
      <Divider />
      <NameAndNotes builder={builder} />
      {saveError !== null && (
        <Banner
          status="error"
          collapsible={false}
          title="Could not save the route"
          description={saveError}
        />
      )}
      {!check.ok && (
        <Text type="supporting" color="secondary">
          {check.problem}
        </Text>
      )}
      <HStack gap={2} hAlign="end">
        <Button label="Cancel" onClick={props.onCancel} />
        <Button
          label={isSaving ? 'Saving...' : 'Save route'}
          variant="primary"
          isDisabled={!check.ok || isSaving}
          onClick={props.onSave}
        />
      </HStack>
    </VStack>
  );
}
