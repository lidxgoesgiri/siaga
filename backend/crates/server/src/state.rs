//! State shared by handlers and workers.

use std::collections::HashMap;
use std::sync::atomic::AtomicI64;
use std::sync::{Arc, Mutex};

use metrics_exporter_prometheus::PrometheusHandle;
use siaga_core::{Clusterer, Embedder, Extractor, Geocoder};
use sqlx::PgPool;
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use crate::catalog::Catalog;
use crate::config::Config;
use crate::hub::EventHub;
use crate::ratelimit::RateLimits;

/// Builds one clusterer per run.
pub type ClustererFactory = dyn Fn() -> Box<dyn Clusterer> + Send + Sync;

/// Geocoding and clustering; absent when no GeoNames file is configured.
pub struct Geo {
    pub geocoder: Arc<dyn Geocoder>,
    pub new_clusterer: Box<ClustererFactory>,
    /// Clusterers of the runs seen by this process.
    pub clusterers: Mutex<HashMap<Uuid, Box<dyn Clusterer>>>,
}

impl std::fmt::Debug for Geo {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Geo").finish_non_exhaustive()
    }
}

/// Everything a handler or worker needs.
pub struct AppState {
    pub config: Config,
    pub pool: PgPool,
    pub catalog: Arc<Catalog>,
    pub embedder: Arc<dyn Embedder>,
    pub extractor: Arc<dyn Extractor>,
    pub geo: Option<Geo>,
    pub hub: EventHub,
    /// Woken when jobs are enqueued (in this process or, through LISTEN, in another).
    pub jobs_ready: Notify,
    pub shutdown: CancellationToken,
    pub metrics: Option<PrometheusHandle>,
    pub limits: Arc<RateLimits>,
    /// Queued gate jobs, sampled every second; ingest answers 429 above the limit.
    pub queue_depth: AtomicI64,
    /// Salt for the IP hashes stored with runs; random per process.
    pub ip_salt: [u8; 32],
}

impl std::fmt::Debug for AppState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AppState")
            .field("config", &self.config)
            .field("catalog", &self.catalog)
            .finish_non_exhaustive()
    }
}

pub type SharedState = Arc<AppState>;

/// The parts a deployment chooses; everything else comes from the config.
pub struct Parts {
    pub config: Config,
    pub pool: PgPool,
    pub catalog: Catalog,
    pub embedder: Arc<dyn Embedder>,
    pub extractor: Arc<dyn Extractor>,
    pub geo: Option<(Arc<dyn Geocoder>, Box<ClustererFactory>)>,
    pub metrics: Option<PrometheusHandle>,
}

impl std::fmt::Debug for Parts {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Parts")
            .field("config", &self.config)
            .finish_non_exhaustive()
    }
}

impl AppState {
    pub fn new(parts: Parts) -> SharedState {
        let limits = Arc::new(RateLimits::new(&parts.config));
        Arc::new(Self {
            limits,
            config: parts.config,
            pool: parts.pool,
            catalog: Arc::new(parts.catalog),
            embedder: parts.embedder,
            extractor: parts.extractor,
            geo: parts.geo.map(|(geocoder, new_clusterer)| Geo {
                geocoder,
                new_clusterer,
                clusterers: Mutex::new(HashMap::new()),
            }),
            hub: EventHub::default(),
            jobs_ready: Notify::new(),
            shutdown: CancellationToken::new(),
            metrics: parts.metrics,
            queue_depth: AtomicI64::new(0),
            ip_salt: rand::random(),
        })
    }
}
