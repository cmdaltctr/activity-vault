//! Training-calendar read and opt-in workout/schedule write MCP tools.

use rmcp::handler::server::wrapper::Parameters;
use rmcp::{tool, tool_router};

use super::super::params::{
    DeleteWorkoutInput, SaveWorkoutInput, ScheduleWorkoutInput, TrainingCalendarInput,
    UnscheduleWorkoutInput,
};
use super::{ToolResult, VaultServer, plain};

#[tool_router(router = calendar_router, vis = "pub(super)")]
impl VaultServer {
    #[tool(
        description = "Get a profile's saved workout templates and scheduled calendar entries, \
        optionally filtered by local dates from and to (YYYY-MM-DD, both included). Set \
        include_activities to true (requires both from and to) to also include completed \
        activities whose own local date is in that window. Each leg of a multisport file is \
        its own row, transition legs included; multisport gives its kind, the first leg's \
        id, the leg count and the leg index, and is null for a single-session activity."
    )]
    async fn get_training_calendar(
        &self,
        Parameters(input): Parameters<TrainingCalendarInput>,
    ) -> ToolResult {
        self.call("get_training_calendar", move |v| {
            plain(v.training_calendar(
                &input.profile_id,
                input.from.as_deref(),
                input.to.as_deref(),
                input.include_activities,
            ))
        })
        .await
    }

    #[tool(
        description = "Create or update a reusable structured workout template in a profile's \
        training calendar (requires canWriteWorkouts). Omit id to create; supply id to update \
        in place while keeping its FIT serialNumber and scheduled calendar links. Watch limits: \
        name 1-15 printable ASCII chars, sport in running/cycling/walking/hiking/swimming/\
        generic, workout notes max 512 chars, step notes max 200 chars, 1-20 expanded FIT steps \
        (a step is 1, a repeat is steps.length + 1), repeatCount 1-99. Optionally pass \
        route_id (from list_routes) to set the workout's default route, which new calendar \
        entries copy when scheduled without a route choice, or clear_route: true to remove it; \
        an update without either keeps the route. Linking needs only canWriteWorkouts. Writes \
        only to training-calendar.json, never to a watch."
    )]
    async fn save_workout(&self, Parameters(input): Parameters<SaveWorkoutInput>) -> ToolResult {
        self.call("save_workout", move |v| {
            let profile_id = input.profile_id.clone();
            plain(v.save_workout(&profile_id, input.into_core()))
        })
        .await
    }

    #[tool(
        description = "Delete a saved workout template and any calendar entries scheduled for \
        it (requires canWriteWorkouts). Returns deletedTemplateId and removedEntryCount. \
        Writes only to training-calendar.json, never to a watch."
    )]
    async fn delete_workout(
        &self,
        Parameters(input): Parameters<DeleteWorkoutInput>,
    ) -> ToolResult {
        self.call("delete_workout", move |v| {
            plain(v.delete_workout(&input.profile_id, &input.template_id))
        })
        .await
    }

    #[tool(
        description = "Schedule a saved workout template onto local calendar date(s) (requires \
        canWriteWorkouts). Pass a single date (YYYY-MM-DD, optionally with entry_id to move or \
        reassign an existing entry) OR a dates array (1 to 60 YYYY-MM-DD dates, scheduled \
        atomically). Do not mix date, entry_id and dates. Optionally pass route_id (from \
        list_routes) to pair the entry or entries with a saved route, or clear_route: true to \
        link no route. New entries without either copy the workout's default route; moving an \
        entry without either keeps its route. Writes only to training-calendar.json, never to \
        a watch."
    )]
    async fn schedule_workout(
        &self,
        Parameters(input): Parameters<ScheduleWorkoutInput>,
    ) -> ToolResult {
        self.call("schedule_workout", move |v| {
            let profile_id = input.profile_id.clone();
            let action = input.into_action()?;
            plain(v.schedule_workout(&profile_id, action))
        })
        .await
    }

    #[tool(
        description = "Remove one or more scheduled workout entries from a profile's calendar \
        without deleting the workout template (requires canWriteWorkouts). Pass either entry_id \
        or entry_ids (1 to 60 IDs, removed atomically). Returns removedEntryCount. Writes only \
        to training-calendar.json, never to a watch."
    )]
    async fn unschedule_workout(
        &self,
        Parameters(input): Parameters<UnscheduleWorkoutInput>,
    ) -> ToolResult {
        self.call("unschedule_workout", move |v| {
            let profile_id = input.profile_id.clone();
            let entry_ids = input.into_entry_ids()?;
            plain(v.unschedule_workout(&profile_id, &entry_ids))
        })
        .await
    }
}
