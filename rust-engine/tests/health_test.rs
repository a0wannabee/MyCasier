use std::path::PathBuf;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use mycasier_rust_engine::build_router;
use mycasier_rust_engine::config::AppConfig;
use mycasier_rust_engine::middleware::auth::INTERNAL_TOKEN_HEADER;
use tower::ServiceExt;

fn test_config() -> AppConfig {
    AppConfig {
        host: "127.0.0.1".into(),
        port: 8081,
        internal_token: "test-internal-token-1234567890".into(),
        storage_base_path: PathBuf::from("./tmp"),
    }
}

#[tokio::test]
async fn health_rejects_missing_internal_token() {
    let app = build_router(test_config());

    let response = app
        .oneshot(
            Request::builder()
                .uri("/internal/v1/health")
                .body(Body::empty())
                .expect("valid request"),
        )
        .await
        .expect("service response");

    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn health_rejects_invalid_internal_token() {
    let app = build_router(test_config());

    let response = app
        .oneshot(
            Request::builder()
                .uri("/internal/v1/health")
                .header(INTERNAL_TOKEN_HEADER, "wrong-token-value-123456")
                .body(Body::empty())
                .expect("valid request"),
        )
        .await
        .expect("service response");

    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn health_returns_ok_with_valid_internal_token() {
    let app = build_router(test_config());

    let response = app
        .oneshot(
            Request::builder()
                .uri("/internal/v1/health")
                .header(INTERNAL_TOKEN_HEADER, "test-internal-token-1234567890")
                .body(Body::empty())
                .expect("valid request"),
        )
        .await
        .expect("service response");

    assert_eq!(response.status(), StatusCode::OK);

    let body_bytes = response
        .into_body()
        .collect()
        .await
        .expect("body collect")
        .to_bytes();
    let json: serde_json::Value = serde_json::from_slice(&body_bytes).expect("valid json");

    assert_eq!(json["status"], "ok");
    assert_eq!(json["service"], "mycasier-rust-engine");
}
