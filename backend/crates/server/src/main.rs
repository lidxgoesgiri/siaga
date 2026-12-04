use std::net::SocketAddr;
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use metrics_exporter_prometheus::PrometheusBuilder;
use siaga_core::{ClassifierGate, Embedder, Extractor, FastEmbedder, Gate};
use siaga_server::catalog::{Catalog, GateFactory};
use siaga_server::dev::{HashEmbedder, OffExtractor, ReferenceGate};
use siaga_server::{AppState, Config, MIGRATOR, Parts, Workers, router, spawn_workers};
use sqlx::postgres::PgPoolOptions;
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

    let factory: Box<GateFactory> = if config.dev_doubles {
        tracing::warn!("SIAGA_DEV_DOUBLES: hash embedder and reference gate; scores are meaningless");
        Box::new(|model, calibration| Ok(Arc::new(ReferenceGate::new(model, calibration)?) as Arc<dyn Gate>))
    } else {
        Box::new(|model, calibration| Ok(Arc::new(ClassifierGate::new(model, calibration)?) as Arc<dyn Gate>))
    };
    let catalog = Catalog::load(&config.data_dir, &config.fixture_dir, config.production, &factory)?;
    tracing::info!(
        events = catalog.events.len(),
        fixture = catalog.fixture,
        "catalog loaded"
    );

    let embedder: Arc<dyn Embedder> = if config.dev_doubles {
        let dim = catalog.events.values().next().map_or(384, |e| e.gate.dim());
        Arc::new(HashEmbedder::new(dim))
    } else {
        Arc::new(FastEmbedder::start(&config.model_cache, 32).map_err(|e| format!("embedder: {e}"))?)
    };
    let extractor: Arc<dyn Extractor> = match &config.openrouter_key {
        Some(key) => Arc::new(siaga_llm::OpenRouterExtractor::new(siaga_llm::OpenRouterConfig {
            base_url: config.llm_base_url.clone(),
            model: config.llm_model.clone(),
            api_key: Some(key.clone()),
            limits: siaga_llm::Limits {
                per_minute: config.llm_per_minute,
                concurrent: u32::try_from(config.extract_workers).unwrap_or(4),
                per_run: config.llm_per_run,
                per_day: config.llm_per_day,
                max_retries: 2,
            },
        })),
        None => {
            tracing::warn!("OPENROUTER_API_KEY is not set: extraction is off, the gate is unaffected");
            Arc::new(OffExtractor::new())
        }
    };
    let geo = match &config.geonames_path {
        Some(path) => {
            let geocoder = siaga_geo::GeoNamesGeocoder::load(path).map_err(|e| format!("geonames: {e}"))?;
            let cluster = siaga_geo::ClusterConfig {
                radius_km: 10.0,
                window_s: 6.0 * 3600.0,
                duplicate_similarity: 0.9,
            };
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
