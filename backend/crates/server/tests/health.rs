use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use siaga_contract::{ApiError, ErrorCode, Health, HealthStatus};
use siaga_server::{AppState, Config, router};
use tower::ServiceExt;

fn app(commit: Option<&str>) -> axum::Router {
    router(AppState {
        config: Config {
            port: Config::DEFAULT_PORT,
            commit: commit.map(str::to_owned),
        },
    })
}

async fn get(app: axum::Router, uri: &str) -> (StatusCode, Vec<u8>) {
    let request = Request::builder().uri(uri).body(Body::empty()).expect("request");
    let response = app.oneshot(request).await.expect("response");
    let status = response.status();
    let body = response
        .into_body()
        .collect()
        .await
        .expect("body")
        .to_bytes()
        .to_vec();
    (status, body)
}

#[tokio::test]
async fn healthz_answers_with_the_health_contract() {
    let (status, body) = get(app(Some("0123abc")), "/healthz").await;
    assert_eq!(status, StatusCode::OK);
    let health: Health = serde_json::from_slice(&body).expect("Health body");
    assert_eq!(health.status, HealthStatus::Ok);
    assert_eq!(health.version, env!("CARGO_PKG_VERSION"));
    assert_eq!(health.commit.as_deref(), Some("0123abc"));
}

#[tokio::test]
async fn unknown_routes_answer_with_the_error_contract() {
    let (status, body) = get(app(None), "/nope").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let error: ApiError = serde_json::from_slice(&body).expect("ApiError body");
    assert_eq!(error.code, ErrorCode::NotFound);
    assert!(!error.request_id.is_empty());
}

#[test]
fn config_reads_port_and_commit() {
    let config = Config::from_lookup(|key| match key {
        "PORT" => Some("9000".into()),
        "SIAGA_COMMIT" => Some(" ".into()),
        _ => None,
    })
    .expect("valid config");
    assert_eq!(
        config,
        Config {
            port: 9000,
            commit: None
        }
    );
    assert!(Config::from_lookup(|key| (key == "PORT").then(|| "eighty".into())).is_err());
    assert_eq!(
        Config::from_lookup(|_| None).expect("defaults").port,
        Config::DEFAULT_PORT
    );
}
