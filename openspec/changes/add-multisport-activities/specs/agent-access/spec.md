## ADDED Requirements

### Requirement: Multisport legs through the activity tools

Each leg of a multi-session file SHALL be its own activity in the activity tools, marked with its multisport kind (triathlon, duathlon or multisport). The summary tool SHALL list the legs of the same file (activity id, leg index and sport) and SHALL hold no positions. The totals tool SHALL leave out transition legs, as the app's totals page does.

#### Scenario: Triathlon legs through MCP

- **WHEN** an agent at "Stats only" lists the activities of a day with one triathlon and gets the summary of its cycling leg
- **THEN** the list has five activities each marked "triathlon", and the summary has the cycling leg's totals and laps and lists the five legs by id, index and sport, with no latitude, longitude or route bounds
