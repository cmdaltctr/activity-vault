//! Tests of [`ProfileStore::set_fitness_details`]: sex, birth year, bounds and isolation.

use super::*;

#[test]
fn new_profiles_have_no_fitness_details() {
    let (_dir, store) = test_store();
    let alex = store.create("Alex", "blue").unwrap();
    assert_eq!((alex.sex, alex.birth_year), (None, None));
}

#[test]
fn fitness_details_are_saved_then_cleared() {
    let (_dir, store) = test_store();
    let alex = store.create("Alex", "blue").unwrap();
    let set = store
        .set_fitness_details(alex.id, Some(Sex::Female), Some(1990))
        .unwrap();
    assert_eq!((set.sex, set.birth_year), (Some(Sex::Female), Some(1990)));
    assert_eq!(store.get(alex.id).unwrap(), set);
    // Each value can be cleared on its own.
    let sex_only = store
        .set_fitness_details(alex.id, Some(Sex::Male), None)
        .unwrap();
    assert_eq!((sex_only.sex, sex_only.birth_year), (Some(Sex::Male), None));
    let year_only = store
        .set_fitness_details(alex.id, None, Some(1985))
        .unwrap();
    assert_eq!((year_only.sex, year_only.birth_year), (None, Some(1985)));
    let cleared = store.set_fitness_details(alex.id, None, None).unwrap();
    assert_eq!(cleared, alex);
    assert_eq!(store.get(alex.id).unwrap(), alex);
}

#[test]
fn fitness_details_change_nothing_else() {
    let (_dir, store) = test_store();
    let alex = store.create("Alex", "blue").unwrap();
    let alex = store.set_agent_access(alex.id, AgentAccess::Stats).unwrap();
    let alex = store.link_watch(alex.id, FENIX_3, "fenix 3 HR").unwrap();
    let set = store
        .set_fitness_details(alex.id, Some(Sex::Male), Some(1980))
        .unwrap();
    assert_eq!(
        Profile {
            sex: None,
            birth_year: None,
            ..set
        },
        alex
    );
}

#[test]
fn birth_year_must_be_from_1900_to_this_year() {
    let (_dir, store) = test_store();
    let alex = store.create("Alex", "blue").unwrap();
    let year = fitness::current_year();
    let range = format!("between 1900 and {year}.");
    for ok in [1900, year] {
        let saved = store.set_fitness_details(alex.id, None, Some(ok)).unwrap();
        assert_eq!(saved.birth_year, Some(ok));
    }
    for bad in [1899, year + 1] {
        assert!(
            is_invalid(store.set_fitness_details(alex.id, None, Some(bad)), &range),
            "{bad}"
        );
    }
    // A refused year keeps the last saved details.
    assert_eq!(store.get(alex.id).unwrap().birth_year, Some(year));
}

#[test]
fn birth_year_is_checked_against_the_year_given() {
    let (_dir, store) = test_store();
    let alex = store.create("Alex", "blue").unwrap();
    let set = |year, current| store.set_fitness_details_in_year(alex.id, None, Some(year), current);
    assert!(set(2030, 2030).is_ok());
    assert!(is_invalid(set(2031, 2030), "between 1900 and 2030."));
    assert!(is_invalid(set(1899, 2030), "between 1900 and 2030."));
}

#[test]
fn fitness_details_for_an_unknown_profile_are_not_found() {
    let (_dir, store) = test_store();
    store.create("Alex", "blue").unwrap();
    assert!(is_not_found(store.set_fitness_details(
        Uuid::new_v4(),
        Some(Sex::Male),
        Some(1990)
    )));
    // An unknown ID wins over a bad year, and nothing is saved.
    assert!(is_not_found(store.set_fitness_details(
        Uuid::new_v4(),
        None,
        Some(1800)
    )));
}

#[test]
fn fitness_details_of_one_profile_leave_another_unchanged() {
    let (_dir, store) = test_store();
    let a = store.create("Alex", "blue").unwrap();
    let b = store.create("Sam", "red").unwrap();
    store
        .set_fitness_details(a.id, Some(Sex::Female), Some(1990))
        .unwrap();
    assert_eq!(store.get(b.id).unwrap(), b);
    store
        .set_fitness_details(b.id, Some(Sex::Male), Some(1975))
        .unwrap();
    let a_now = store.get(a.id).unwrap();
    assert_eq!(
        (a_now.sex, a_now.birth_year),
        (Some(Sex::Female), Some(1990))
    );
}
