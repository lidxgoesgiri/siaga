//! The one error format of the API (`contracts/schemas/api/error.schema.json`) and request ids.

use axum::Json;
use axum::extract::Request;
use axum::http::{HeaderValue, StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use siaga_contract::{ApiError, ErrorCode};
use uuid::Uuid;

tokio::task_local! {
    static REQUEST_ID: String;
}

/// The id of the request being handled, or a fresh one outside a request.
pub fn current_request_id() -> String {
    REQUEST_ID
        .try_with(Clone::clone)
        .unwrap_or_else(|_| Uuid::now_v7().to_string())
}

/// Gives every request an id: in the `x-request-id` response header, in error bodies and in logs.
pub async fn request_id(request: Request, next: Next) -> Response {
    let id = Uuid::now_v7().to_string();
    let span = tracing::info_span!(
        "request",
        request_id = %id,
        method = %request.method(),
        path = %request.uri().path(),
    );
    let started = std::time::Instant::now();
    let mut response = REQUEST_ID
        .scope(
            id.clone(),
            tracing::Instrument::instrument(next.run(request), span.clone()),
        )
        .await;
    if let Ok(value) = HeaderValue::from_str(&id) {
        response.headers_mut().insert("x-request-id", value);
    }
    let status = response.status().as_u16();
    span.in_scope(|| {
        if status >= 500 {
            tracing::error!(
                status,
                elapsed_ms = started.elapsed().as_secs_f64() * 1e3,
                "request failed"
            );
        } else {
            tracing::debug!(
                status,
                elapsed_ms = started.elapsed().as_secs_f64() * 1e3,
                "request"
            );
        }
    });
    response
}

/// An error a handler returns; rendered as an [`ApiError`] body with the matching status.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("{message}")]
    Api {
        code: ErrorCode,
        message: String,
        retry_after_s: Option<u64>,
    },
    #[error("database error: {0}")]
    Db(#[from] sqlx::Error),
    #[error("{0}")]
    Internal(String),
}

pub type AppResult<T> = Result<T, AppError>;

impl AppError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self::Api {
            code,
            message: message.into(),
            retry_after_s: None,
        }
    }

    pub fn bad_request(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::BadRequest, message)
    }

    pub fn not_found(what: &str) -> Self {
        Self::new(ErrorCode::NotFound, format!("no such {what}"))
    }

    pub fn conflict(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Conflict, message)
    }

    pub fn unprocessable(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Unprocessable, message)
    }

    pub fn too_large(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::PayloadTooLarge, message)
    }

    pub fn retry(code: ErrorCode, message: impl Into<String>, retry_after_s: u64) -> Self {
        Self::Api {
            code,
            message: message.into(),
            retry_after_s: Some(retry_after_s.max(1)),
        }
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::Internal(message.into())
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        match self {
            AppError::Api {
                code,
                message,
                retry_after_s,
            } => error_response(code, &message, retry_after_s),
            AppError::Db(error) => {
                if is_unavailable(&error) {
                    tracing::warn!(%error, "database unavailable");
                    error_response(ErrorCode::Unavailable, "the database is unavailable", Some(5))
                } else {
                    tracing::error!(%error, "database error");
                    error_response(ErrorCode::Internal, "internal error", None)
                }
            }
            AppError::Internal(message) => {
                tracing::error!(%message, "internal error");
                error_response(ErrorCode::Internal, "internal error", None)
            }
        }
    }
}

fn is_unavailable(error: &sqlx::Error) -> bool {
    matches!(
        error,
        sqlx::Error::PoolTimedOut | sqlx::Error::PoolClosed | sqlx::Error::Io(_) | sqlx::Error::Tls(_)
    )
}

/// An error response in the shared format, with `Retry-After` when given.
pub fn error_response(code: ErrorCode, message: &str, retry_after_s: Option<u64>) -> Response {
    let status = StatusCode::from_u16(code.http_status()).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    let body = ApiError {
        code,
        message: message.to_owned(),
        request_id: current_request_id(),
        retry_after_s,
    };
    let mut response = (status, Json(body)).into_response();
    if let Some(seconds) = retry_after_s {
        response
            .headers_mut()
            .insert(header::RETRY_AFTER, HeaderValue::from(seconds));
    }
    if code == ErrorCode::Unauthorized {
        response
            .headers_mut()
            .insert(header::WWW_AUTHENTICATE, HeaderValue::from_static("Bearer"));
    }
    response
}

/// Kept for callers of the bootstrap API.
pub fn api_error(code: ErrorCode, message: &str) -> Response {
    error_response(code, message, None)
}
