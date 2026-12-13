use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use super::*;

fn guard() -> Arc<UpdateGuard> {
    Arc::new(UpdateGuard::default())
}

fn running(guard: &UpdateGuard) -> u32 {
    guard.lock().running
}

/// Runs `wait_until_idle` on a thread; the receiver gets a message when it returns.
fn wait_in_background(guard: &Arc<UpdateGuard>) -> mpsc::Receiver<()> {
    let (tx, rx) = mpsc::channel();
    let guard = Arc::clone(guard);
    thread::spawn(move || {
        guard.wait_until_idle();
        let _ = tx.send(());
    });
    rx
}

const SHORT: Duration = Duration::from_millis(100);
const LONG: Duration = Duration::from_secs(5);

#[test]
fn work_runs_freely_while_no_update_is_queued() {
    let guard = guard();
    let first = guard.start_work().unwrap();
    let second = guard.start_work().unwrap();
    assert_eq!(running(&guard), 2);
    drop(first);
    assert_eq!(running(&guard), 1);
    drop(second);
    assert_eq!(running(&guard), 0);
}

#[test]
fn a_queued_update_refuses_new_work_with_the_spec_message() {
    let guard = guard();
    guard.queue_update();
    let refused = guard.start_work().unwrap_err();
    assert!(matches!(refused, Error::UpdatePending));
    assert!(
        refused
            .to_string()
            .starts_with("An update is being installed")
    );
    assert_eq!(running(&guard), 0);
}

#[test]
fn work_that_already_runs_keeps_running_after_an_update_is_queued() {
    let guard = guard();
    let work = guard.start_work().unwrap();
    guard.queue_update();
    assert_eq!(running(&guard), 1);
    drop(work);
    assert_eq!(running(&guard), 0);
}

#[test]
fn a_cancelled_update_lets_work_start_again() {
    let guard = guard();
    guard.queue_update();
    guard.cancel_update();
    assert!(guard.start_work().is_ok());
}

#[test]
fn wait_until_idle_returns_at_once_when_nothing_runs() {
    let guard = guard();
    guard.queue_update();
    let done = wait_in_background(&guard);
    assert!(done.recv_timeout(LONG).is_ok());
}

#[test]
fn wait_until_idle_waits_for_the_last_running_work() {
    let guard = guard();
    let first = guard.start_work().unwrap();
    let second = guard.start_work().unwrap();
    guard.queue_update();
    let done = wait_in_background(&guard);

    assert!(done.recv_timeout(SHORT).is_err(), "returned while 2 ran");
    drop(first);
    assert!(done.recv_timeout(SHORT).is_err(), "returned while 1 ran");
    drop(second);
    assert!(done.recv_timeout(LONG).is_ok(), "did not return when idle");
}

#[test]
fn a_poisoned_lock_is_recovered() {
    let guard = guard();
    let poisoner = Arc::clone(&guard);
    let _ = thread::spawn(move || {
        let _held = poisoner.state.lock().unwrap();
        panic!("poison the guard lock");
    })
    .join();
    assert!(guard.state.is_poisoned());
    let work = guard.start_work().unwrap();
    guard.queue_update();
    drop(work);
    let done = wait_in_background(&guard);
    assert!(done.recv_timeout(LONG).is_ok(), "did not return when idle");
    assert!(guard.start_work().is_err());
}

#[test]
fn only_one_update_can_be_queued_at_a_time() {
    let guard = guard();
    assert!(guard.queue_update());
    // A second "Update and restart" while the first runs is refused.
    assert!(!guard.queue_update());
    guard.cancel_update();
    assert!(guard.queue_update());
}

#[test]
fn a_restart_is_refused_while_work_runs_and_allowed_once_it_ends() {
    let guard = guard();
    let work = guard.start_work().unwrap();
    let refused = guard.claim_restart().unwrap_err();
    assert!(matches!(refused, Error::InvalidInput(_)), "{refused:?}");
    // The refusal claims nothing: work can still start.
    drop(guard.start_work().unwrap());
    drop(work);
    assert!(guard.claim_restart().is_ok());
}

#[test]
fn a_restart_is_refused_while_an_update_is_queued() {
    let guard = guard();
    assert!(guard.queue_update());
    let refused = guard.claim_restart().unwrap_err();
    assert!(matches!(refused, Error::UpdatePending), "{refused:?}");
}

#[test]
fn a_claimed_restart_refuses_new_work_and_a_new_update() {
    let guard = guard();
    guard.claim_restart().unwrap();
    // No job may start between the idle check and the exit.
    assert!(matches!(guard.start_work(), Err(Error::UpdatePending)));
    assert!(!guard.queue_update(), "an install must not start either");
    assert_eq!(running(&guard), 0);
}
