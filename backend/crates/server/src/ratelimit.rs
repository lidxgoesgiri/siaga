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
    /// Typed messages per client: runs are cheap, so the per-run limit alone could be sidestepped.
    try_per_ip: DefaultKeyedRateLimiter<IpAddr>,
    /// Run controls (pause, resume, stop, speed, alpha, llm) per run: each can append a snapshot.
    controls_per_run: DefaultKeyedRateLimiter<Uuid>,
    /// Run creations per client per hour.
    runs_per_ip: DefaultKeyedRateLimiter<IpAddr>,
    /// Open SSE streams per client and in total.
    streams: std::sync::Mutex<std::collections::HashMap<IpAddr, usize>>,
    max_streams_per_ip: usize,
    max_streams: usize,
    trusted_proxies: usize,
    /// Set once `X-Forwarded-For` was seen with no trusted proxy, so the warning is logged once.
    untrusted_forward_seen: std::sync::atomic::AtomicBool,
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
            try_per_ip: RateLimiter::keyed(per_minute(config.try_per_run.saturating_mul(2))),
            controls_per_run: RateLimiter::keyed(per_minute(config.controls_per_run)),
            runs_per_ip: RateLimiter::keyed(
                Quota::per_hour(NonZeroU32::new(config.runs_per_ip_hour).unwrap_or(NonZeroU32::MIN))
                    .allow_burst(NonZeroU32::new(config.runs_per_ip_hour).unwrap_or(NonZeroU32::MIN)),
            ),
            streams: std::sync::Mutex::new(std::collections::HashMap::new()),
            max_streams_per_ip: config.max_streams_per_ip,
            max_streams: config.max_streams,
            trusted_proxies: config.trusted_proxies,
            untrusted_forward_seen: std::sync::atomic::AtomicBool::new(false),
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

    pub fn check_try(&self, run_id: Uuid, ip: IpAddr) -> Result<(), AppError> {
        Self::check(&self.try_per_ip, &ip)?;
        Self::check(&self.try_per_run, &run_id)
    }

    pub fn check_control(&self, run_id: Uuid) -> Result<(), AppError> {
        Self::check(&self.controls_per_run, &run_id)
    }

    pub fn check_run_creation(&self, ip: IpAddr) -> Result<(), AppError> {
        Self::check(&self.runs_per_ip, &ip)
    }

    /// Takes a stream slot for `ip`; the slot is released when the guard drops.
    pub fn open_stream(self: &std::sync::Arc<Self>, ip: IpAddr) -> Result<StreamSlot, AppError> {
        let mut open = self.streams.lock().unwrap_or_else(|p| p.into_inner());
        let total: usize = open.values().sum();
        let mine = open.get(&ip).copied().unwrap_or(0);
        if total >= self.max_streams || mine >= self.max_streams_per_ip {
            metrics::counter!("siaga_rate_limited_total").increment(1);
            return Err(AppError::retry(
                ErrorCode::RateLimited,
                "too many open streams",
                10,
            ));
        }
        *open.entry(ip).or_insert(0) += 1;
        Ok(StreamSlot {
            limits: self.clone(),
            ip,
        })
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
        } else if headers.contains_key("x-forwarded-for")
            && !self
                .untrusted_forward_seen
                .swap(true, std::sync::atomic::Ordering::Relaxed)
        {
            // Behind a proxy with SIAGA_TRUSTED_PROXIES=0 every client shares the proxy's address,
            // so they share one per-IP limit. Said once, not per request.
            tracing::warn!(
                "X-Forwarded-For received but SIAGA_TRUSTED_PROXIES is 0: per-IP limits use the peer address \
                 (set it to the number of proxies in front of the server, 1 on Render)"
            );
        }
        peer.map(|p| p.ip())
    }

    /// Forgets keys whose limits have fully recovered.
    pub fn retain_recent(&self) {
        self.try_per_ip.retain_recent();
        self.controls_per_run.retain_recent();
        self.runs_per_ip.retain_recent();
        self.per_ip.retain_recent();
        self.try_per_run.retain_recent();
        self.actions_per_run.retain_recent();
    }
}

/// An open SSE stream's hold on its client's stream budget.
#[derive(Debug)]
pub struct StreamSlot {
    limits: std::sync::Arc<RateLimits>,
    ip: IpAddr,
}

impl Drop for StreamSlot {
    fn drop(&mut self) {
        let mut open = self.limits.streams.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(n) = open.get_mut(&self.ip) {
            *n = n.saturating_sub(1);
            if *n == 0 {
                open.remove(&self.ip);
            }
        }
    }
}

/// The key a client is limited by: its IPv4 address, or the /64 of its IPv6 address (one host
/// usually holds a whole /64, so per-address keys would be free to rotate).
pub fn limit_key(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => IpAddr::V4(v4),
            None => {
                let mut s = v6.segments();
                s[4..].fill(0);
                IpAddr::V6(std::net::Ipv6Addr::from(s))
            }
        },
        v4 => v4,
    }
}

/// The client of a request, as the `/v1` middleware found it.
#[derive(Debug, Clone, Copy)]
pub struct ClientIp(pub IpAddr);

/// The client IP of a request (see [`RateLimits::client_ip`]); unspecified when unknown.
pub fn request_ip(state: &SharedState, request: &Request) -> IpAddr {
    let peer = request.extensions().get::<ConnectInfo<SocketAddr>>().map(|c| c.0);
    limit_key(
        state
            .limits
            .client_ip(request.headers(), peer)
            .unwrap_or(IpAddr::from([0, 0, 0, 0])),
    )
}

/// Middleware: the per-IP limit on every `/v1` request.
pub async fn per_ip(State(state): State<SharedState>, mut request: Request, next: Next) -> Response {
    let ip = request_ip(&state, &request);
    if let Err(error) = RateLimits::check(&state.limits.per_ip, &ip) {
        return error.into_response();
    }
    request.extensions_mut().insert(ClientIp(ip));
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
