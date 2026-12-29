//! Routes that need no database.

#![allow(clippy::unwrap_used)]

mod common;

use std::sync::Arc;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use siaga_contract::{ApiError, ErrorCode, EventList, Health, HealthStatus};
use siaga_server::dev::{HashEmbedder, OffExtractor};
use siaga_server::{AppState, Config, Parts, router};
use sqlx::postgres::PgPoolOptions;

fn app(commit: Option<&str>) -> axum::Router {
    let config = Config {
        commit: commit.map(str::to_owned),
        allowed_origin: Some(common::ORIGIN.into()),
        ..Config::default()
    };
    // A lazy pool never connects unless a handler uses it.
    let pool = PgPoolOptions::new()
        .connect_lazy("postgres://nobody@127.0.0.1:1/none")
        .unwrap();
    router(AppState::new(Parts {
        config,
        pool,
        catalog: common::catalog(1.0, |_| {}),
        embedder: Arc::new(HashEmbedder::new(384)),
        extractor: Arc::new(OffExtractor::new()),
        geo: None,
        metrics: None,
    }))
}

#[tokio::test]
async fn healthz_answers_with_the_health_contract() {
    let reply = common::send(app(Some("0123abc")), common::get("/healthz")).await;
    assert_eq!(reply.status, StatusCode::OK);
    let health: Health = serde_json::from_value(reply.body).expect("Health body");
    assert_eq!(health.status, HealthStatus::Ok);
    assert_eq!(health.version, env!("CARGO_PKG_VERSION"));
    assert_eq!(health.commit.as_deref(), Some("0123abc"));
    assert!(reply.headers.contains_key("x-request-id"));
}

#[tokio::test]
async fn unknown_routes_answer_with_the_error_contract() {
    let reply = common::send(app(None), common::get("/nope")).await;
    assert_eq!(reply.status, StatusCode::NOT_FOUND);
    let error: ApiError = serde_json::from_value(reply.body).expect("ApiError body");
    assert_eq!(error.code, ErrorCode::NotFound);
    assert_eq!(
        reply.headers.get("x-request-id").unwrap().to_str().unwrap(),
        error.request_id,
        "the body and the header carry the same request id"
    );
}

#[tokio::test]
async fn events_list_the_fixture_event_with_its_alpha_stops() {
    let reply = common::send(app(None), common::get("/v1/events")).await;
    assert_eq!(reply.status, StatusCode::OK);
    let list: EventList = serde_json::from_value(reply.body).unwrap();
    assert_eq!(list.events.len(), 1);
    assert_eq!(list.events[0].id, common::event_id());
    assert_eq!(list.events[0].alpha_options.len(), 3);
}

#[tokio::test]
async fn readyz_reports_a_missing_database() {
    let reply = common::send(app(None), common::get("/readyz")).await;
    assert_eq!(reply.status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(reply.body["checks"]["database"], "fail");
    assert_eq!(reply.body["checks"]["model"], "ok");
    assert!(reply.headers.contains_key("retry-after"));
}

#[tokio::test]
async fn cors_allows_only_the_static_site() {
    let preflight = |origin: &str| {
        Request::builder()
            .method("OPTIONS")
            .uri("/v1/events")
            .header("origin", origin)
            .header("access-control-request-method", "POST")
            .header(
                "access-control-request-headers",
                "content-type,idempotency-key,last-event-id",
            )
            .body(Body::empty())
            .unwrap()
    };
    let ok = common::send(app(None), preflight(common::ORIGIN)).await;
    assert_eq!(
        ok.headers.get("access-control-allow-origin").unwrap(),
        common::ORIGIN
    );
    let allowed = ok
        .headers
        .get("access-control-allow-headers")
        .unwrap()
        .to_str()
        .unwrap()
        .to_owned();
    for h in ["content-type", "idempotency-key", "last-event-id"] {
        assert!(allowed.contains(h), "{allowed}");
    }
    let other = common::send(app(None), preflight("https://evil.example")).await;
    assert!(other.headers.get("access-control-allow-origin").is_none());
}

#[tokio::test]
async fn ingest_needs_the_token() {
    let body = common::ingest_body(uuid::Uuid::now_v7(), &["help"]);
    let request = Request::builder()
        .method("POST")
        .uri("/v1/messages")
        .header("content-type", "application/json")
        .header("authorization", "Bearer wrong")
        .body(Body::from(serde_json::to_vec(&body).unwrap()))
        .unwrap();
    let reply = common::send(app(None), request).await;
    assert_eq!(reply.status, StatusCode::UNAUTHORIZED);
    assert_eq!(reply.headers.get("www-authenticate").unwrap(), "Bearer");
}

#[tokio::test]
async fn bodies_over_one_megabyte_are_413() {
    let big = "x".repeat(1024 * 1024 + 10);
    let request = Request::builder()
        .method("POST")
        .uri("/v1/runs")
        .header("content-type", "application/json")
        .body(Body::from(big))
        .unwrap();
    let reply = common::send(app(None), request).await;
    assert_eq!(reply.status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(reply.body["code"], "payload_too_large");
}

#[tokio::test]
async fn malformed_json_is_400() {
    let request = Request::builder()
        .method("POST")
        .uri("/v1/runs")
        .header("content-type", "application/json")
        .body(Body::from("{not json"))
        .unwrap();
    let reply = common::send(app(None), request).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST);
    assert_eq!(reply.body["code"], "bad_request");
}

#[test]
fn config_reads_the_environment() {
    let config = Config::from_lookup(|key| match key {
        "PORT" => Some("9000".into()),
        "SIAGA_COMMIT" => Some(" ".into()),
        "SIAGA_AUDIT_RATE" => Some("0.05".into()),
        "SIAGA_MAX_RUNS" => Some("3".into()),
        _ => None,
    })
    .expect("valid config");
    assert_eq!(config.port, 9000);
    assert_eq!(config.commit, None);
    assert_eq!(config.audit_rate, 0.05);
    assert_eq!(config.max_runs, 3);
    assert!(Config::from_lookup(|key| (key == "PORT").then(|| "eighty".into())).is_err());
    assert!(Config::from_lookup(|key| (key == "SIAGA_AUDIT_RATE").then(|| "1.5".into())).is_err());
    assert!(
        Config::from_lookup(|key| match key {
            "SIAGA_ENV" => Some("production".into()),
            "SIAGA_DEV_DOUBLES" => Some("1".into()),
            _ => None,
        })
        .is_err()
    );
    let defaults = Config::from_lookup(|_| None).expect("defaults");
    assert_eq!(defaults.port, Config::DEFAULT_PORT);
    assert_eq!(defaults.max_runs, 5);
    let debug = format!(
        "{:?}",
        Config::from_lookup(|key| (key == "SIAGA_INGEST_TOKEN").then(|| "secret-value".into())).unwrap()
    );
    assert!(!debug.contains("secret-value"));
}

#[tokio::test]
async fn a_wrong_method_answers_405() {
    let request = Request::builder()
        .method("DELETE")
        .uri("/healthz")
        .body(Body::empty())
        .unwrap();
    let reply = common::send(app(None), request).await;
    assert_eq!(reply.status, StatusCode::METHOD_NOT_ALLOWED);
    let error: ApiError = serde_json::from_value(reply.body).expect("ApiError body");
    assert_eq!(error.code, ErrorCode::BadRequest);
}

#[tokio::test]
async fn metrics_ask_for_the_token_when_one_is_set() {
    let pool = PgPoolOptions::new()
        .connect_lazy("postgres://nobody@127.0.0.1:1/none")
        .unwrap();
    let router = router(AppState::new(Parts {
        config: Config {
            metrics_token: Some("scrape-me".into()),
            ..Config::default()
        },
        pool,
        catalog: common::catalog(1.0, |_| {}),
        embedder: Arc::new(HashEmbedder::new(384)),
        extractor: Arc::new(OffExtractor::new()),
        geo: None,
        metrics: None,
    }));
    let missing = common::send(router.clone(), common::get("/metrics")).await;
    assert_eq!(missing.status, StatusCode::UNAUTHORIZED);
    let wrong = Request::builder()
        .uri("/metrics")
        .header("authorization", "Bearer nope")
        .body(Body::empty())
        .unwrap();
    assert_eq!(
        common::send(router.clone(), wrong).await.status,
        StatusCode::UNAUTHORIZED
    );
    let right = Request::builder()
        .uri("/metrics")
        .header("authorization", "Bearer scrape-me")
        .body(Body::empty())
        .unwrap();
    assert_eq!(common::send(router, right).await.status, StatusCode::OK);
    // Without a token the metrics stay public.
    assert_eq!(
        common::send(app(None), common::get("/metrics")).await.status,
        StatusCode::OK
    );
}

async fn post_mcp(body: &str) -> common::Reply {
    let request = Request::builder()
        .method("POST")
        .uri("/mcp")
        .header("content-type", "application/json")
        .body(Body::from(body.to_owned()))
        .unwrap();
    common::send(app(None), request).await
}

#[tokio::test]
async fn mcp_speaks_json_rpc() {
    let init = post_mcp(
        r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}"#,
    )
    .await;
    assert_eq!(init.status, StatusCode::OK);
    assert_eq!(init.body["result"]["protocolVersion"], "2025-06-18");
    assert_eq!(init.body["result"]["serverInfo"]["name"], "siaga");
    assert_eq!(init.body["result"]["capabilities"]["tools"]["listChanged"], false);

    let notified = post_mcp(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#).await;
    assert_eq!(notified.status, StatusCode::ACCEPTED);

    let list = post_mcp(r#"{"jsonrpc":"2.0","id":"a","method":"tools/list"}"#).await;
    assert_eq!(list.body["id"], "a");
    let tools = list.body["result"]["tools"].as_array().unwrap();
    assert_eq!(tools.len(), 8);
    assert!(tools.iter().all(|t| t["annotations"]["readOnlyHint"] == true));

    let ping = post_mcp(r#"{"jsonrpc":"2.0","id":2,"method":"ping"}"#).await;
    assert_eq!(ping.body["result"], serde_json::json!({}));
    let missing = post_mcp(r#"{"jsonrpc":"2.0","id":3,"method":"resources/list"}"#).await;
    assert_eq!(missing.body["error"]["code"], -32601);
    let garbage = post_mcp("{not json").await;
    assert_eq!(garbage.status, StatusCode::BAD_REQUEST);
    assert_eq!(garbage.body["error"]["code"], -32700);
    let batch = post_mcp(r#"[{"jsonrpc":"2.0","id":1,"method":"ping"}]"#).await;
    assert_eq!(batch.status, StatusCode::BAD_REQUEST);
}

// Nesting hidden in strings got past the depth limit of serde_json and overflowed the stack, which
// ends the whole process (RUSTSEC-2026-0650).
#[tokio::test]
async fn json_nested_in_strings_is_400() {
    let mut body = "1".to_owned();
    for _ in 0..300 {
        let text = format!("{}{body}{}", "[".repeat(120), "]".repeat(120))
            .replace('\\', "\\u005c")
            .replace('"', "\\u0022");
        body = format!(r#"{{"$serde_json::private::RawValue":"{text}"}}"#);
    }
    assert!(body.len() < 1024 * 1024, "the size limit would refuse it first");
    let reply = post_mcp(&body).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST);
    assert_eq!(reply.body["error"]["code"], -32700);
}
