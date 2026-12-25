use std::net::SocketAddr;
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use metrics_exporter_prometheus::PrometheusBuilder;
use siaga_core::{ClassifierGate, Embedder, Extractor, FastEmbedder, Gate};
use siaga_server::catalog::{Catalog, GateFactory};
use siaga_server::dev::{HashEmbedder, OffExtractor};
use siaga_server::{AppState, Config, MIGRATOR, Parts, Workers, keep_awake, router, spawn_workers};
use sqlx::postgres::PgPoolOptions;
use tokio_util::sync::CancellationToken;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> ExitCode {
    tracing_subscriber::fmt()
        .json()
        .with_current_span(true)
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")))
        .init();
    match serve().await {
        Ok(()) => {
            tracing::info!("stopped");
            ExitCode::SUCCESS
        }
        Err(message) => {
            tracing::error!(%message, "server failed");
            ExitCode::FAILURE
        }
    }
}

async fn serve() -> Result<(), String> {
    let config = Config::from_env()?;
    tracing::info!(config = ?config, "configuration");
    let metrics = PrometheusBuilder::new()
        .set_buckets(&[
            0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0,
        ])
        .map_err(|e| e.to_string())?
        .install_recorder()
        .map_err(|e| format!("metrics: {e}"))?;

    let url = config.database_url.clone().ok_or("DATABASE_URL is not set")?;
    let pool = connect(&url, config.db_max_connections).await?;
    MIGRATOR
        .run(&pool)
        .await
        .map_err(|e| format!("migrations: {e}"))?;

    // The real gate in every mode: with SIAGA_DEV_DOUBLES only the embedder is a stand-in.
    let factory: Box<GateFactory> =
        Box::new(
            |model, calibration| Ok(Arc::new(ClassifierGate::new(model, calibration)?) as Arc<dyn Gate>),
        );
    let catalog = Catalog::load(&config.data_dir, &config.fixture_dir, config.production, &factory)?;
    tracing::info!(
        events = catalog.events.len(),
        fixture = catalog.fixture,
        "catalog loaded"
    );

    let embedder: Arc<dyn Embedder> = if config.dev_doubles {
        tracing::warn!("SIAGA_DEV_DOUBLES: hash embedder and no LLM; scores are meaningless");
        let dim = catalog.events.values().next().map_or(384, |e| e.gate.dim());
        Arc::new(HashEmbedder::new(dim))
    } else {
        Arc::new(
            FastEmbedder::start(&config.model_cache, config.gate_batch as usize)
                .map_err(|e| format!("embedder: {e}"))?,
        )
    };
    // Ends the extractor's waits for rate-limit slots when the server stops.
    let llm_shutdown = CancellationToken::new();
    let extractor: Arc<dyn Extractor> = if config.dev_doubles {
        Arc::new(OffExtractor::new())
    } else {
        // The config reads the providers' keys and models and the SIAGA_LLM_* limits. Without a key
        // every call reports `breaker` (reason `auth`): the gate is unaffected.
        let llm = siaga_llm::LlmConfig::from_env();
        if llm.routes.is_empty() {
            tracing::warn!(
                "no LLM key (ADAPTION_API_KEY, GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY \
                 with SIAGA_LLM_MODEL): extraction is off, the gate is unaffected"
            );
        } else {
            let routes: Vec<String> = llm
                .routes
                .iter()
                .map(|r| format!("{}:{}", r.provider.name(), r.model))
                .collect();
            tracing::info!(?routes, "LLM routes, asked in this order");
        }
        // Daily and per-run counts in Postgres, so a restart cannot hand the quota out again.
        let ledger = Arc::new(siaga_server::llm_quota::PgQuotaLedger::new(pool.clone()));
        // The state a run sees right after a restart starts from the ledger, not a fresh quota.
        let (day_used, runs_used) = ledger
            .counts(chrono::Utc::now().date_naive())
            .await
            .map_err(|e| format!("llm counts: {e}"))?;
        // Answers there too, so a restart does not spend the quota on texts already answered.
        let answers = Arc::new(siaga_server::llm_answers::PgAnswerStore::new(pool.clone()));
        let extractor = siaga_llm::LlmExtractor::new(llm)
            .with_ledger(ledger)
            .with_store(answers)
            .with_shutdown(llm_shutdown.clone());
        extractor.restore_counts(day_used, &runs_used);
        tracing::info!(day_used, runs = runs_used.len(), "LLM counts restored");
        Arc::new(extractor)
    };
    let geo = match &config.geonames_path {
        Some(path) => {
            let geocoder = siaga_geo::GeoNamesGeocoder::load(path).map_err(|e| format!("geonames: {e}"))?;
            let cluster = siaga_geo::ClusterConfig::default();
            Some((
                Arc::new(geocoder) as Arc<dyn siaga_core::Geocoder>,
                Box::new(move || {
                    Box::new(siaga_geo::OnlineClusterer::new(cluster)) as Box<dyn siaga_core::Clusterer>
                }) as Box<siaga_server::state::ClustererFactory>,
            ))
        }
        None => {
            tracing::warn!("SIAGA_GEONAMES_PATH is not set: no geocoding or incidents");
            None
        }
    };

    let port = config.port;
    let workers = Workers::from_config(&config);
    let state = AppState::new(Parts {
        config,
        pool,
        catalog,
        embedder,
        extractor,
        geo,
        metrics: Some(metrics),
    });
    siaga_server::sync_reference_data(&state)
        .await
        .map_err(|e| format!("reference data: {e}"))?;
    siaga_server::restore_llm_modes(&state)
        .await
        .map_err(|e| format!("llm modes: {e}"))?;

    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port))
        .await
        .map_err(|e| format!("cannot listen on {port}: {e}"))?;
    tracing::info!(port, commit = state.config.commit.as_deref(), "listening");

    let mut tasks = spawn_workers(&state, workers);
    tasks.spawn(keep_awake::run(
        state.config.external_url.clone(),
        keep_awake::EVERY,
        keep_awake::UNTIL,
        state.shutdown.clone(),
    ));
    let stopping = state.shutdown.clone();
    tokio::spawn(async move {
        stopping.cancelled().await;
        llm_shutdown.cancel();
    });
    let shutdown = state.shutdown.clone();
    let app = router(state.clone()).into_make_service_with_connect_info::<SocketAddr>();
    let served = axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            shutdown_signal().await;
            shutdown.cancel();
        })
        .await;
    state.shutdown.cancel();
    // Drain: workers finish their claimed batch; anything left keeps its lease and is taken again.
    let drained = tokio::time::timeout(Duration::from_secs(25), async {
        while tasks.join_next().await.is_some() {}
    })
    .await;
    if drained.is_err() {
        tracing::warn!("workers did not drain in time; their leases will expire");
    }
    state.pool.close().await;
    served.map_err(|e| format!("server: {e}"))
}

async fn connect(url: &str, max: u32) -> Result<sqlx::PgPool, String> {
    let mut delay = Duration::from_millis(500);
    for attempt in 1..=10 {
        match PgPoolOptions::new()
            .max_connections(max)
            .acquire_timeout(Duration::from_secs(5))
            .connect(url)
            .await
        {
            Ok(pool) => return Ok(pool),
            Err(error) => {
                tracing::warn!(%error, attempt, "database not reachable yet");
                tokio::time::sleep(delay).await;
                delay = (delay * 2).min(Duration::from_secs(10));
            }
        }
    }
    Err("database not reachable".into())
}

/// Resolves on Ctrl-C or SIGTERM (what Render sends before stopping an instance).
async fn shutdown_signal() {
    let ctrl_c = async {
        if let Err(error) = tokio::signal::ctrl_c().await {
            tracing::error!(%error, "cannot listen for Ctrl-C");
            std::future::pending::<()>().await;
        }
    };
    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(error) => {
                tracing::error!(%error, "cannot listen for SIGTERM");
                std::future::pending::<()>().await;
            }
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        () = ctrl_c => {}
        () = terminate => {}
    }
    tracing::info!("shutdown signal received");
}
