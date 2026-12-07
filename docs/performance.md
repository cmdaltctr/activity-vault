# Activity load performance

Measured for task 8.6 on an Apple Silicon Mac (Apple M5 Pro, 64 GB RAM).
Every stage stayed well under the 1,000 ms (1 second) page-load target.

## Method

Opening an activity page runs two Rust queries (`get_activity` and `get_activity_series` with `maxPoints: 2000`), serialises the response to JSON, and runs the TypeScript view formatters for the summary cards, laps table, route geometry and uPlot series.

Timings below come from median runs against two files:

- **Synthetic 10,000-sample fixture:** `fixtures/fit/ride-10k.fit` (220,647 bytes, cycling, 10,000 samples, 4 laps).
- **Largest real watch activity:** the largest `.fit` file in the local watch backup collection (212,447 bytes, hiking, 4,204 samples, 2 laps).

Import-time FIT decoding and normalisation (`@garmin/fitsdk` in Node) plus `save_activity` in Rust (`vault-core` release build) were timed alongside the read path for completeness.

## Measurements (median)

| Stage                                                                | 10k-sample fixture | Largest real activity |
| -------------------------------------------------------------------- | -----------------: | --------------------: |
| `get_activity` (SQLite read, release)                                |            0.03 ms |               0.02 ms |
| `get_activity_series` (zlib decompress + thin to 2,000 pts, release) |            2.02 ms |               0.86 ms |
| Output points after thinning                                         |              1,671 |                 1,405 |
| Response JSON serialise (release)                                    |            0.13 ms |               0.16 ms |
| UI data preparation (summary, laps, route, uPlot series)             |            0.09 ms |               0.07 ms |
| **Total read + prepare time**                                        |        **2.27 ms** |           **1.11 ms** |
| Reference: FIT decode + normalise (Node)                             |           15.17 ms |              13.47 ms |
| Reference: `save_activity` (archive + SQLite write, release)         |           24.51 ms |              16.90 ms |

## Conclusion

Thinning streams to at most 2,000 points inside `vault-core` keeps SQLite reads, JSON serialisation and UI data preparation under 3 ms for a 10,000-sample ride and around 1 ms for the largest real activity. Real-data suites also decoded and stored all 269 backed-up watch activities cleanly (`real-data.test.ts` in 1.32 s and `vault-core --test real_data` in 5.81 s).
