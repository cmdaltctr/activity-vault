## ADDED Requirements

### Requirement: VO2 Max rating and load tunnel explanations

When the open profile has a sex and birth year, the Training & Fitness VO2 Max tile SHALL show a rating (Superior, Excellent, Good, Fair or Poor) from Garmin's VO2 Max standard ratings table for that sex and the age in the reading's year, with an info control showing that table row, and a rating card with a gauge in the five rating colours, the value, the rating and the percentile range. The Weekly Load vs Tunnel tile SHALL show an info control explaining Below, In and Above tunnel.

#### Scenario: VO2 Max rating from sex and age

- **WHEN** the profile's sex is female, its birth year is 1990, and the latest VO2 Max is 43.0 recorded in 2025
- **THEN** the VO2 Max tile shows an Excellent badge, and its info control lists the women 30–39 ranges (Superior 47.4 and up, Excellent 42.4–47.4, Good 37.8–42.4, Fair 34.4–37.8, Poor below 34.4)

#### Scenario: No rating without sex and birth year

- **WHEN** the profile has no sex or no birth year
- **THEN** the VO2 Max tile shows no rating badge, and its info control says to set sex and birth year in Settings

#### Scenario: Load tunnel explained

- **WHEN** the Weekly Load vs Tunnel tile shows a zone badge
- **THEN** an info control next to it explains weekly load, the optimal tunnel and what Below, In and Above tunnel mean

### Requirement: Profile sex and birth year

Each profile SHALL store an optional sex (female or male) and an optional birth year between 1900 and the current year, both unset by default, editable in Settings under User profile. Older `profiles.json` files SHALL load with both unset. MCP tools SHALL NOT return them.

#### Scenario: Set and clear in Settings

- **WHEN** the owner sets sex and birth year for a profile, then clears them
- **THEN** each change is saved to `profiles.json` for that profile only, and other profiles are unchanged

#### Scenario: Birth year out of range

- **WHEN** the owner enters a birth year before 1900 or after the current year
- **THEN** the app refuses it with a message giving the allowed range, and the stored value is unchanged

### Requirement: Tiles show only the chosen period

The Training & Fitness headline tiles SHALL show the newest reading inside the chosen dates, and SHALL show a dash and "No reading in this period" when the period has none.

#### Scenario: Period after the last reading

- **WHEN** the owner steps to four weeks that end after the last VO2 Max reading
- **THEN** the VO2 Max tile shows a dash and "No reading in this period", and no rating card shows

#### Scenario: Period with readings

- **WHEN** the chosen period holds VO2 Max readings
- **THEN** the tile shows the newest of them with its date
