## MODIFIED Requirements

### Requirement: Activity tools

The server SHALL offer tools to list profiles, list activities with sport and date filters, get one activity's summary and laps, get one activity's time series thinned to at most 1,000 points, and get totals per sport for a month, a year or a date range. Each leg of a multi-session file SHALL be its own activity in these tools. The summary tool SHALL list the legs of the same file (activity id, leg index and sport) and SHALL hold no positions.

#### Scenario: Monthly question

- **WHEN** an agent calls the totals tool for November 2026 in a shared profile
- **THEN** it gets the same distance, time and count per sport that the app's totals page shows for that month

#### Scenario: Triathlon legs through MCP

- **WHEN** an agent at "Stats only" lists the activities of a day with one triathlon and gets the summary of its cycling leg
- **THEN** the list has five activities, and the summary has the cycling leg's totals and laps and lists the five legs by id, index and sport, with no latitude, longitude or route bounds
