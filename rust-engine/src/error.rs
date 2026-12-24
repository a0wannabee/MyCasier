use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("Kesalahan konfigurasi: {0}")]
    Config(String),

    #[error("Token internal tidak valid atau tidak ditemukan")]
    Unauthorized,

    #[error("Permintaan tidak valid: {0}")]
    BadRequest(String),

    #[error("Fitur belum diimplementasikan: {0}")]
    NotImplemented(String),

    #[error("Kesalahan internal engine: {0}")]
    Internal(String),
}

#[derive(Serialize)]
struct ErrorBody {
    status: &'static str,
    code: &'static str,
    message: String,
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let (status, code) = match &self {
            Self::Config(_) | Self::Internal(_) => {
                (StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL_ERROR")
            }
            Self::Unauthorized => (StatusCode::UNAUTHORIZED, "UNAUTHORIZED"),
            Self::BadRequest(_) => (StatusCode::BAD_REQUEST, "BAD_REQUEST"),
            Self::NotImplemented(_) => (StatusCode::NOT_IMPLEMENTED, "NOT_IMPLEMENTED"),
        };

        let body = ErrorBody {
            status: "error",
            code,
            message: self.to_string(),
        };

        (status, Json(body)).into_response()
    }
}
