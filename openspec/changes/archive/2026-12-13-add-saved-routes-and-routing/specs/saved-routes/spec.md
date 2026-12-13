# saved-routes Specification

## Purpose

Lets the owner keep a per-profile library of standalone outdoor routes (imported from GPX, saved from past activities, drawn on the map, or planned via opt-in OpenStreetMap path-snapping) so they can inspect distance, elevation and map geometry before sending a course to a Garmin watch.

## ADDED Requirements

### Requirement: Routes sidebar destination and per-profile storage

The app SHALL provide `Routes` as a primary destination in the left sidebar (`SideNav`). Saved routes SHALL be stored per profile in `profiles/<uuid>/routes.json` outside SQLite, so they stay isolated per profile and survive rebuilding `activities.db` from `archive/`. Corrupt or newer-version files SHALL be refused without overwriting them.

#### Scenario: Saved route survives database rebuild and stays isolated

- **WHEN** the owner saves a route in Profile A and rebuilds Profile A's SQLite database from `archive/`
- **THEN** the route remains available in Profile A's Routes view and does not appear in Profile B

#### Scenario: Newer or corrupt routes file is refused cleanly

- **WHEN** the app opens a `routes.json` file whose `version` is greater than 1 or whose JSON is malformed
- **THEN** it refuses to load the file with a plain-English error and leaves the file on disk unchanged

### Requirement: Cross-process atomic route storage

Every read-modify-write on `profiles/<uuid>/routes.json` SHALL serialise concurrent writers (GUI app and `--mcp`) using an exclusive advisory lock on sibling `routes.lock`, and SHALL write via a unique sibling temporary file (`routes.<pid>.<uuid>.tmp`), `sync_all()`, atomic rename, and parent directory `sync_all()`.

#### Scenario: Concurrent route writes preserve both changes

- **WHEN** two threads or processes concurrently save distinct routes in the same profile
- **THEN** neither write is lost, no temporary files remain, and `routes.json` parses cleanly with both routes present

#### Scenario: Failed route save preserves previous file

- **WHEN** writing the temporary file fails while saving a route update
- **THEN** the error is returned, any partial temporary file is removed, and the previous `routes.json` stays intact

### Requirement: Route naming, metadata and geometry validation

Each saved route SHALL hold a watch-safe name (1 to 15 printable ASCII characters, trimmed), an outdoor route sport (`walking`, `running`, `hiking`, `cycling`, or `generic`), optional notes (at most 512 characters), a source kind (`gpx`, `activity`, `manual`, or `routed`), at least 2 valid WGS84 points (`lat` in `[-90, 90]`, `lon` in `[-180, 180]`), cumulative distance in metres, optional smoothed ascent and descent, and bounding box coordinates.

#### Scenario: Invalid route name or too few points rejected

- **WHEN** a caller attempts to save a route with a 16-character name, non-ASCII characters, out-of-range latitude, or fewer than 2 points
- **THEN** saving fails with a plain validation error and leaves `routes.json` unchanged

#### Scenario: Stored route geometry respects point cap

- **WHEN** a source track with more than 5,000 points is saved as a route
- **THEN** the stored geometry is thinned evenly to at most 5,000 points while keeping the first and last point and computing total distance from the track

### Requirement: Import routes from GPX files

The owner SHALL be able to import a `.gpx` file chosen through a native Rust file dialog into the open profile's Routes library without the UI sending raw file paths. Import SHALL parse GPX tracks (`<trk>/<trkseg>/<trkpt>`) and fall back to GPX routes (`<rte>/<rtept>`), reject files larger than 10 MB or containing DTD declarations, and pre-fill a sanitised watch-safe name.

#### Scenario: Import valid GPX track with elevation

- **WHEN** the owner selects a valid `.gpx` file containing a track with latitude, longitude and `<ele>` values
- **THEN** the route is added to `routes.json` with computed distance, ascent, descent and elevation points, and opens in the map preview

#### Scenario: Damaged, empty or oversized GPX refused cleanly

- **WHEN** the owner selects a malformed XML file, a file over 10 MB, or a GPX file with fewer than 2 valid points
- **THEN** import fails with a plain-English error message and leaves `routes.json` unchanged

### Requirement: Save a route from a recorded activity

From an activity page that has GPS positions, the owner SHALL be able to save that activity's track into the open profile's Routes library with an editable watch-safe name, mapping its sport family into the supported route sports (falling back to `generic`) and keeping its positions, distances and altitudes without modifying the archived `.FIT` file or SQLite database.

#### Scenario: Save recorded trail run as reusable route

- **WHEN** the owner chooses "Save as route" on a recorded `trail_running` activity with GPS and confirms the name "Ridge Loop"
- **THEN** a new route named "Ridge Loop" with `sport: "running"` and `source: "activity"` appears in the Routes view and the original activity and archive stay unchanged

#### Scenario: Activity without GPS cannot be saved as route

- **WHEN** the owner views an indoor activity that has no GPS positions
- **THEN** the "Save as route" action is not shown

### Requirement: Interactive route preview and waypoint builder

The Routes view SHALL list saved routes with sport badge, distance, ascent and source, preview the selected route on MapLibre (using offline map packs when available, with light/dark theme support and OSM attribution), and let the owner edit name/sport/notes, delete routes, or place, move up/down and remove waypoints on the map in straight-line mode or snap-to-path mode.

#### Scenario: Build a local straight-line route with zero network calls

- **WHEN** the owner places three waypoints on the map without clicking "Snap to paths" and saves the route
- **THEN** no routing network request is sent, straight-line distance is computed locally, and the route saves with `source: "manual"`

#### Scenario: Preview route with offline map pack

- **WHEN** the owner selects a saved route while offline and an offline map pack covers that area
- **THEN** the map renders the route over cached local tiles using the `av-map://` protocol

### Requirement: Opt-in OpenStreetMap snap-to-path routing

Only when the owner clicks "Snap to paths", switches on "Follow roads" or an authorised MCP client calls `plan_route`, the Rust backend SHALL snap 2 to 10 ordered waypoints via FOSSGIS Valhalla (`https://valhalla1.openstreetmap.de/route`) with `pedestrian` costing (`walking`, `running`, `hiking`) or `bicycle` costing (`cycling`) and a `flat`, `balanced` or `hilly` hill preference, interpolating leg elevation onto decoded points when returned, and rejecting invalid waypoint lists.

#### Scenario: Flat walking loop snaps to paths and interpolates elevation

- **WHEN** the owner places four waypoints around a public park with sport `walking` and hill preference `flat` and clicks "Snap to paths"
- **THEN** the backend sends one Valhalla request with `costing: "pedestrian"`, `use_hills: 0.0` and intermediate `via` waypoints, interpolates any returned leg elevation samples onto the decoded shape points by cumulative distance, and returns distance and ascent/descent

#### Scenario: Follow roads snaps automatically after a pause and only while switched on

- **WHEN** the owner switches on "Follow roads" (off by default, not saved, reset to off for each builder session) and then places, moves or removes waypoints, or changes the sport or hill preference, with 2 to 10 waypoints in the draft
- **THEN** the builder sends exactly one routing request about 800 ms after the last change (each further change restarts the wait), discards any earlier request's result that no longer matches the draft, and on failure shows the plain error, keeps every waypoint and does not retry until the draft changes
- **AND** no request is sent while the switch is off, with fewer than 2 waypoints, or after the owner switches it off, loads another draft or leaves the builder before the wait ends, and a line already snapped stays as it is when the switch goes off

#### Scenario: Invalid waypoint count or identical consecutive waypoints rejected

- **WHEN** a caller requests routing with fewer than 2 waypoints, more than 10 waypoints, or two identical consecutive waypoints
- **THEN** routing fails with a plain validation error before making any network request

#### Scenario: Elevation unavailable degrades gracefully

- **WHEN** the upstream Valhalla server returns a valid route shape with missing, null or out-of-range (`-32768`) elevation values
- **THEN** routing still succeeds with `altitudeM: null`, `ascentM: null` and `elevationAvailable: false`, rather than failing

### Requirement: Cross-process routing rate limits, privacy and failure handling

Outbound Valhalla requests SHALL be throttled across processes (GUI and `--mcp`) to at least 1.1 seconds between calls using an advisory lock file, send the app's shared `User-Agent` and `X-Client-Id` headers, and send only waypoints and routing options (never profile names, watch serials or recorded activities). Upstream errors SHALL map to fixed plain-English messages without exposing response bodies or coordinates and SHALL keep placed waypoints intact.

#### Scenario: Router offline, rate-limited or returning 4xx fails safely

- **WHEN** FOSSGIS Valhalla is unreachable, times out, returns HTTP 429, or returns a 400 error body containing location coordinates
- **THEN** the app returns a fixed plain-English error containing none of the upstream body or coordinates, writes no coordinates to the app log, leaves saved routes unchanged, and keeps placed waypoints intact

### Requirement: Create a route from the workout builder

The Workouts builder and the Calendar quick workout dialog SHALL offer a "New route…" action next to the "Route (optional)" picker. It SHALL open the Routes builder while keeping the unsaved workout. After the new route is saved, the app SHALL return to the Workouts page with the workout restored and the new route selected but not yet saved. A "Back to workout" action SHALL return to the workout without a route.

#### Scenario: New route from the builder comes back selected

- **WHEN** the owner, editing an unsaved workout, chooses "New route…", draws a route and saves it as "Canal Loop"
- **THEN** the app returns to the Workouts page with the same workout steps and "Canal Loop" selected in the route picker

#### Scenario: Leave the route builder without a route

- **WHEN** the owner chooses "New route…" and then "Back to workout" without saving a route
- **THEN** the Workouts page shows the same unsaved workout with its earlier route choice
