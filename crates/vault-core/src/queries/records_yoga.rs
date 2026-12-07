//! Yoga personal records computed directly from the `activities` table.
//!
//! Covers the yoga family (`yoga`, `pilates`, `flexibility_training`) without requiring
//! extra rows in `activity_efforts`, so existing Schema v2 databases work immediately.

use rusqlite::{Connection, OptionalExtension, params};

use super::records::{
    DateWindow, PersonalRecordRow, RecordUnit, best_grouped_sum, longest_step_streak,
};
use crate::Result;

const LONGEST_YOGA_SQL: &str = "\
    SELECT COALESCE(timer_time, moving_time, elapsed_time) AS dur, id, sport, \
           date(start_time_utc + utc_offset_s, 'unixepoch') AS local_date \
    FROM activities \
    WHERE sport IN ('yoga', 'pilates', 'flexibility_training') \
      AND COALESCE(timer_time, moving_time, elapsed_time) > 0 \
      AND (?1 IS NULL OR date(start_time_utc + utc_offset_s, 'unixepoch') >= ?1) \
      AND (?2 IS NULL OR date(start_time_utc + utc_offset_s, 'unixepoch') <= ?2) \
    ORDER BY dur DESC, start_time_utc DESC \
    LIMIT 1";

const MOST_CALORIES_YOGA_SQL: &str = "\
    SELECT CAST(calories AS REAL) AS kcal, id, sport, \
           date(start_time_utc + utc_offset_s, 'unixepoch') AS local_date \
    FROM activities \
    WHERE sport IN ('yoga', 'pilates', 'flexibility_training') \
      AND calories IS NOT NULL AND calories > 0 \
      AND (?1 IS NULL OR date(start_time_utc + utc_offset_s, 'unixepoch') >= ?1) \
      AND (?2 IS NULL OR date(start_time_utc + utc_offset_s, 'unixepoch') <= ?2) \
    ORDER BY calories DESC, start_time_utc DESC \
    LIMIT 1";

const YOGA_DAILY_COUNTS_SQL: &str = "\
    SELECT date(start_time_utc + utc_offset_s, 'unixepoch') AS local_date, COUNT(*) \
    FROM activities \
    WHERE sport IN ('yoga', 'pilates', 'flexibility_training') \
      AND (?1 IS NULL OR date(start_time_utc + utc_offset_s, 'unixepoch') >= ?1) \
      AND (?2 IS NULL OR date(start_time_utc + utc_offset_s, 'unixepoch') <= ?2) \
    GROUP BY local_date \
    ORDER BY local_date ASC";

pub(super) fn compute_yoga_records(
    conn: &Connection,
    window: &DateWindow,
) -> Result<Vec<PersonalRecordRow>> {
    let longest = query_single_yoga_record(
        conn,
        LONGEST_YOGA_SQL,
        "longest_session",
        "Longest Session",
        RecordUnit::Duration,
        window,
    )?;
    let calories = query_single_yoga_record(
        conn,
        MOST_CALORIES_YOGA_SQL,
        "most_calories",
        "Most Calories",
        RecordUnit::Calories,
        window,
    )?;
    let daily = load_yoga_daily_counts(conn, window)?;
    let best_month = best_grouped_sum(&daily, |date| format!("{}-01", &date[..7]));
    let best_streak = longest_step_streak(&daily);

    Ok(vec![
        longest,
        calories,
        aggregate_row(
            "most_sessions_month",
            "Most Sessions in a Month",
            RecordUnit::Sessions,
            best_month,
        ),
        aggregate_row(
            "longest_streak",
            "Longest Yoga Streak (Days)",
            RecordUnit::Days,
            best_streak,
        ),
    ])
}

fn query_single_yoga_record(
    conn: &Connection,
    sql: &str,
    category: &str,
    label: &str,
    unit: RecordUnit,
    window: &DateWindow,
) -> Result<PersonalRecordRow> {
    let found = conn
        .prepare_cached(sql)?
        .query_row(params![window.start, window.end], |r| {
            Ok((
                r.get::<_, f64>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })
        .optional()?;
    Ok(match found {
        Some((value, activity_id, activity_sport, local_date)) => PersonalRecordRow {
            category: category.into(),
            label: label.into(),
            value: Some(value),
            unit,
            pace_speed_mps: None,
            activity_id: Some(activity_id),
            activity_sport: Some(activity_sport),
            local_date: Some(local_date),
        },
        None => PersonalRecordRow {
            category: category.into(),
            label: label.into(),
            value: None,
            unit,
            pace_speed_mps: None,
            activity_id: None,
            activity_sport: None,
            local_date: None,
        },
    })
}

fn load_yoga_daily_counts(conn: &Connection, window: &DateWindow) -> Result<Vec<(String, u64)>> {
    let mut stmt = conn.prepare_cached(YOGA_DAILY_COUNTS_SQL)?;
    let rows = stmt.query_map(params![window.start, window.end], |r| {
        let date: String = r.get(0)?;
        let count: i64 = r.get(1)?;
        Ok((date, u64::try_from(count).unwrap_or(0)))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (date, count) = row?;
        if count > 0 {
            out.push((date, count));
        }
    }
    Ok(out)
}

fn aggregate_row(
    category: &str,
    label: &str,
    unit: RecordUnit,
    best: Option<(f64, String)>,
) -> PersonalRecordRow {
    PersonalRecordRow {
        category: category.into(),
        label: label.into(),
        value: best.as_ref().map(|(v, _)| *v),
        unit,
        pace_speed_mps: None,
        activity_id: None,
        activity_sport: None,
        local_date: best.map(|(_, date)| date),
    }
}

#[cfg(test)]
mod tests {
    use super::super::records::{RecordPeriod, RecordSportGroup, get_personal_records};
    use super::super::test_support::{Seed, insert, new_db};
    use super::*;

    fn insert_yoga(conn: &Connection, start_utc: i64, moving: f64, calories: i64) -> i64 {
        let mut seed = Seed::new("yoga", start_utc, 0);
        seed.distance = None;
        seed.moving = Some(moving);
        seed.elapsed = Some(moving);
        let id = insert(conn, &seed);
        conn.execute(
            "UPDATE activities SET calories = ?1 WHERE id = ?2",
            params![calories, id],
        )
        .unwrap();
        id
    }

    #[test]
    fn yoga_records_compute_duration_calories_monthly_sessions_and_streak() {
        let (_dir, conn) = new_db();
        // 2026-10-01, 10-02, 10-03 (3-day streak, 3 sessions in Oct 2026)
        let d1 = 1_790_812_800; // 2026-10-01 00:00:00 UTC
        let id1 = insert_yoga(&conn, d1 + 3600, 1800.0, 120);
        let id2 = insert_yoga(&conn, d1 + 86_400 + 3600, 3600.0, 260);
        let _id3 = insert_yoga(&conn, d1 + 2 * 86_400 + 3600, 2400.0, 310);
        assert_ne!(id1, id2);

        let resp = get_personal_records(
            &conn,
            RecordSportGroup::Yoga,
            RecordPeriod::AllTime,
            "2026-12-01",
        )
        .unwrap();
        assert_eq!(resp.tab_counts.yoga, 4);
        assert_eq!(resp.records.len(), 4);

        let longest = &resp.records[0];
        assert_eq!(longest.category, "longest_session");
        assert_eq!(longest.value, Some(3600.0));
        assert_eq!(longest.activity_id, Some(id2));

        let kcal = &resp.records[1];
        assert_eq!(kcal.category, "most_calories");
        assert_eq!(kcal.value, Some(310.0));

        let month = &resp.records[2];
        assert_eq!(month.category, "most_sessions_month");
        assert_eq!(month.value, Some(3.0));
        assert_eq!(month.local_date.as_deref(), Some("2026-10-01"));

        let streak = &resp.records[3];
        assert_eq!(streak.category, "longest_streak");
        assert_eq!(streak.value, Some(3.0));
        assert_eq!(streak.local_date.as_deref(), Some("2026-10-03"));
    }
}
