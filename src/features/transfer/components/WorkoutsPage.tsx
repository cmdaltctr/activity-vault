// Workouts page (design D4, D5): saved workouts, imported Garmin Connect workouts,
// Garmin Connect style step editor with an optional default route (ADR-025), Save and schedule,
// and Send to watch (the workout, or the workout and its route's course).
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Grid, GridSpan } from '@astryxdesign/core/Grid';
import { useMediaQuery } from '@astryxdesign/core/hooks';
import { Layout, LayoutContent, LayoutHeader, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { useQuery } from '@tanstack/react-query';

import type { Profile } from '../../../ipc/bindings/Profile';
import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { getTrainingCalendar } from '../../../ipc/calendar';
import { RouteSelector } from '../../calendar/components/RouteSelector';
import { useHasSavedWorkouts } from '../hooks/use-saved-workouts';
import type { WorkoutEditorState } from '../hooks/use-workout-editor';
import type { WorkoutRoute } from '../hooks/use-workout-route';
import { useWorkoutsPage } from '../hooks/use-workouts-page';
import type { WorkoutHandoff, WorkoutResume } from '../lib/handoff';
import { ImportedWorkoutsSection } from './ImportedWorkoutsSection';
import { SaveAndScheduleCard } from './SaveAndScheduleCard';
import { SavedWorkoutsSection } from './SavedWorkoutsSection';
import { WorkoutEditorFields } from './WorkoutEditorFields';
import { WorkoutSendCard } from './WorkoutSendCard';

interface WorkoutsPageProps {
  profile: Profile;
  mountedWatches: WatchStatus[];
  /** Saved template ID to load immediately into the editor (for example from Calendar). */
  initialTemplateId?: string | undefined;
  /** The unsaved workout restored on return from the Routes builder. */
  resume?: WorkoutResume | undefined;
  onOpenCalendar?: () => void;
  /** Opens the Routes builder for a new route, carrying the unsaved workout (ADR-025). */
  onNewRoute?: ((handoff: WorkoutHandoff) => void) | undefined;
}

function WorkoutBuilderCard({
  state,
  route,
  editingName,
  onNewWorkout,
  onNewRoute,
}: {
  state: WorkoutEditorState;
  route: WorkoutRoute;
  editingName: string | null;
  onNewWorkout: () => void;
  onNewRoute: (() => void) | undefined;
}) {
  return (
    <Card elevation="low" padding={5}>
      <VStack gap={4}>
        {editingName !== null && (
          <Banner
            status="info"
            collapsible={false}
            title={`Editing "${editingName}"`}
            description="Saving updates this template in place and keeps its calendar dates."
            endContent={<Button label="New workout" size="sm" onClick={onNewWorkout} />}
          />
        )}
        <WorkoutEditorFields state={state} />
        <RouteSelector
          routes={route.routes}
          value={route.value}
          onChange={route.onChange}
          label="Route (optional)"
          description="New calendar dates of this workout use this route unless you pick another."
          onNewRoute={onNewRoute}
        />
      </VStack>
    </Card>
  );
}

/** Page width when the saved list sits beside the builder (matches the Activity side-by-side width). */
const SIDE_BY_SIDE_CONTENT_WIDTH = 1440;
const SINGLE_COLUMN_CONTENT_WIDTH = 760;
/** Viewport width from which saved workouts sit beside the builder (as on the Routes page). */
const WIDE_QUERY = '(min-width: 1100px)';
/** The saved list scrolls inside this height, so a long list does not push the builder down. */
const SAVED_LIST_HEIGHT = '75vh';

function WorkoutsPageBody({
  onOpenCalendar,
  ...init
}: Omit<WorkoutsPageProps, 'initialTemplateId'> & {
  initialTemplate?: SavedWorkoutTemplate | undefined;
}) {
  const page = useWorkoutsPage(init);
  const { state, route, editingTemplate } = page;
  const hasSaved = useHasSavedWorkouts(init.profile.id);
  // Side by side (1 : 2) on a wide window; on a narrower one each section takes the full width.
  const isWide = useMediaQuery(WIDE_QUERY);
  const isSideBySide = hasSaved && isWide;
  const workout = state.validInput;

  return (
    <Layout
      height="fill"
      contentWidth={hasSaved ? SIDE_BY_SIDE_CONTENT_WIDTH : SINGLE_COLUMN_CONTENT_WIDTH}
      header={
        <LayoutHeader hasDivider padding={5}>
          <VStack gap={1}>
            <Heading level={1}>Workouts</Heading>
            <Text type="supporting" color="secondary">
              Build a workout step by step, as in Garmin Connect, and copy it into GARMIN/NEWFILES.
            </Text>
          </VStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={6}>
          <Grid columns={isSideBySide ? 3 : 1} gap={5} align="start">
            {hasSaved && (
              <VStack
                isScrollable
                height={SAVED_LIST_HEIGHT}
                padding={1}
                className={isSideBySide ? 'av-sticky-route' : undefined}
              >
                <SavedWorkoutsSection
                  profileId={init.profile.id}
                  activeId={editingTemplate?.id ?? null}
                  onLoad={page.loadSaved}
                  onDeleted={page.deletedSaved}
                />
              </VStack>
            )}
            <GridSpan columns={isSideBySide ? 2 : 'full'}>
              <VStack gap={5}>
                <ImportedWorkoutsSection profileId={init.profile.id} onLoad={page.loadImported} />
                <WorkoutBuilderCard
                  state={state}
                  route={route}
                  editingName={editingTemplate?.name ?? null}
                  onNewWorkout={page.newWorkout}
                  onNewRoute={page.newRoute}
                />
                <SaveAndScheduleCard
                  profileId={init.profile.id}
                  workout={workout}
                  routeFields={route.fields}
                  editingTemplate={editingTemplate}
                  onSavedTemplate={page.savedTemplate}
                  onOpenCalendar={onOpenCalendar}
                />
                <WorkoutSendCard send={page.send} workout={workout} route={route.selected} />
              </VStack>
            </GridSpan>
          </Grid>
        </LayoutContent>
      }
    />
  );
}

export function WorkoutsPage({ initialTemplateId, ...props }: WorkoutsPageProps) {
  const initialCalendar = useQuery({
    queryKey: ['profile', props.profile.id, 'calendar', 'store'],
    queryFn: getTrainingCalendar,
    enabled: initialTemplateId !== undefined,
  });
  const initialTemplate =
    initialTemplateId === undefined
      ? undefined
      : initialCalendar.data?.templates.find((t) => t.id === initialTemplateId);

  return (
    <WorkoutsPageBody
      key={initialTemplate?.id ?? 'new'}
      {...props}
      initialTemplate={initialTemplate}
    />
  );
}
