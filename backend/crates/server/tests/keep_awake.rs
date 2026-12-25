//! The requests the server sends to its own address on Render. They need no database.

#![allow(clippy::unwrap_used)]

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use axum::Router;
use axum::routing::get;
use chrono::{DateTime, TimeDelta, Utc};
use siaga_server::{Config, keep_awake};
use tokio::net::TcpListener;
use tokio::time::{sleep, timeout};
use tokio_util::sync::CancellationToken;

const EVERY: Duration = Duration::from_millis(20);
/// Longer than any step here takes, shorter than the 30 seconds a ping may take.
const SOON: Duration = Duration::from_secs(5);

fn in_an_hour() -> DateTime<Utc> {
    Utc::now() + TimeDelta::hours(1)
}

/// The setting as Render would fill it in, with the address of a listener on this machine.
fn address(listener: &TcpListener) -> Option<String> {
    let url = format!("http://{}", listener.local_addr().unwrap());
    let config = Config::from_lookup(|key| (key == "RENDER_EXTERNAL_URL").then(|| url.clone())).unwrap();
    assert_eq!(config.external_url, Some(url));
    config.external_url
}

#[tokio::test]
async fn without_an_address_it_ends_at_once() {
    let unset = Config::from_lookup(|_| None).unwrap().external_url;
    assert_eq!(unset, None);
    timeout(
        SOON,
        keep_awake::run(unset, EVERY, in_an_hour(), CancellationToken::new()),
    )
    .await
    .expect("nothing to do without an address");
}

#[tokio::test]
async fn it_asks_healthz_until_the_end_and_not_after() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = address(&listener);
    let pings = Arc::new(AtomicUsize::new(0));
    let counter = pings.clone();
    let app = Router::new().route(
        "/healthz",
        get(move || async move {
            counter.fetch_add(1, Ordering::Relaxed);
        }),
    );
    tokio::spawn(async move { axum::serve(listener, app).await });

    let until = Utc::now() + TimeDelta::milliseconds(500);
    let run = || keep_awake::run(url.clone(), EVERY, until, CancellationToken::new());
    timeout(SOON, run()).await.expect("ends by itself");
    assert!(Utc::now() >= until, "ended before its time");
    // A ping cut off by the end may still be on its way to the counter.
    sleep(Duration::from_millis(100)).await;
    let seen = pings.load(Ordering::Relaxed);
    assert!(seen >= 2, "{seen} pings before the end");

    // A server started after the end.
    timeout(SOON, run()).await.expect("nothing to do after the end");
    sleep(Duration::from_millis(100)).await;
    assert_eq!(pings.load(Ordering::Relaxed), seen, "pinged after the end");
}

#[tokio::test]
async fn a_failed_ping_does_not_stop_the_next() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let task = tokio::spawn(keep_awake::run(
        address(&listener),
        EVERY,
        in_an_hour(),
        CancellationToken::new(),
    ));
    for ping in 1..=3 {
        let connection = timeout(SOON, listener.accept())
            .await
            .unwrap_or_else(|_| panic!("ping {ping} did not come"));
        // Closed without an answer.
        drop(connection);
    }
    assert!(!task.is_finished());
}

#[tokio::test]
async fn the_shutdown_does_not_wait_for_a_ping() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let shutdown = CancellationToken::new();
    let task = tokio::spawn(keep_awake::run(
        address(&listener),
        EVERY,
        in_an_hour(),
        shutdown.clone(),
    ));
    // Kept open, never answered.
    let _connection = timeout(SOON, listener.accept()).await.expect("a ping");
    shutdown.cancel();
    timeout(SOON, task).await.expect("ends with the server").unwrap();
}
