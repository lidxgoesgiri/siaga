//! Requests the server sends to its own public address. Render's free plan puts a service to sleep
//! after 15 minutes without a request from outside, and then refuses most of those that would wake it.

use std::time::Duration;

use chrono::{DateTime, NaiveDate, Utc};
use reqwest::header::USER_AGENT;
use tokio_util::sync::CancellationToken;

pub const EVERY: Duration = Duration::from_secs(5 * 60);
/// January 10, 2027, 00:00 WIB, the day after the hackathon's winners are announced. A server that
/// never sleeps uses up the month's free hours of its database and of Render.
pub const UNTIL: DateTime<Utc> = NaiveDate::from_ymd_opt(2027, 1, 9)
    .expect("a date")
    .and_hms_opt(17, 0, 0)
    .expect("a time")
    .and_utc();
const TIMEOUT: Duration = Duration::from_secs(30);

/// Asks `external_url` for `/healthz` once per `every`, until `until` or the shutdown. A failed ping
/// is only logged. Without an address, or after the end, there is nothing to do.
pub async fn run(
    external_url: Option<String>,
    every: Duration,
    until: DateTime<Utc>,
    shutdown: CancellationToken,
) {
    let (Some(external_url), Ok(left)) = (external_url, (until - Utc::now()).to_std()) else {
        return;
    };
    let url = format!("{}/healthz", external_url.trim_end_matches('/'));
    tracing::info!(url, %until, "keep-awake pings on");
    let http = reqwest::Client::new();
    let pings = async {
        loop {
            tokio::time::sleep(every).await;
            // Cloudflare, in front of Render, may challenge a request without a User-Agent.
            let ping = http.get(&url).header(USER_AGENT, "siaga-keep-awake");
            let answer = ping.timeout(TIMEOUT).send().await;
            if let Err(error) = answer.and_then(reqwest::Response::error_for_status) {
                // In full: the short form names no cause.
                tracing::warn!(?error, "keep-awake ping failed");
            }
        }
    };
    // Both ends also cut off a ping under way: the shutdown waits for this task.
    let _ = tokio::time::timeout(left, shutdown.run_until_cancelled(pings)).await;
}
