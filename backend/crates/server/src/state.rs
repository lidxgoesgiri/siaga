//! State shared by handlers and workers.

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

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

/// How often the server looks for work nobody told it about while no run is live: a run of another
/// process, a retry, an expired lease. A new run and new jobs wake it at once. A hosted database
/// limits what is read from it in a month, and most of the time no run is live.
pub const IDLE_POLL: Duration = Duration::from_secs(10);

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

/// Embeddings the gate computed for messages that may be clustered later, so the clustering does
/// not embed the same text a second time on a small CPU. Bounded: the oldest entries go first, and
/// a message whose embedding is gone is simply embedded again.
#[derive(Debug, Default)]
pub struct EmbeddingCache {
    inner: Mutex<Embeddings>,
}

/// The vectors by message, and the message ids oldest first.
type Embeddings = (HashMap<Uuid, Vec<f32>>, VecDeque<Uuid>);

impl EmbeddingCache {
    /// About 3 MB of 384-dimension vectors.
    pub const CAPACITY: usize = 2048;

    pub fn put(&self, message_id: Uuid, embedding: Vec<f32>) {
        let mut guard = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        let (map, order) = &mut *guard;
        if map.insert(message_id, embedding).is_none() {
            order.push_back(message_id);
        }
        while map.len() > Self::CAPACITY {
            match order.pop_front() {
                Some(oldest) => {
                    map.remove(&oldest);
                }
                None => break,
            }
        }
    }

    /// Takes the embedding out: the clustering is its only reader.
    pub fn take(&self, message_id: Uuid) -> Option<Vec<f32>> {
        let mut guard = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        let (map, order) = &mut *guard;
        let found = map.remove(&message_id);
        if found.is_some() {
            order.retain(|id| *id != message_id);
        }
        found
    }

    pub fn len(&self) -> usize {
        self.inner.lock().unwrap_or_else(|p| p.into_inner()).0.len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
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
    /// Gate embeddings waiting for the clustering of the same message.
    pub embeddings: EmbeddingCache,
    /// Woken when jobs are enqueued (in this process or, through LISTEN, in another).
    pub jobs_ready: Notify,
    /// Woken when this process creates a run.
    pub run_started: Notify,
    /// Whether a run is live, as the guarantee ticker last saw it; true until it has looked.
    pub live: AtomicBool,
    pub shutdown: CancellationToken,
    pub metrics: Option<PrometheusHandle>,
    pub limits: Arc<RateLimits>,
    /// Queued gate jobs, sampled every second; ingest answers 429 above the limit.
    pub queue_depth: AtomicI64,
    /// Salt for the IP hashes stored with runs; random per process.
    pub ip_salt: [u8; 32],
    /// Key of the messages' dedup hash: SHA-256 of `SIAGA_DEDUP_KEY`, or random per process.
    pub dedup_key: [u8; 32],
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
        let dedup_key = match parts.config.dedup_key.as_deref() {
            Some(key) => {
                use sha2::Digest;
                sha2::Sha256::digest(key.as_bytes()).into()
            }
            None => rand::random(),
        };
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
            embeddings: EmbeddingCache::default(),
            jobs_ready: Notify::new(),
            run_started: Notify::new(),
            live: AtomicBool::new(true),
            shutdown: CancellationToken::new(),
            metrics: parts.metrics,
            queue_depth: AtomicI64::new(0),
            ip_salt: rand::random(),
            dedup_key,
        })
    }

    /// How long a worker waits to be woken before it looks for jobs by itself.
    pub fn job_poll(&self) -> Duration {
        if self.live.load(Ordering::Relaxed) {
            Duration::from_millis(500)
        } else {
            IDLE_POLL
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_embedding_cache_is_bounded_and_hands_each_vector_out_once() {
        let cache = EmbeddingCache::default();
        let ids: Vec<Uuid> = (0..EmbeddingCache::CAPACITY + 2)
            .map(|_| Uuid::now_v7())
            .collect();
        for (i, id) in ids.iter().enumerate() {
            cache.put(*id, vec![i as f32]);
        }
        assert_eq!(cache.len(), EmbeddingCache::CAPACITY);
        // The two oldest went first.
        assert_eq!(cache.take(ids[0]), None);
        assert_eq!(cache.take(ids[1]), None);
        assert_eq!(cache.take(ids[2]), Some(vec![2.0]));
        assert_eq!(cache.take(ids[2]), None);
        assert_eq!(cache.len(), EmbeddingCache::CAPACITY - 1);
    }
}
