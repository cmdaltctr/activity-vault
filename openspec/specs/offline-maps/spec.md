# offline-maps Specification

## Purpose

Lets the user search places, download bounded OpenFreeMap vector map packs for offline viewing, manage saved packs, and render activity routes offline in light and dark modes.

## Requirements

### Requirement: Search for a place to download

The user SHALL be able to search for a city, town or region to download for offline viewing. Each result SHALL show its display name, region or country, coverage bounds and estimated tile count and download size before any download starts.

#### Scenario: Place search returns matches

- **WHEN** the user types a place name in Offline maps search while online
- **THEN** matching results appear with name, region or country, coverage summary and estimated download size

#### Scenario: Empty search results or offline error

- **WHEN** a place search matches nothing, hits a service rate limit, or runs while offline
- **THEN** the app shows a clear plain-English message without crashing or stalling

### Requirement: Download an offline map pack

The user SHALL be able to download a bounded map pack up to zoom level 14 for a chosen area, including shared styles, sprites and core fonts. Downloads SHALL stream progress, verify free disk space plus a 100 MB margin, cap each pack at 250 MB, and install atomically.

#### Scenario: Download completes and saves locally

- **WHEN** the user starts a download for an area under 250 MB with enough free disk space
- **THEN** progress updates during the transfer, the finished pack appears in Saved maps, and partial temporary files are removed

#### Scenario: Area exceeds size cap or free disk space

- **WHEN** the estimated or actual pack exceeds 250 MB or free disk space falls below the needed size plus 100 MB
- **THEN** the app refuses the download with a clear reason and leaves existing packs untouched

### Requirement: Cancel or recover cleanly from download failure

The user SHALL be able to cancel a running map download at any time. Cancelling, losing network connectivity, or restarting mid-download SHALL clean up temporary files without affecting saved packs. Downloads SHALL be refused while an app update is queued.

#### Scenario: Cancel running download

- **WHEN** the user cancels a download in progress
- **THEN** active transfers stop, temporary `.tmp` files are deleted, and no partial pack appears in Saved maps

#### Scenario: Queued update blocks download

- **WHEN** an app update is queued for restart and the user starts a map download
- **THEN** the download is refused with `update_pending` and a clear message

### Requirement: Render offline maps in light and dark modes

The activity route view SHALL read tiles, styles, sprites and fonts from saved packs first so downloaded areas render with Wi-Fi turned off in both Light and Dark map modes. Route lines, casing, markers, cursor sync and OpenStreetMap attribution SHALL remain visible.

#### Scenario: Activity inside a downloaded pack renders offline

- **WHEN** Wi-Fi is turned off and the user opens an activity inside a saved map pack
- **THEN** roads, water, labels and landcover render in both Light and Dark modes behind the route line and markers

#### Scenario: Activity outside downloaded packs

- **WHEN** an activity falls outside every saved pack
- **THEN** missing tiles fall back to online OpenFreeMap when connected, or render cleanly on the blank fallback background when offline

### Requirement: Manage downloaded map packs

Downloaded map packs SHALL live in shared app data across all profiles. The user SHALL be able to list saved packs with name, coverage summary, size on disk and download date, and delete any pack to reclaim disk space.

#### Scenario: Delete a saved map pack

- **WHEN** the user deletes a saved map pack and confirms
- **THEN** its files are removed from disk, it disappears from Saved maps across all profiles, and other packs stay intact

### Requirement: Download map for an activity area

When an activity route falls outside saved packs, the activity page SHALL offer an action to download the map for a padded bounding box around that route. The pack name SHALL default to a local label editable by the user.

#### Scenario: Download directly from an activity

- **WHEN** the user triggers "Download map for this area" on an activity outside saved packs
- **THEN** the app downloads the padded route bounding box using its public coordinates without sending activity GPS tracks to any search service

### Requirement: Privacy and network boundaries

Only the user's typed search query text — or, when `agentWriteRoutes` is enabled for a shared profile, the public query text supplied to MCP `search_places` — SHALL be sent to the place-search service, throttled across processes to at most 1 request per second. All map HTTP requests SHALL run in the Rust backend, errors SHALL never expose home paths or watch serials, and app updates SHALL preserve saved map packs.

#### Scenario: Search sends only query text

- **WHEN** the user or an authorised MCP `search_places` call searches for a place by name
- **THEN** no activity coordinates, saved routes, profile names or watch serials leave the Mac
