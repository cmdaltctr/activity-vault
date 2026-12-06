//! The Mac's time zone, used as the default `time_zone` of a new profile (design D6).

use std::path::Path;

/// Returns the Mac's IANA time zone name, for example `Europe/London`.
///
/// macOS keeps the zone as the target of the `/etc/localtime` symlink
/// (`/var/db/timezone/zoneinfo/Europe/London`). The name is the part after `zoneinfo/`.
///
/// Falls back to `"UTC"` when the link is missing or has an unexpected form. This only
/// happens on a Mac set up in an unusual way. The zone is used only for files without a
/// local time (design D4), so a wrong default shifts months but loses no data.
#[must_use]
pub fn mac_time_zone() -> String {
    std::fs::read_link("/etc/localtime")
        .ok()
        .and_then(|target| zone_from_link_target(&target))
        .unwrap_or_else(|| "UTC".to_owned())
}

/// The zone name in a `/etc/localtime` link target, or `None` when it has no `zoneinfo/` part.
fn zone_from_link_target(target: &Path) -> Option<String> {
    let (_, zone) = target.to_str()?.split_once("zoneinfo/")?;
    (!zone.is_empty()).then(|| zone.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zone_is_the_part_after_zoneinfo() {
        let cases = [
            ("/var/db/timezone/zoneinfo/Europe/London", "Europe/London"),
            ("/usr/share/zoneinfo/Asia/Kuala_Lumpur", "Asia/Kuala_Lumpur"),
            ("/usr/share/zoneinfo/UTC", "UTC"),
        ];
        for (target, zone) in cases {
            assert_eq!(
                zone_from_link_target(Path::new(target)).as_deref(),
                Some(zone)
            );
        }
    }

    #[test]
    fn target_without_a_zone_name_gives_none() {
        for target in [
            "/etc/localtime.bak",
            "/usr/share/zoneinfo/",
            "Europe/London",
        ] {
            assert_eq!(zone_from_link_target(Path::new(target)), None, "{target}");
        }
    }

    #[test]
    fn mac_time_zone_is_a_zone_this_mac_knows() {
        // Holds on any Mac: a real zone name or the "UTC" fallback, both in the zone database.
        let zone = mac_time_zone();
        assert!(!zone.is_empty());
        assert!(
            Path::new("/usr/share/zoneinfo").join(&zone).is_file(),
            "{zone}"
        );
    }
}
