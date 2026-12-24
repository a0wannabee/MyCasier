use axum::Json;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

use crate::error::AppError;

#[derive(Debug, Deserialize)]
pub struct ExcelParseRequest {
    pub file_path: String,
    pub column_mapping: HashMap<String, String>,
    pub valid_unit_codes: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct ParsedExcelRow {
    pub row_number: usize,
    pub sku_or_barcode: Option<String>,
    pub product_name: String,
    pub unit_code: String,
    pub conversion_factor: Option<Decimal>,
    pub qty_input: Decimal,
    pub unit_buy_price: Decimal,
    pub line_discount: Decimal,
}

pub async fn parse_excel_handler(
    Json(_payload): Json<ExcelParseRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    Err(AppError::NotImplemented(
        "Endpoint /internal/v1/excel/parse dijadwalkan pada Hari 3".into(),
    ))
}
