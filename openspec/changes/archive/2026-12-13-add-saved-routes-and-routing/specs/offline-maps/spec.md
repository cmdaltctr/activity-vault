# Spec Delta

## MODIFIED Requirements

### Requirement: Privacy and network boundaries

Only the user's typed search query text — or, when `agentWriteRoutes` is enabled for a shared profile, the public query text supplied to MCP `search_places` — SHALL be sent to the place-search service, throttled across processes to at most 1 request per second. All map HTTP requests SHALL run in the Rust backend, errors SHALL never expose home paths or watch serials, and app updates SHALL preserve saved map packs.

#### Scenario: Search sends only query text

- **WHEN** the user or an authorised MCP `search_places` call searches for a place by name
- **THEN** no activity coordinates, saved routes, profile names or watch serials leave the Mac
