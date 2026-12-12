// Training Calendar page: Week, Month, and Year views, local scheduling, and watch sync (D7).
import { Banner } from '@astryxdesign/core/Banner';
import { Layout, LayoutContent, LayoutHeader, VStack } from '@astryxdesign/core/Layout';
import { Spinner } from '@astryxdesign/core/Spinner';
import { useMemo, useState } from 'react';

import type { CalendarActivityRow } from '../../../ipc/bindings/CalendarActivityRow';
import type { CalendarYearDay } from '../../../ipc/bindings/CalendarYearDay';
import type { Profile } from '../../../ipc/bindings/Profile';
import type { SavedWorkoutTemplate } from '../../../ipc/bindings/SavedWorkoutTemplate';
import type { SaveWorkoutTemplateInput } from '../../../ipc/bindings/SaveWorkoutTemplateInput';
import type { SetCalendarEntryInput } from '../../../ipc/bindings/SetCalendarEntryInput';
import type { TrainingCalendar } from '../../../ipc/bindings/TrainingCalendar';
import type { WatchStatus } from '../../../ipc/bindings/WatchStatus';
import { useCalendarData } from '../hooks/use-calendar-data';
import type { CalendarPosition } from '../hooks/use-calendar-position';
import { parseIsoDate, shiftPeriod, todayLocalDate, type CalendarViewMode } from '../lib/dates';
import {
  availableSportsForMonth,
  buildMonthGrid,
  buildWeekDays,
  buildYearGrid,
  summariseMonthTotals,
  upcomingScheduledItems,
  type ScheduledCalendarItem,
} from '../lib/grid';
import { CalendarHeader } from './CalendarHeader';
import { MonthView } from './MonthView';
import { ScheduledWorkoutDrawer } from './ScheduledWorkoutDrawer';
import { ScheduleEntryDialog } from './ScheduleEntryDialog';
import { SyncCalendarDialog } from './SyncCalendarDialog';
import { UpcomingScheduledList } from './UpcomingScheduledList';
import { WeekView } from './WeekView';
import { YearView } from './YearView';

interface CalendarPageProps {
  profile: Profile;
  mountedWatches: WatchStatus[];
  /** Held by the profile frame so the calendar returns to it; `null` shows today's month. */
  position: CalendarPosition | null;
  onPositionChange: (position: CalendarPosition) => void;
  onOpenActivity: (id: number) => void;
  onOpenWorkouts: (templateId?: string) => void;
}

interface ScheduleModalState {
  date: string;
  templateId?: string;
  editingItem?: ScheduledCalendarItem;
}

interface ActiveCalendarViewProps {
  view: CalendarViewMode;
  anchor: string;
  today: string;
  activities: CalendarActivityRow[];
  yearDays: CalendarYearDay[];
  calendar: TrainingCalendar;
  showWeeklyTotals: boolean;
  sportFilter: string | null;
  onToggleWeeklyTotals: (show: boolean) => void;
  onSportFilterChange: (sportKey: string | null) => void;
  onOpenActivity: (id: number) => void;
  onScheduleDate: (date: string) => void;
  onSelectEntry: (item: ScheduledCalendarItem) => void;
  onJumpFromYear: (date: string) => void;
}

type MonthViewSectionProps = Omit<ActiveCalendarViewProps, 'view' | 'yearDays' | 'onJumpFromYear'>;

function MonthViewSection(props: MonthViewSectionProps) {
  const { year, month } = parseIsoDate(props.anchor);
  const weeks = buildMonthGrid(year, month, props.today, props.activities, props.calendar);
  const availableSports = availableSportsForMonth(props.activities, year, month);
  const activeFilter =
    props.sportFilter !== null && availableSports.includes(props.sportFilter)
      ? props.sportFilter
      : null;
  const monthTotals = summariseMonthTotals(props.activities, year, month, activeFilter);

  return (
    <MonthView
      weeks={weeks}
      availableSports={availableSports}
      sportFilter={activeFilter}
      monthTotals={monthTotals}
      showWeeklyTotals={props.showWeeklyTotals}
      onToggleWeeklyTotals={props.onToggleWeeklyTotals}
      onSportFilterChange={props.onSportFilterChange}
      onOpenActivity={props.onOpenActivity}
      onScheduleDate={props.onScheduleDate}
      onSelectEntry={props.onSelectEntry}
    />
  );
}

function ActiveCalendarView(props: ActiveCalendarViewProps) {
  if (props.view === 'week') {
    const week = buildWeekDays(props.anchor, props.today, props.activities, props.calendar);
    return (
      <WeekView
        days={week.days}
        totals={week.totals}
        onOpenActivity={props.onOpenActivity}
        onScheduleDate={props.onScheduleDate}
        onSelectEntry={props.onSelectEntry}
      />
    );
  }
  if (props.view === 'year') {
    const { year } = parseIsoDate(props.anchor);
    const months = buildYearGrid(year, props.today, props.yearDays, props.calendar);
    return <YearView months={months} onJumpToDate={props.onJumpFromYear} />;
  }
  return (
    <MonthViewSection
      anchor={props.anchor}
      today={props.today}
      activities={props.activities}
      calendar={props.calendar}
      showWeeklyTotals={props.showWeeklyTotals}
      sportFilter={props.sportFilter}
      onToggleWeeklyTotals={props.onToggleWeeklyTotals}
      onSportFilterChange={props.onSportFilterChange}
      onOpenActivity={props.onOpenActivity}
      onScheduleDate={props.onScheduleDate}
      onSelectEntry={props.onSelectEntry}
    />
  );
}

function CalendarModals({
  profile,
  mountedWatches,
  calendar,
  today,
  scheduleModal,
  isSyncOpen,
  isMutating,
  mutationError,
  onSaveEntry,
  onCreateTemplate,
  onCloseSchedule,
  onCloseSync,
}: {
  profile: Profile;
  mountedWatches: WatchStatus[];
  calendar: TrainingCalendar;
  today: string;
  scheduleModal: ScheduleModalState | null;
  isSyncOpen: boolean;
  isMutating: boolean;
  mutationError: string | null;
  onSaveEntry: (input: SetCalendarEntryInput) => Promise<void>;
  onCreateTemplate: (input: SaveWorkoutTemplateInput) => Promise<SavedWorkoutTemplate | null>;
  onCloseSchedule: () => void;
  onCloseSync: () => void;
}) {
  return (
    <>
      {scheduleModal !== null && (
        <ScheduleEntryDialog
          templates={calendar.templates}
          initialDate={scheduleModal.date}
          {...(scheduleModal.templateId === undefined
            ? {}
            : { initialTemplateId: scheduleModal.templateId })}
          {...(scheduleModal.editingItem === undefined
            ? {}
            : { editingItem: scheduleModal.editingItem })}
          isSaving={isMutating}
          error={mutationError}
          onSave={onSaveEntry}
          onCreateTemplate={onCreateTemplate}
          onClose={onCloseSchedule}
        />
      )}
      {isSyncOpen && (
        <SyncCalendarDialog
          profile={profile}
          mountedWatches={mountedWatches}
          calendar={calendar}
          today={today}
          onClose={onCloseSync}
        />
      )}
    </>
  );
}

function findScheduledItem(
  calendar: TrainingCalendar,
  entryId: string | null,
): ScheduledCalendarItem | null {
  if (entryId === null) return null;
  const entry = calendar.entries.find((e) => e.id === entryId);
  if (entry === undefined) return null;
  const template = calendar.templates.find((t) => t.id === entry.templateId);
  return template === undefined ? null : { entry, template };
}

function CalendarBanners({
  loadError,
  mutationError,
  isOverlayOpen,
}: {
  loadError: Error | null;
  mutationError: string | null;
  isOverlayOpen: boolean;
}) {
  return (
    <>
      {loadError !== null && (
        <Banner
          status="error"
          collapsible={false}
          title="Calendar could not load"
          description={loadError.message}
        />
      )}
      {mutationError !== null && !isOverlayOpen && (
        <Banner status="error" collapsible={false} title={mutationError} />
      )}
    </>
  );
}

export function CalendarPage({
  profile,
  mountedWatches,
  position,
  onPositionChange,
  onOpenActivity,
  onOpenWorkouts,
}: CalendarPageProps) {
  const today = todayLocalDate();
  const view: CalendarViewMode = position?.view ?? 'month';
  const anchor = position?.anchor ?? today;
  const setView = (next: CalendarViewMode) => {
    onPositionChange({ view: next, anchor });
  };
  const setAnchor = (next: string) => {
    onPositionChange({ view, anchor: next });
  };
  const [showWeeklyTotals, setShowWeeklyTotals] = useState(true);
  const [monthSportFilter, setMonthSportFilter] = useState<string | null>(null);
  const [scheduleModal, setScheduleModal] = useState<ScheduleModalState | null>(null);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [isSyncOpen, setIsSyncOpen] = useState(false);

  const data = useCalendarData(profile.id, view, anchor);
  const upcoming = useMemo(
    () => upcomingScheduledItems(data.calendar, today),
    [data.calendar, today],
  );
  const selectedItem = useMemo(
    () => findScheduledItem(data.calendar, selectedEntryId),
    [data.calendar, selectedEntryId],
  );

  function openSchedule(modal: ScheduleModalState) {
    data.clearMutationError();
    setScheduleModal(modal);
  }

  function openDrawer(item: ScheduledCalendarItem) {
    data.clearMutationError();
    setSelectedEntryId(item.entry.id);
  }

  async function handleSaveEntry(input: SetCalendarEntryInput) {
    const saved = await data.saveEntry(input);
    if (saved !== null) setScheduleModal(null);
  }

  async function handleSaveDrawerEntry(input: SetCalendarEntryInput) {
    const saved = await data.saveEntry(input);
    if (saved !== null) setSelectedEntryId(null);
  }

  async function handleRemoveDrawerEntry(entryId: string) {
    const removed = await data.removeEntry(entryId);
    if (removed) setSelectedEntryId(null);
  }

  function handleEditWorkout(templateId: string) {
    setSelectedEntryId(null);
    onOpenWorkouts(templateId);
  }

  return (
    <Layout
      height="fill"
      header={
        <LayoutHeader hasDivider padding={5}>
          <CalendarHeader
            anchor={anchor}
            view={view}
            onToday={() => {
              setAnchor(today);
            }}
            onPrevious={() => {
              setAnchor(shiftPeriod(anchor, view, -1));
            }}
            onNext={() => {
              setAnchor(shiftPeriod(anchor, view, 1));
            }}
            onViewChange={setView}
            onSchedule={() => {
              openSchedule({ date: anchor });
            }}
            onSyncWatch={() => {
              setIsSyncOpen(true);
            }}
          />
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={6}>
          <VStack gap={5}>
            <CalendarBanners
              loadError={data.error}
              mutationError={data.mutationError}
              isOverlayOpen={scheduleModal !== null || selectedItem !== null}
            />
            {data.isLoading ? (
              <Spinner label="Loading calendar" />
            ) : (
              <>
                <ActiveCalendarView
                  view={view}
                  anchor={anchor}
                  today={today}
                  activities={data.activities}
                  yearDays={data.yearDays}
                  calendar={data.calendar}
                  showWeeklyTotals={showWeeklyTotals}
                  sportFilter={monthSportFilter}
                  onToggleWeeklyTotals={setShowWeeklyTotals}
                  onSportFilterChange={setMonthSportFilter}
                  onOpenActivity={onOpenActivity}
                  onScheduleDate={(date) => {
                    openSchedule({ date });
                  }}
                  onSelectEntry={openDrawer}
                  onJumpFromYear={(date) => {
                    onPositionChange({ view: 'month', anchor: date });
                    setMonthSportFilter(null);
                  }}
                />
                <UpcomingScheduledList
                  upcoming={upcoming}
                  templates={data.calendar.templates}
                  isMutating={data.isMutating}
                  onSelectEntry={openDrawer}
                  onRescheduleEntry={(editingItem) => {
                    openSchedule({ date: editingItem.entry.date, editingItem });
                  }}
                  onRemoveEntry={(id) => {
                    void data.removeEntry(id);
                  }}
                  onScheduleTemplate={(templateId) => {
                    openSchedule({ date: today, templateId });
                  }}
                  onDeleteTemplate={(id) => {
                    void data.removeTemplate(id);
                  }}
                  onOpenWorkouts={onOpenWorkouts}
                />
              </>
            )}
          </VStack>
          {selectedItem !== null && (
            <ScheduledWorkoutDrawer
              key={`${selectedItem.entry.id}:${selectedItem.entry.date}:${selectedItem.entry.templateId}`}
              item={selectedItem}
              templates={data.calendar.templates}
              isSaving={data.isMutating}
              error={data.mutationError}
              onSaveSchedule={handleSaveDrawerEntry}
              onRemove={handleRemoveDrawerEntry}
              onEditWorkout={handleEditWorkout}
              onClose={() => {
                setSelectedEntryId(null);
              }}
            />
          )}
          <CalendarModals
            profile={profile}
            mountedWatches={mountedWatches}
            calendar={data.calendar}
            today={today}
            scheduleModal={scheduleModal}
            isSyncOpen={isSyncOpen}
            isMutating={data.isMutating}
            mutationError={data.mutationError}
            onSaveEntry={handleSaveEntry}
            onCreateTemplate={data.saveTemplate}
            onCloseSchedule={() => {
              setScheduleModal(null);
            }}
            onCloseSync={() => {
              setIsSyncOpen(false);
            }}
          />
        </LayoutContent>
      }
    />
  );
}
