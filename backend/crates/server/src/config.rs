//! Process-wide settings, read once at startup from environment variables.

use std::path::PathBuf;
use std::time::Duration;

use axum::http::HeaderName;

/// Settings for the server and its workers. Every field has a default except the secrets.
/// The LLM's settings (`OPENROUTER_API_KEY`, `SIAGA_LLM_*`) are read by
/// `siaga_llm::OpenRouterConfig::from_env`.
#[derive(Clone, PartialEq)]
pub struct Config {
    /// TCP port to listen on (`PORT`, default 8080).
    pub port: u16,
    /// Git commit the binary was built from (`SIAGA_COMMIT`), shown by `/healthz`.
    pub commit: Option<String>,
    /// Postgres URL (`DATABASE_URL`). Required by the binary; tests pass their own pool.
    pub database_url: Option<String>,
    /// Pool size (`SIAGA_DB_MAX_CONNECTIONS`, default 10).
    pub db_max_connections: u32,
    /// Directory with `models/` and `calibration/`, and with `events.json` and `replay/` when there
    /// are disasters to replay (`SIAGA_DATA_DIR`).
    pub data_dir: PathBuf,
    /// Fixture files used when `data_dir` has neither a replayable event nor a model for own
    /// messages (`SIAGA_FIXTURE_DIR`).
    pub fixture_dir: PathBuf,
    /// Refuse fixture data (`SIAGA_ENV=production`).
    pub production: bool,
    /// Bearer token for `POST /v1/messages` (`SIAGA_INGEST_TOKEN`). Without it ingest answers 401.
    pub ingest_token: Option<String>,
    /// Key of the messages' dedup hash (`SIAGA_DEDUP_KEY`). Without it each process draws a random
    /// key, so a duplicate sent across a restart is stored twice.
    pub dedup_key: Option<String>,
    /// Bearer token for `GET /metrics` (`SIAGA_METRICS_TOKEN`). Without it the metrics are public:
    /// they hold no message text and no secret, only counts and latencies.
    pub metrics_token: Option<String>,
    /// The one origin CORS allows (`SIAGA_ALLOWED_ORIGIN`); none means same-origin only.
    pub allowed_origin: Option<String>,
    /// The header in which a proxy with a sign-in names the person behind a request (`SIAGA_USER_HEADER`).
    /// Only for a server that nobody reaches past that proxy: whoever does can sign as anybody.
    pub user_header: Option<HeaderName>,
    /// Runs that may be playing or paused at once (`SIAGA_MAX_RUNS`, default 5).
    pub max_runs: i64,
    /// Runs are deleted this long after creation (`SIAGA_RUN_TTL_S`, default 24 h).
    pub run_ttl: Duration,
    /// A run paused this long is stopped so it frees its slot (`SIAGA_RUN_IDLE_S`, default 30 min).
    pub run_idle: Duration,
    /// Share of below-the-line messages drawn for the audit lane (`SIAGA_AUDIT_RATE`, default 0.03).
    pub audit_rate: f64,
    /// Lease on a claimed job; an expired lease is taken again (`SIAGA_JOB_LEASE_S`, default 30).
    /// An extraction holds its lease for at least five minutes (see `extract_worker`).
    pub job_lease: Duration,
    /// Attempts before a job is parked as failed (`SIAGA_JOB_MAX_ATTEMPTS`, default 5).
    pub job_max_attempts: i32,
    /// Gate workers (`SIAGA_GATE_WORKERS`, default 2) and their batch size (`SIAGA_GATE_BATCH`, 64).
    pub gate_workers: usize,
    pub gate_batch: i64,
    /// Extraction workers (`SIAGA_EXTRACT_WORKERS`, default 4: the LLM's concurrency limit).
    pub extract_workers: usize,
    /// Queued gate jobs above which ingest answers 429 (`SIAGA_MAX_QUEUE_DEPTH`, default 20000).
    pub max_queue_depth: i64,
    /// Below the line but g at or above this goes to the LLM for promotion (`SIAGA_DOUBT_BAND`, 0.8).
    pub doubt_band: f64,
    /// Requests per minute per client IP on `/v1` (`SIAGA_RATE_PER_IP`, default 600).
    pub rate_per_ip: u32,
    /// Typed messages per minute per run (`SIAGA_TRY_PER_RUN`, default 10).
    pub try_per_run: u32,
    /// Dispatcher actions per minute per run (`SIAGA_ACTIONS_PER_RUN`, default 240).
    pub actions_per_run: u32,
    /// Run controls per minute per run (`SIAGA_CONTROLS_PER_RUN`, default 30).
    pub controls_per_run: u32,
    /// Run creations per hour per client (`SIAGA_RUNS_PER_IP_HOUR`, default 10).
    pub runs_per_ip_hour: u32,
    /// Runs playing or paused at once per client (`SIAGA_MAX_RUNS_PER_IP`, default 2).
    pub max_runs_per_ip: i64,
    /// A run still playing this long after creation is stopped (`SIAGA_RUN_MAX_PLAY_S`, default 1 h).
    pub run_max_play: Duration,
    /// A run is stopped this long after its last viewer is gone (`SIAGA_RUN_LEFT_S`, default 5 min).
    /// With 0 it goes on without one, for a desk that takes messages in while nobody looks.
    pub run_left: Option<Duration>,
    /// Open SSE streams per client (`SIAGA_MAX_STREAMS_PER_IP`, 6) and in total (`SIAGA_MAX_STREAMS`, 200).
    pub max_streams_per_ip: usize,
    pub max_streams: usize,
    /// Proxies in front of the server whose `X-Forwarded-For` entry is trusted
    /// (`SIAGA_TRUSTED_PROXIES`, default 0; Render needs 1).
    pub trusted_proxies: usize,
    /// Replay tick (`SIAGA_REPLAY_TICK_MS`, default 250).
    pub replay_tick: Duration,
    /// Use the built-in hash embedder and reference gate instead of fastembed and the core gate
    /// (`SIAGA_DEV_DOUBLES=1`). Development only: the scores mean nothing.
    pub dev_doubles: bool,
    /// GeoNames `cities15000.txt` (`SIAGA_GEONAMES_PATH`); without it there is no clustering.
    pub geonames_path: Option<PathBuf>,
    /// fastembed model cache (`SIAGA_EMBED_CACHE`, default `.fastembed_cache`).
    pub model_cache: PathBuf,
    /// This server's public address (`RENDER_EXTERNAL_URL`, which Render sets). With it the server
    /// keeps itself awake (see `keep_awake`).
    pub external_url: Option<String>,
}

impl std::fmt::Debug for Config {
    // Secrets never reach the logs.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Config")
            .field("port", &self.port)
            .field("commit", &self.commit)
            .field("database_url", &self.database_url.as_ref().map(|_| "<set>"))
            .field("data_dir", &self.data_dir)
            .field("production", &self.production)
            .field("ingest_token", &self.ingest_token.as_ref().map(|_| "<set>"))
            .field("metrics_token", &self.metrics_token.as_ref().map(|_| "<set>"))
            .field("dedup_key", &self.dedup_key.as_ref().map(|_| "<set>"))
            .field("allowed_origin", &self.allowed_origin)
            .field("max_runs", &self.max_runs)
            .field("audit_rate", &self.audit_rate)
            .field("gate_workers", &self.gate_workers)
            .field("dev_doubles", &self.dev_doubles)
            .field("geonames_path", &self.geonames_path)
            .finish_non_exhaustive()
    }
}

impl Default for Config {
    fn default() -> Self {
        Self {
            port: Self::DEFAULT_PORT,
            commit: None,
            database_url: None,
            db_max_connections: 10,
            data_dir: PathBuf::from("../data"),
            fixture_dir: PathBuf::from("../contracts/fixtures/data"),
            production: false,
            ingest_token: None,
            metrics_token: None,
            dedup_key: None,
            allowed_origin: None,
            user_header: None,
            max_runs: 5,
            run_ttl: Duration::from_secs(24 * 3600),
            run_idle: Duration::from_secs(30 * 60),
            audit_rate: 0.03,
            job_lease: Duration::from_secs(30),
            job_max_attempts: 5,
            gate_workers: 2,
            gate_batch: 64,
            extract_workers: 4,
            max_queue_depth: 20_000,
            doubt_band: 0.8,
            rate_per_ip: 600,
            try_per_run: 10,
            actions_per_run: 240,
            controls_per_run: 30,
            runs_per_ip_hour: 10,
            max_runs_per_ip: 2,
            run_max_play: Duration::from_secs(3600),
            run_left: Some(Duration::from_secs(5 * 60)),
            max_streams_per_ip: 6,
            max_streams: 200,
            trusted_proxies: 0,
            replay_tick: Duration::from_millis(250),
            dev_doubles: false,
            geonames_path: None,
            model_cache: PathBuf::from(".fastembed_cache"),
            external_url: None,
        }
    }
}

impl Config {
    pub const DEFAULT_PORT: u16 = 8080;

    /// Reads the settings from `lookup` (normally `std::env::var`).
    pub fn from_lookup(lookup: impl Fn(&str) -> Option<String>) -> Result<Self, String> {
        let get = |key: &str| lookup(key).map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
        let d = Self::default();
        Ok(Self {
            port: parse(&get, "PORT", d.port)?,
            commit: get("SIAGA_COMMIT"),
            database_url: get("DATABASE_URL"),
            db_max_connections: parse(&get, "SIAGA_DB_MAX_CONNECTIONS", d.db_max_connections)?,
            data_dir: get("SIAGA_DATA_DIR").map_or(d.data_dir, PathBuf::from),
            fixture_dir: get("SIAGA_FIXTURE_DIR").map_or(d.fixture_dir, PathBuf::from),
            production: get("SIAGA_ENV").is_some_and(|v| v == "production"),
            ingest_token: get("SIAGA_INGEST_TOKEN"),
            metrics_token: get("SIAGA_METRICS_TOKEN"),
            dedup_key: get("SIAGA_DEDUP_KEY"),
            allowed_origin: get("SIAGA_ALLOWED_ORIGIN"),
            user_header: get("SIAGA_USER_HEADER")
                .map(|name| name.parse())
                .transpose()
                .map_err(|_| "SIAGA_USER_HEADER is not the name of a header")?,
            max_runs: parse(&get, "SIAGA_MAX_RUNS", d.max_runs)?,
            run_ttl: Duration::from_secs(parse(&get, "SIAGA_RUN_TTL_S", d.run_ttl.as_secs())?),
            run_idle: Duration::from_secs(parse(&get, "SIAGA_RUN_IDLE_S", d.run_idle.as_secs())?),
            audit_rate: parse_rate(&get, "SIAGA_AUDIT_RATE", d.audit_rate)?,
            job_lease: Duration::from_secs(parse(&get, "SIAGA_JOB_LEASE_S", d.job_lease.as_secs())?),
            job_max_attempts: parse(&get, "SIAGA_JOB_MAX_ATTEMPTS", d.job_max_attempts)?,
            gate_workers: parse(&get, "SIAGA_GATE_WORKERS", d.gate_workers)?,
            gate_batch: parse(&get, "SIAGA_GATE_BATCH", d.gate_batch)?,
            extract_workers: parse(&get, "SIAGA_EXTRACT_WORKERS", d.extract_workers)?,
            max_queue_depth: parse(&get, "SIAGA_MAX_QUEUE_DEPTH", d.max_queue_depth)?,
            doubt_band: parse_rate(&get, "SIAGA_DOUBT_BAND", d.doubt_band)?,
            rate_per_ip: parse(&get, "SIAGA_RATE_PER_IP", d.rate_per_ip)?,
            try_per_run: parse(&get, "SIAGA_TRY_PER_RUN", d.try_per_run)?,
            actions_per_run: parse(&get, "SIAGA_ACTIONS_PER_RUN", d.actions_per_run)?,
            controls_per_run: parse(&get, "SIAGA_CONTROLS_PER_RUN", d.controls_per_run)?,
            runs_per_ip_hour: parse(&get, "SIAGA_RUNS_PER_IP_HOUR", d.runs_per_ip_hour)?,
            max_runs_per_ip: parse(&get, "SIAGA_MAX_RUNS_PER_IP", d.max_runs_per_ip)?,
            run_max_play: Duration::from_secs(parse(&get, "SIAGA_RUN_MAX_PLAY_S", d.run_max_play.as_secs())?),
            run_left: match parse(&get, "SIAGA_RUN_LEFT_S", 5 * 60)? {
                0 => None,
                seconds => Some(Duration::from_secs(seconds)),
            },
            max_streams_per_ip: parse(&get, "SIAGA_MAX_STREAMS_PER_IP", d.max_streams_per_ip)?,
            max_streams: parse(&get, "SIAGA_MAX_STREAMS", d.max_streams)?,
            trusted_proxies: parse(&get, "SIAGA_TRUSTED_PROXIES", d.trusted_proxies)?,
            replay_tick: Duration::from_millis(parse(
                &get,
                "SIAGA_REPLAY_TICK_MS",
                d.replay_tick.as_millis() as u64,
            )?),
            dev_doubles: get("SIAGA_DEV_DOUBLES").is_some_and(|v| v == "1" || v == "true"),
            geonames_path: get("SIAGA_GEONAMES_PATH").map(PathBuf::from),
            model_cache: get("SIAGA_EMBED_CACHE").map_or(d.model_cache, PathBuf::from),
            external_url: get("RENDER_EXTERNAL_URL"),
        })
        .and_then(Self::validated)
    }

    pub fn from_env() -> Result<Self, String> {
        Self::from_lookup(|key| std::env::var(key).ok())
    }

    fn validated(self) -> Result<Self, String> {
        if self.max_runs < 1 {
            return Err("SIAGA_MAX_RUNS must be at least 1".into());
        }
        if self.gate_batch < 1 || self.gate_batch > 500 {
            return Err("SIAGA_GATE_BATCH must be between 1 and 500".into());
        }
        if self.job_max_attempts < 1 {
            return Err("SIAGA_JOB_MAX_ATTEMPTS must be at least 1".into());
        }
        if self.rate_per_ip == 0
            || self.try_per_run == 0
            || self.actions_per_run == 0
            || self.controls_per_run == 0
            || self.runs_per_ip_hour == 0
            || self.max_runs_per_ip < 1
            || self.max_streams_per_ip == 0
            || self.max_streams == 0
        {
            return Err("rate limits must be positive".into());
        }
        if self.job_lease.is_zero() || self.replay_tick.is_zero() {
            return Err("SIAGA_JOB_LEASE_S and SIAGA_REPLAY_TICK_MS must be positive".into());
        }
        if self.production && self.dev_doubles {
            return Err("SIAGA_DEV_DOUBLES cannot be used with SIAGA_ENV=production".into());
        }
        Ok(self)
    }
}

fn parse<T: std::str::FromStr>(
    get: &impl Fn(&str) -> Option<String>,
    key: &str,
    default: T,
) -> Result<T, String> {
    match get(key) {
        None => Ok(default),
        Some(raw) => raw.parse().map_err(|_| format!("{key} is not valid: {raw:?}")),
    }
}

fn parse_rate(get: &impl Fn(&str) -> Option<String>, key: &str, default: f64) -> Result<f64, String> {
    let value: f64 = parse(get, key, default)?;
    if (0.0..=1.0).contains(&value) {
        Ok(value)
    } else {
        Err(format!("{key} must be between 0 and 1, got {value}"))
    }
}
