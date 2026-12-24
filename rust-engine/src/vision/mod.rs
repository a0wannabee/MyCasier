use axum::Json;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};

use crate::error::AppError;

#[derive(Debug, Deserialize)]
pub struct ReceiptOcrRequest {
    pub file_path: String,
    pub provider: String,
    pub model: String,
    pub api_key: String,
}

#[derive(Debug, Serialize)]
pub struct ExtractedReceiptItem {
    pub raw_ocr_text: String,
    pub qty_input: Decimal,
    pub raw_unit: Option<String>,
    pub unit_buy_price: Decimal,
    pub subtotal: Decimal,
    pub confidence_score: Decimal,
}

pub async fn process_receipt_ocr_handler(
    Json(_payload): Json<ReceiptOcrRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    Err(AppError::NotImplemented(
        "Endpoint /internal/v1/receipt-ocr/process dijadwalkan pada Hari 4".into(),
    ))
}
