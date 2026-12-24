use std::sync::Arc;

use axum::extract::{Request, State};
use axum::middleware::Next;
use axum::response::Response;
use subtle::ConstantTimeEq;

use crate::error::AppError;
use crate::AppState;

pub const INTERNAL_TOKEN_HEADER: &str = "x-internal-token";

pub async fn verify_internal_token(
    State(state): State<Arc<AppState>>,
    request: Request,
    next: Next,
) -> Result<Response, AppError> {
    let provided = request
        .headers()
        .get(INTERNAL_TOKEN_HEADER)
        .and_then(|val| val.to_str().ok())
        .ok_or(AppError::Unauthorized)?;

    let expected_bytes = state.config.internal_token.as_bytes();
    let provided_bytes = provided.as_bytes();

    // Constant-time comparison to prevent timing side-channel attacks
    let is_equal = expected_bytes.len() == provided_bytes.len()
        && bool::from(expected_bytes.ct_eq(provided_bytes));

    if !is_equal {
        return Err(AppError::Unauthorized);
    }

    Ok(next.run(request).await)
}
