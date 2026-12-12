## Context

See ADR-020 for the decision. This file holds the table and the rules.

## Decisions

### D1. Rating table

Garmin "VO2 Max. Standard Ratings" (owner's manuals, data from The Cooper Institute). Each row gives the lowest value of Superior, Excellent, Good and Fair; below Fair is Poor.

| Age   | Men                    | Women                  |
| ----- | ---------------------- | ---------------------- |
| 20–29 | 55.4, 51.1, 45.4, 41.7 | 49.6, 43.9, 39.5, 36.1 |
| 30–39 | 54.0, 48.3, 44.0, 40.5 | 47.4, 42.4, 37.8, 34.4 |
| 40–49 | 52.5, 46.4, 42.4, 38.5 | 45.3, 39.7, 36.3, 33.0 |
| 50–59 | 48.9, 43.4, 39.2, 35.6 | 41.1, 36.7, 33.0, 30.1 |
| 60–69 | 45.7, 39.5, 35.5, 32.2 | 37.8, 33.0, 30.0, 27.5 |
| 70–79 | 42.1, 36.7, 32.3, 29.4 | 36.7, 30.9, 28.1, 25.9 |

### D2. Rules

- Age = year of the VO2 Max reading minus birth year. Under 20 uses 20–29; 80 and over uses 70–79.
- A value exactly on a threshold takes the higher rating.
- No badge until sex and birth year are both set; the "i" then says where to set them.
- Badge colours follow Garmin Connect: Superior purple, Excellent blue, Good green, Fair orange, Poor red.

### D3. Profile fields

`sex: 'female' | 'male' | null`, `birthYear: number | null` (1900 to the current year). Both default to null. MCP never returns them.

### D4. Tiles show only the chosen period

The headline tiles (VO2 Max, Fitness Age, Training Status, Weekly Load) show the newest reading inside the chosen dates. Before, they showed the newest reading on or before the period's end, so every period after the last reading showed the same old value and the < > buttons looked broken (owner report). A period with no reading shows a dash and "No reading in this period"; the VO2 Max rating card is hidden.

### D5. Help in a popover

The "i" help opens an Astryx `Popover` through the shared `InfoPopover` (`src/shared/ui/`). Astryx `InfoTip` is a one-line tooltip with inverted colours and tight padding, which made the table and the load text hard to read in both modes.
