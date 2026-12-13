use uuid::Uuid;

use super::{AgentAccess, is_not_found, test_store};

#[test]
fn set_agent_access_is_saved() {
    let (_dir, store) = test_store();
    let alex = store.create("Alex", "blue").unwrap();
    let changed = store
        .set_agent_access(alex.id, AgentAccess::StatsRoutes)
        .unwrap();
    assert_eq!(changed.agent_access, AgentAccess::StatsRoutes);
    assert_eq!(store.get(alex.id).unwrap(), changed);
    assert!(is_not_found(
        store.set_agent_access(Uuid::new_v4(), AgentAccess::Stats)
    ));
}

#[test]
fn set_agent_write_workouts_persists_toggles_and_refuses_unknown_id() {
    let (_dir, store) = test_store();
    let alex = store.create("Alex", "blue").unwrap();
    assert!(!alex.agent_write_workouts);

    let enabled = store.set_agent_write_workouts(alex.id, true).unwrap();
    assert!(enabled.agent_write_workouts);
    assert_eq!(store.get(alex.id).unwrap(), enabled);
    assert_eq!(store.list().unwrap(), vec![enabled.clone()]);

    let disabled = store.set_agent_write_workouts(alex.id, false).unwrap();
    assert!(!disabled.agent_write_workouts);
    assert_eq!(store.get(alex.id).unwrap(), disabled);
    assert_eq!(store.list().unwrap(), vec![disabled]);

    assert!(is_not_found(
        store.set_agent_write_workouts(Uuid::new_v4(), true)
    ));
}

#[test]
fn set_agent_write_routes_persists_toggles_independently_and_refuses_unknown_id() {
    let (_dir, store) = test_store();
    let alex = store.create("Alex", "blue").unwrap();
    assert!(!alex.agent_write_routes);

    let enabled = store.set_agent_write_routes(alex.id, true).unwrap();
    assert!(enabled.agent_write_routes);
    assert!(!enabled.agent_write_workouts);
    assert_eq!(store.get(alex.id).unwrap(), enabled);

    let both = store.set_agent_write_workouts(alex.id, true).unwrap();
    assert!(both.agent_write_routes && both.agent_write_workouts);

    let disabled = store.set_agent_write_routes(alex.id, false).unwrap();
    assert!(!disabled.agent_write_routes);
    assert!(disabled.agent_write_workouts);
    assert_eq!(store.list().unwrap(), vec![disabled]);

    assert!(is_not_found(
        store.set_agent_write_routes(Uuid::new_v4(), true)
    ));
}
