pub mod config;
pub mod error;
pub mod excel;
pub mod matcher;
pub mod middleware;
pub mod routes;
pub mod vision;

use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::middleware as axum_mw;
use axum::routing::{get, post};
use axum::Router;
use tower_http::limit::RequestBodyLimitLayer;
use tower_http::trace::TraceLayer;

use crate::config::AppConfig;
use crate::middleware::auth::verify_internal_token;

pub struct AppState {
    pub config: AppConfig,
    pub started_at: Instant,
    pub http_client: reqwest::Client,
}

pub fn build_router(config: AppConfig) -> Router {
    let http_client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(45))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let state = Arc::new(AppState {
        config,
        started_at: Instant::now(),
        http_client,
    });

    Router::new()
        .route("/internal/v1/health", get(routes::health::health_check))
        .route("/internal/v1/excel/parse", post(excel::parse_excel_handler))
        .route(
            "/internal/v1/receipt-ocr/process",
            post(vision::process_receipt_ocr_handler),
        )
        .layer(axum_mw::from_fn_with_state(
            Arc::clone(&state),
            verify_internal_token,
        ))
        .layer(RequestBodyLimitLayer::new(25 * 1024 * 1024)) // 25 MB max payload
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}
