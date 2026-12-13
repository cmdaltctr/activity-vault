//! Read-only upgrade of `training-calendar.json` format version 1 (design D3, ADR-019).
//!
//! Version 1 steps had a label and an intensity; repeats had exactly one work and one rest
//! interval. The upgrade keeps every duration, target, serial number and `time_created`, so
//! watch schedules stay paired. Nothing here writes to disk.

use serde::Deserialize;

use super::model::{
    CalendarEntry, FORMAT_VERSION, SavedWorkoutBlock, SavedWorkoutDuration, SavedWorkoutStep,
    SavedWorkoutStepType, SavedWorkoutTarget, SavedWorkoutTemplate, TrainingCalendar,
};
use crate::Result;

/// The old format version this module reads.
pub(super) const FORMAT_VERSION_V1: u32 = 1;

#[derive(Deserialize)]
struct CalendarV1 {
    templates: Vec<TemplateV1>,
    entries: Vec<CalendarEntry>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TemplateV1 {
    id: String,
    name: String,
    sport: String,
    blocks: Vec<BlockV1>,
    serial_number: u32,
    time_created: u32,
    updated_at: i64,
}

/// A version 1 block. The step `label` is dropped: version 2 labels steps by type.
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum BlockV1 {
    Step {
        intensity: SavedWorkoutStepType,
        duration: SavedWorkoutDuration,
        target: SavedWorkoutTarget,
    },
    #[serde(rename_all = "camelCase")]
    Repeat {
        repeat_count: u16,
        work: IntervalV1,
        rest: IntervalV1,
    },
}

#[derive(Deserialize)]
struct IntervalV1 {
    duration: SavedWorkoutDuration,
    target: SavedWorkoutTarget,
}

/// Parses a version 1 file and converts it to the current model in memory.
///
/// # Errors
/// [`crate::Error::Json`] when the bytes are not a valid version 1 calendar.
pub(super) fn upgrade(bytes: &[u8]) -> Result<TrainingCalendar> {
    let old: CalendarV1 = serde_json::from_slice(bytes)?;
    Ok(TrainingCalendar {
        version: FORMAT_VERSION,
        templates: old.templates.into_iter().map(upgrade_template).collect(),
        entries: old.entries,
        deleted_serial_numbers: Vec::new(),
    })
}

fn upgrade_template(old: TemplateV1) -> SavedWorkoutTemplate {
    SavedWorkoutTemplate {
        id: old.id,
        name: old.name,
        sport: old.sport,
        notes: String::new(),
        blocks: old.blocks.into_iter().map(upgrade_block).collect(),
        serial_number: old.serial_number,
        time_created: old.time_created,
        updated_at: old.updated_at,
        route_id: None,
    }
}

fn upgrade_block(old: BlockV1) -> SavedWorkoutBlock {
    match old {
        BlockV1::Step {
            intensity,
            duration,
            target,
        } => SavedWorkoutBlock::Step(step(intensity, duration, target)),
        BlockV1::Repeat {
            repeat_count,
            work,
            rest,
        } => SavedWorkoutBlock::Repeat {
            repeat_count,
            steps: vec![
                step(SavedWorkoutStepType::Active, work.duration, work.target),
                step(SavedWorkoutStepType::Rest, rest.duration, rest.target),
            ],
        },
    }
}

fn step(
    step_type: SavedWorkoutStepType,
    duration: SavedWorkoutDuration,
    target: SavedWorkoutTarget,
) -> SavedWorkoutStep {
    SavedWorkoutStep {
        step_type,
        notes: String::new(),
        duration,
        target,
    }
}
