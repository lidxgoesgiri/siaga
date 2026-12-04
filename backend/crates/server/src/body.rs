//! JSON request bodies with errors in the API's format.

use axum::body::Bytes;
use axum::extract::rejection::BytesRejection;
use axum::extract::{FromRequest, Request};
use axum::http::StatusCode;
use serde::de::DeserializeOwned;

use crate::error::AppError;

/// Largest request body: 1 MB.
pub const MAX_BODY_BYTES: usize = 1024 * 1024;

/// Like `axum::Json`, but a body over the limit is a 413 and a malformed body a 400, both as
/// [`ApiError`](siaga_contract::ApiError) bodies.
#[derive(Debug)]
pub struct JsonBody<T>(pub T);

impl<S, T> FromRequest<S> for JsonBody<T>
where
    S: Send + Sync,
    T: DeserializeOwned,
{
    type Rejection = AppError;

    async fn from_request(request: Request, state: &S) -> Result<Self, Self::Rejection> {
        let bytes = Bytes::from_request(request, state).await.map_err(reject)?;
        parse(&bytes).map(JsonBody)
    }
}

/// Parses a JSON body, naming the problem without echoing the input.
pub fn parse<T: DeserializeOwned>(bytes: &[u8]) -> Result<T, AppError> {
    serde_json::from_slice(bytes).map_err(|error| {
        let what = match error.classify() {
            serde_json::error::Category::Syntax | serde_json::error::Category::Eof => "malformed JSON",
            serde_json::error::Category::Data => "body does not match its schema",
            serde_json::error::Category::Io => "unreadable body",
        };
        AppError::bad_request(format!("{what}: {error}"))
    })
}

fn reject(rejection: BytesRejection) -> AppError {
    if rejection.status() == StatusCode::PAYLOAD_TOO_LARGE {
        AppError::too_large("the body is larger than 1 MB")
    } else {
        AppError::bad_request("unreadable body")
    }
}
