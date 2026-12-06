//! Thinning a long series to a few points without losing its peaks (design D11).

use crate::domain::Streams;

/// The smallest point limit [`keep_indices`] accepts: the first and last sample plus the
/// lowest and highest heart rate and altitude.
pub(super) const MIN_POINTS: usize = 6;

/// The sample indices to keep, ascending, at most `max_points` of them.
///
/// Keeps every n-th sample, plus the first and last sample and the samples with the
/// lowest and highest heart rate and altitude, so peaks survive. Keeps every sample when
/// there are no more than `max_points`. `max_points` must be at least [`MIN_POINTS`].
pub(super) fn keep_indices(streams: &Streams, max_points: usize) -> Vec<usize> {
    let len = streams.time.len();
    if len <= max_points {
        return (0..len).collect();
    }
    let mut keep: Vec<usize> = vec![0, len - 1];
    for column in [&streams.heart_rate, &streams.altitude] {
        keep.extend(extreme(column, |a, b| a < b));
        keep.extend(extreme(column, |a, b| a > b));
    }
    keep.sort_unstable();
    keep.dedup();
    let budget = max_points.saturating_sub(keep.len());
    if budget > 0 {
        let stride = len.div_ceil(budget);
        keep.extend((0..len).step_by(stride));
        keep.sort_unstable();
        keep.dedup();
    }
    keep
}

/// Index of the first value that beats every other under `better`; `None` when the
/// column has no values.
fn extreme(column: &[Option<f64>], better: fn(f64, f64) -> bool) -> Option<usize> {
    let mut best: Option<(usize, f64)> = None;
    for (i, value) in column.iter().enumerate() {
        let Some(value) = *value else { continue };
        if best.is_none_or(|(_, b)| better(value, b)) {
            best = Some((i, value));
        }
    }
    best.map(|(i, _)| i)
}

/// The values of `column` at `indices`.
pub(super) fn pick<T: Copy>(column: &[T], indices: &[usize]) -> Vec<T> {
    indices
        .iter()
        .filter_map(|&i| column.get(i).copied())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::queries::test_support::streams;

    #[test]
    fn short_series_keep_every_sample() {
        let s = streams(10, false);
        assert_eq!(keep_indices(&s, 10), (0..10).collect::<Vec<_>>());
        assert_eq!(keep_indices(&s, 1000), (0..10).collect::<Vec<_>>());
        assert!(keep_indices(&streams(0, false), 6).is_empty());
    }

    #[test]
    fn long_series_are_cut_to_the_limit_in_order_with_ends() {
        for (n, max) in [(11, 10), (5000, 1000), (10_000, 1000), (1001, 1000), (7, 6)] {
            let s = streams(n, true);
            let keep = keep_indices(&s, max);
            assert!(keep.len() <= max, "n={n} max={max} kept {}", keep.len());
            // Not over-thinned: at least half the budget is used.
            assert!(keep.len() * 2 >= max, "n={n} max={max} kept {}", keep.len());
            assert!(keep.windows(2).all(|w| w[0] < w[1]), "not ascending");
            assert_eq!(keep.first(), Some(&0));
            assert_eq!(keep.last(), Some(&(n - 1)));
        }
    }

    #[test]
    fn stride_samples_are_evenly_spaced() {
        let mut s = streams(100, false);
        // Flat columns: no extreme beyond the first sample.
        s.heart_rate = vec![Some(120.0); 100];
        s.altitude = vec![None; 100];
        let keep = keep_indices(&s, 12);
        // Budget 10 after the two ends, stride 10: 0, 10, ..., 90, plus 99.
        let mut expected: Vec<usize> = (0..100).step_by(10).collect();
        expected.push(99);
        assert_eq!(keep, expected);
    }

    #[test]
    fn peaks_of_heart_rate_and_altitude_survive() {
        let n = 10_000;
        let mut s = streams(n, false);
        s.heart_rate = vec![Some(120.0); n];
        s.altitude = vec![Some(50.0); n];
        s.heart_rate[4321] = Some(199.0);
        s.heart_rate[4322] = Some(199.0); // a tie: the first one is kept
        s.heart_rate[777] = Some(60.0);
        s.altitude[9001] = Some(812.0);
        s.altitude[1234] = Some(-3.0);
        s.heart_rate[5] = None;
        let keep = keep_indices(&s, 1000);
        for peak in [4321, 777, 9001, 1234] {
            assert!(keep.contains(&peak), "peak {peak} lost");
        }
        assert!(keep.len() <= 1000);
    }

    #[test]
    fn extreme_skips_gaps_and_takes_the_first_tie() {
        let col = [None, Some(3.0), Some(1.0), Some(3.0), None, Some(1.0)];
        assert_eq!(extreme(&col, |a, b| a > b), Some(1));
        assert_eq!(extreme(&col, |a, b| a < b), Some(2));
        assert_eq!(extreme(&[None, None], |a, b| a > b), None);
        assert_eq!(extreme(&[], |a, b| a > b), None);
    }

    #[test]
    fn limit_equal_to_the_kept_extremes_keeps_only_them() {
        let n = 50;
        let mut s = streams(n, false);
        s.heart_rate = (0..n).map(|i| Some(i as f64)).collect();
        s.altitude = (0..n).map(|i| Some(-(i as f64))).collect();
        s.heart_rate[10] = Some(-1.0);
        s.heart_rate[15] = Some(-1.0); // a tied minimum: the first one is kept
        s.altitude[20] = Some(5.0);
        // Ends 0 and 49; HR min 10, max 49; altitude max 20, min 49. That leaves 2 slots:
        // stride 25 adds sample 25.
        assert_eq!(keep_indices(&s, MIN_POINTS), vec![0, 10, 20, 25, 49]);
        // Six distinct must-keep samples fill the limit, so no stride sample is added.
        s.heart_rate[30] = Some(100.0);
        s.altitude[40] = Some(-100.0);
        assert_eq!(keep_indices(&s, MIN_POINTS), vec![0, 10, 20, 30, 40, 49]);
    }

    #[test]
    fn pick_takes_values_at_the_indices() {
        let col = [Some(1.0), None, Some(3.0), Some(4.0)];
        assert_eq!(pick(&col, &[0, 1, 3]), vec![Some(1.0), None, Some(4.0)]);
        assert!(pick(&col, &[]).is_empty());
    }
}
