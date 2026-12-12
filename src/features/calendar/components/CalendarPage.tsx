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
  onOpenWorkouts: () => void;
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
  isMutating: boolean;
  onToggleWeeklyTotals: (show: boolean) => void;
  onSportFilterChange: (sportKey: string | null) => void;
  onOpenActivity: (id: number) => void;
  onScheduleDate: (date: string) => void;
  onRescheduleEntry: (item: ScheduledCalendarItem) => void;
  onRemoveEntry: (entryId: string) => void;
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
      isMutating={props.isMutating}
      onToggleWeeklyTotals={props.onToggleWeeklyTotals}
      onSportFilterChange={props.onSportFilterChange}
      onOpenActivity={props.onOpenActivity}
      onScheduleDate={props.onScheduleDate}
      onRescheduleEntry={props.onRescheduleEntry}
      onRemoveEntry={props.onRemoveEntry}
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
        isMutating={props.isMutating}
        onOpenActivity={props.onOpenActivity}
        onScheduleDate={props.onScheduleDate}
        onRescheduleEntry={props.onRescheduleEntry}
        onRemoveEntry={props.onRemoveEntry}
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
      isMutating={props.isMutating}
      onToggleWeeklyTotals={props.onToggleWeeklyTotals}
      onSportFilterChange={props.onSportFilterChange}
      onOpenActivity={props.onOpenActivity}
      onScheduleDate={props.onScheduleDate}
      onRescheduleEntry={props.onRescheduleEntry}
      onRemoveEntry={props.onRemoveEntry}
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
  const [isSyncOpen, setIsSyncOpen] = useState(false);

  const data = useCalendarData(profile.id, view, anchor);
  const upcoming = useMemo(
    () => upcomingScheduledItems(data.calendar, today),
    [data.calendar, today],
  );

  function openSchedule(modal: ScheduleModalState) {
    data.clearMutationError();
    setScheduleModal(modal);
  }

  async function handleSaveEntry(input: SetCalendarEntryInput) {
    const saved = await data.saveEntry(input);
    if (saved !== null) setScheduleModal(null);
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
            {data.error !== null && (
              <Banner
                status="error"
                collapsible={false}
                title="Calendar could not load"
                description={data.error.message}
              />
            )}
            {data.mutationError !== null && scheduleModal === null && (
              <Banner status="error" collapsible={false} title={data.mutationError} />
            )}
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
                  isMutating={data.isMutating}
                  onToggleWeeklyTotals={setShowWeeklyTotals}
                  onSportFilterChange={setMonthSportFilter}
                  onOpenActivity={onOpenActivity}
                  onScheduleDate={(date) => {
                    openSchedule({ date });
                  }}
                  onRescheduleEntry={(editingItem) => {
                    openSchedule({ date: editingItem.entry.date, editingItem });
                  }}
                  onRemoveEntry={(id) => {
                    void data.removeEntry(id);
                  }}
                  onJumpFromYear={(date) => {
                    onPositionChange({ view: 'month', anchor: date });
                    setMonthSportFilter(null);
                  }}
                />
                <UpcomingScheduledList
                  upcoming={upcoming}
                  templates={data.calendar.templates}
                  isMutating={data.isMutating}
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
