//! The Siaga API server: HTTP routes, the SSE stream and the workers.
//!
//! Every route follows `contracts/openapi.yaml`; every body is a type from `siaga-contract`.

use std::sync::Arc;

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use siaga_contract::{ApiError, ErrorCode, Health, HealthStatus};
use uuid::Uuid;

/// Process-wide settings read once at startup.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Config {
    /// TCP port to listen on (`PORT`, default 8080).
    pub port: u16,
    /// Git commit the binary was built from (`SIAGA_COMMIT`), shown by `/healthz`.
    pub commit: Option<String>,
}

impl Config {
    pub const DEFAULT_PORT: u16 = 8080;

    /// Reads the settings from `lookup` (normally `std::env::var`).
    pub fn from_lookup(lookup: impl Fn(&str) -> Option<String>) -> Result<Self, String> {
        let port = match lookup("PORT") {
            None => Self::DEFAULT_PORT,
            Some(raw) => raw
                .trim()
                .parse()
                .map_err(|_| format!("PORT must be a port number, got {raw:?}"))?,
        };
        let commit = lookup("SIAGA_COMMIT")
            .map(|c| c.trim().to_owned())
            .filter(|c| !c.is_empty());
        Ok(Self { port, commit })
    }

    pub fn from_env() -> Result<Self, String> {
        Self::from_lookup(|key| std::env::var(key).ok())
    }
}

/// State shared by every handler.
#[derive(Debug)]
pub struct AppState {
    pub config: Config,
}

/// The HTTP application.
pub fn router(state: AppState) -> Router {
    Router::new()
        .route("/healthz", get(healthz))
        .fallback(not_found)
        .with_state(Arc::new(state))
}

async fn healthz(State(state): State<Arc<AppState>>) -> Json<Health> {
    Json(Health {
        status: HealthStatus::Ok,
        version: env!("CARGO_PKG_VERSION").to_owned(),
        commit: state.config.commit.clone(),
    })
}

async fn not_found() -> Response {
    api_error(ErrorCode::NotFound, "no such route")
}

/// An error response in the shared format of `contracts/schemas/api/error.schema.json`.
pub fn api_error(code: ErrorCode, message: &str) -> Response {
    let status = StatusCode::from_u16(code.http_status()).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    let body = ApiError {
        code,
        message: message.to_owned(),
        request_id: Uuid::now_v7().to_string(),
        retry_after_s: None,
    };
    (status, Json(body)).into_response()
}
