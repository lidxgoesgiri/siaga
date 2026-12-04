//! Rate limits per client IP and per run (GCRA, through `governor`), answered with 429,
//! `Retry-After` and the API's error body.

use std::net::{IpAddr, SocketAddr};
use std::num::NonZeroU32;
use std::time::Duration;

use axum::extract::{ConnectInfo, Request, State};
use axum::http::HeaderMap;
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use governor::clock::{Clock, DefaultClock};
use governor::{DefaultKeyedRateLimiter, Quota, RateLimiter};
use siaga_contract::ErrorCode;
use uuid::Uuid;

use crate::config::Config;
use crate::error::AppError;
use crate::state::SharedState;

#[derive(Debug)]
pub struct RateLimits {
    per_ip: DefaultKeyedRateLimiter<IpAddr>,
    try_per_run: DefaultKeyedRateLimiter<Uuid>,
    actions_per_run: DefaultKeyedRateLimiter<Uuid>,
    trusted_proxies: usize,
}

fn per_minute(n: u32) -> Quota {
    let n = NonZeroU32::new(n).unwrap_or(NonZeroU32::MIN);
    Quota::per_minute(n).allow_burst(n)
}

impl RateLimits {
    pub fn new(config: &Config) -> Self {
        Self {
            per_ip: RateLimiter::keyed(per_minute(config.rate_per_ip)),
            try_per_run: RateLimiter::keyed(per_minute(config.try_per_run)),
            actions_per_run: RateLimiter::keyed(per_minute(config.actions_per_run)),
            trusted_proxies: config.trusted_proxies,
        }
    }

    fn check<K: std::hash::Hash + Eq + Clone>(
        limiter: &DefaultKeyedRateLimiter<K>,
        key: &K,
    ) -> Result<(), AppError> {
        limiter.check_key(key).map_err(|not_until| {
            let wait = not_until.wait_time_from(DefaultClock::default().now());
            metrics::counter!("siaga_rate_limited_total").increment(1);
            AppError::retry(
                ErrorCode::RateLimited,
                "too many requests",
                wait.as_secs() + u64::from(wait.subsec_nanos() > 0),
            )
        })
    }

    pub fn check_try(&self, run_id: Uuid) -> Result<(), AppError> {
        Self::check(&self.try_per_run, &run_id)
    }

    pub fn check_action(&self, run_id: Uuid) -> Result<(), AppError> {
        Self::check(&self.actions_per_run, &run_id)
    }

    /// The client's address: the peer, or with `n` trusted proxies the n-th `X-Forwarded-For` entry
    /// from the right (entries further left are set by the client and cannot be trusted).
    pub fn client_ip(&self, headers: &HeaderMap, peer: Option<SocketAddr>) -> Option<IpAddr> {
        if self.trusted_proxies > 0 {
            let forwarded: Vec<IpAddr> = headers
                .get_all("x-forwarded-for")
                .iter()
                .filter_map(|v| v.to_str().ok())
                .flat_map(|v| v.split(','))
                .filter_map(|s| s.trim().parse().ok())
                .collect();
            if let Some(ip) = forwarded
                .len()
                .checked_sub(self.trusted_proxies)
                .and_then(|i| forwarded.get(i))
            {
                return Some(*ip);
            }
        }
        peer.map(|p| p.ip())
    }

    /// Forgets keys whose limits have fully recovered.
    pub fn retain_recent(&self) {
        self.per_ip.retain_recent();
        self.try_per_run.retain_recent();
        self.actions_per_run.retain_recent();
    }
}

/// The client IP of a request (see [`RateLimits::client_ip`]); unspecified when unknown.
pub fn request_ip(state: &SharedState, request: &Request) -> IpAddr {
    let peer = request.extensions().get::<ConnectInfo<SocketAddr>>().map(|c| c.0);
    state
        .limits
        .client_ip(request.headers(), peer)
        .unwrap_or(IpAddr::from([0, 0, 0, 0]))
}

/// Middleware: the per-IP limit on every `/v1` request.
pub async fn per_ip(State(state): State<SharedState>, request: Request, next: Next) -> Response {
    let ip = request_ip(&state, &request);
    if let Err(error) = RateLimits::check(&state.limits.per_ip, &ip) {
        return error.into_response();
    }
    next.run(request).await
}

/// Housekeeping for the limiters' memory.
pub async fn prune(state: SharedState) {
    let mut interval = tokio::time::interval(Duration::from_secs(60));
    loop {
        tokio::select! {
            _ = interval.tick() => state.limits.retain_recent(),
            () = state.shutdown.cancelled() => break,
        }
    }
}
