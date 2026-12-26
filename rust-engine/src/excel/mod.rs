use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::str::FromStr;
use std::sync::Arc;

use axum::extract::State;
use axum::Json;
use calamine::{open_workbook_auto, Data, Reader};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};

use crate::error::AppError;
use crate::AppState;

#[derive(Debug, Deserialize)]
pub struct ExcelParseRequest {
    pub file_path: String,
    #[serde(default)]
    pub column_mapping: HashMap<String, String>,
    #[serde(default)]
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
    pub warnings: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct ExcelRowError {
    pub row_number: usize,
    pub raw_name: String,
    pub message: String,
}

#[derive(Debug, Serialize)]
pub struct ExcelParseResponse {
    pub engine: &'static str,
    pub headers_detected: Vec<String>,
    pub total_rows: usize,
    pub valid_rows: Vec<ParsedExcelRow>,
    pub warning_rows: Vec<ParsedExcelRow>,
    pub error_rows: Vec<ExcelRowError>,
}

pub async fn parse_excel_handler(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<ExcelParseRequest>,
) -> Result<Json<ExcelParseResponse>, AppError> {
    let resolved_path = resolve_safe_path(&state.config.storage_base_path, &payload.file_path)?;

    let response = tokio::task::spawn_blocking(move || {
        parse_spreadsheet_file(
            &resolved_path,
            &payload.column_mapping,
            &payload.valid_unit_codes,
        )
    })
    .await
    .map_err(|err| AppError::Internal(format!("Gagal menjalankan worker Excel: {err}")))??;

    Ok(Json(response))
}

fn resolve_safe_path(base_dir: &Path, relative_path: &str) -> Result<PathBuf, AppError> {
    let rel = Path::new(relative_path);
    if rel.is_absolute() {
        return Err(AppError::BadRequest(
            "file_path harus berupa path relatif di dalam direktori storage".into(),
        ));
    }

    for component in rel.components() {
        if matches!(component, Component::ParentDir | Component::RootDir | Component::Prefix(_)) {
            return Err(AppError::BadRequest(
                "file_path tidak diizinkan mengandung traversal direktori".into(),
            ));
        }
    }

    let canonical_base = std::fs::canonicalize(base_dir).map_err(|_| {
        AppError::Internal("Direktori storage dasar tidak ditemukan atau tidak dapat diakses".into())
    })?;

    let full_path = base_dir.join(rel);
    if !full_path.exists() {
        return Err(AppError::BadRequest(format!(
            "File tidak ditemukan: {}",
            relative_path
        )));
    }

    let canonical_full = std::fs::canonicalize(&full_path).map_err(|_| {
        AppError::BadRequest(format!("File tidak dapat diakses: {}", relative_path))
    })?;

    if !canonical_full.starts_with(&canonical_base) {
        return Err(AppError::BadRequest(
            "Akses file di luar direktori storage ditolak".into(),
        ));
    }

    Ok(canonical_full)
}

pub fn parse_spreadsheet_file(
    path: &Path,
    column_mapping: &HashMap<String, String>,
    valid_unit_codes: &[String],
) -> Result<ExcelParseResponse, AppError> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    let (headers, raw_rows) = match ext.as_str() {
        "csv" | "txt" => read_csv_rows(path)?,
        "xlsx" | "xls" | "ods" => read_calamine_rows(path)?,
        _ => {
            return Err(AppError::BadRequest(
                "Format file harus .xlsx, .xls, .ods, atau .csv".into(),
            ))
        }
    };

    let header_index: HashMap<String, usize> = headers
        .iter()
        .enumerate()
        .map(|(i, h)| (normalize_header(h), i))
        .collect();

    let valid_units_set: HashSet<String> = valid_unit_codes
        .iter()
        .map(|u| u.trim().to_ascii_lowercase())
        .collect();

    let mut valid_rows = Vec::new();
    let mut warning_rows = Vec::new();
    let mut error_rows = Vec::new();

    for (idx, row) in raw_rows.iter().enumerate() {
        let row_number = idx + 2; // 1-based + header row
        if row.iter().all(|c| c.trim().is_empty()) {
            continue;
        }

        let sku_or_barcode = get_mapped_cell(
            row,
            &header_index,
            column_mapping,
            "sku_or_barcode",
            &["sku", "barcode", "kode", "sku_or_barcode", "kode_barang"],
        )
        .filter(|s| !s.is_empty());

        let product_name = get_mapped_cell(
            row,
            &header_index,
            column_mapping,
            "product_name",
            &["product_name", "nama", "nama_barang", "nama_produk", "item"],
        )
        .unwrap_or_default();

        if product_name.is_empty() && sku_or_barcode.is_none() {
            error_rows.push(ExcelRowError {
                row_number,
                raw_name: String::new(),
                message: "Nama produk dan SKU/Barcode sama-sama kosong".into(),
            });
            continue;
        }

        let unit_code = get_mapped_cell(
            row,
            &header_index,
            column_mapping,
            "unit_code",
            &["unit_code", "satuan", "unit"],
        )
        .unwrap_or_else(|| "pcs".to_string())
        .to_ascii_lowercase();

        let qty_raw = get_mapped_cell(
            row,
            &header_index,
            column_mapping,
            "qty_input",
            &["qty_input", "qty", "jumlah", "kuantitas"],
        )
        .unwrap_or_default();

        let qty_input = match parse_indonesian_decimal(&qty_raw) {
            Some(v) if v > Decimal::ZERO => v,
            _ => {
                error_rows.push(ExcelRowError {
                    row_number,
                    raw_name: product_name.clone(),
                    message: format!("Kuantitas tidak valid: '{qty_raw}'"),
                });
                continue;
            }
        };

        let buy_raw = get_mapped_cell(
            row,
            &header_index,
            column_mapping,
            "unit_buy_price",
            &["unit_buy_price", "harga_beli", "harga", "price", "modal"],
        )
        .unwrap_or_default();

        let unit_buy_price = match parse_indonesian_decimal(&buy_raw) {
            Some(v) if v >= Decimal::ZERO => v,
            _ => {
                error_rows.push(ExcelRowError {
                    row_number,
                    raw_name: product_name.clone(),
                    message: format!("Harga beli tidak valid: '{buy_raw}'"),
                });
                continue;
            }
        };

        let discount_raw = get_mapped_cell(
            row,
            &header_index,
            column_mapping,
            "line_discount",
            &["line_discount", "diskon", "potongan", "discount"],
        )
        .unwrap_or_default();

        let line_discount = if discount_raw.is_empty() {
            Decimal::ZERO
        } else {
            match parse_indonesian_decimal(&discount_raw) {
                Some(v) if v >= Decimal::ZERO => v,
                _ => {
                    error_rows.push(ExcelRowError {
                        row_number,
                        raw_name: product_name.clone(),
                        message: format!("Diskon tidak valid: '{discount_raw}'"),
                    });
                    continue;
                }
            }
        };

        let conv_raw = get_mapped_cell(
            row,
            &header_index,
            column_mapping,
            "conversion_factor",
            &["conversion_factor", "isi_kemasan", "isi", "konversi"],
        )
        .unwrap_or_default();

        let conversion_factor = if conv_raw.is_empty() {
            None
        } else {
            match parse_indonesian_decimal(&conv_raw) {
                Some(v) if v > Decimal::ZERO => Some(v),
                _ => {
                    error_rows.push(ExcelRowError {
                        row_number,
                        raw_name: product_name.clone(),
                        message: format!("Isi per kemasan tidak valid: '{conv_raw}'"),
                    });
                    continue;
                }
            }
        };

        let mut warnings = Vec::new();
        if !valid_units_set.is_empty() && !valid_units_set.contains(&unit_code) {
            warnings.push(format!("Satuan '{unit_code}' belum terdaftar di toko"));
        }
        if unit_code != "pcs" && unit_code != "kg" && conversion_factor.is_none() {
            warnings.push(format!(
                "Isi per kemasan '{unit_code}' kosong — wajib dikonfirmasi sebelum simpan"
            ));
        }

        let is_clean = warnings.is_empty();
        let parsed = ParsedExcelRow {
            row_number,
            sku_or_barcode,
            product_name,
            unit_code,
            conversion_factor,
            qty_input,
            unit_buy_price,
            line_discount,
            warnings,
        };

        if is_clean {
            valid_rows.push(parsed);
        } else {
            warning_rows.push(parsed);
        }
    }

    let total_rows = valid_rows.len() + warning_rows.len() + error_rows.len();

    Ok(ExcelParseResponse {
        engine: "rust-calamine",
        headers_detected: headers,
        total_rows,
        valid_rows,
        warning_rows,
        error_rows,
    })
}

fn read_csv_rows(path: &Path) -> Result<(Vec<String>, Vec<Vec<String>>), AppError> {
    let mut reader = csv::ReaderBuilder::new()
        .flexible(true)
        .from_path(path)
        .map_err(|e| AppError::BadRequest(format!("Gagal membaca file CSV: {e}")))?;

    let headers: Vec<String> = reader
        .headers()
        .map_err(|e| AppError::BadRequest(format!("Header CSV tidak valid: {e}")))?
        .iter()
        .map(|s| s.trim().trim_start_matches('\u{feff}').to_string())
        .collect();

    let mut rows = Vec::new();
    for result in reader.records() {
        let record = result.map_err(|e| AppError::BadRequest(format!("Baris CSV rusak: {e}")))?;
        rows.push(record.iter().map(|s| s.trim().to_string()).collect());
    }

    Ok((headers, rows))
}

fn read_calamine_rows(path: &Path) -> Result<(Vec<String>, Vec<Vec<String>>), AppError> {
    let mut workbook = open_workbook_auto(path)
        .map_err(|e| AppError::BadRequest(format!("Gagal membuka file Excel: {e}")))?;

    let sheet_name = workbook
        .sheet_names()
        .first()
        .cloned()
        .ok_or_else(|| AppError::BadRequest("Workbook Excel tidak memiliki sheet".into()))?;

    let range = workbook
        .worksheet_range(&sheet_name)
        .map_err(|e| AppError::BadRequest(format!("Gagal membaca sheet '{sheet_name}': {e}")))?;

    let mut iter = range.rows();
    let header_row = iter
        .next()
        .ok_or_else(|| AppError::BadRequest("Sheet Excel kosong".into()))?;

    let headers: Vec<String> = header_row.iter().map(cell_to_string).collect();
    let rows: Vec<Vec<String>> = iter
        .map(|row| row.iter().map(cell_to_string).collect())
        .collect();

    Ok((headers, rows))
}

fn cell_to_string(cell: &Data) -> String {
    match cell {
        Data::Empty => String::new(),
        Data::String(s) => s.trim().to_string(),
        Data::Float(f) => {
            if f.fract() == 0.0 {
                format!("{:.0}", f)
            } else {
                f.to_string()
            }
        }
        Data::Int(i) => i.to_string(),
        Data::Bool(b) => b.to_string(),
        Data::DateTime(dt) => dt.to_string(),
        Data::DateTimeIso(s) | Data::DurationIso(s) => s.trim().to_string(),
        Data::Error(_) => String::new(),
    }
}

fn normalize_header(raw: &str) -> String {
    raw.trim()
        .to_ascii_lowercase()
        .replace([' ', '-'], "_")
}

fn get_mapped_cell(
    row: &[String],
    header_index: &HashMap<String, usize>,
    column_mapping: &HashMap<String, String>,
    canonical_key: &str,
    default_aliases: &[&str],
) -> Option<String> {
    if let Some(mapped_col) = column_mapping.get(canonical_key) {
        let key = normalize_header(mapped_col);
        if let Some(&idx) = header_index.get(&key) {
            return row.get(idx).map(|s| s.trim().to_string());
        }
    }

    for alias in default_aliases {
        if let Some(&idx) = header_index.get(*alias) {
            return row.get(idx).map(|s| s.trim().to_string());
        }
    }

    None
}

/// Parses Indonesian/standard numeric strings cleanly using rust_decimal:
/// "Rp 120.000" -> 120000, "120.000,50" -> 120000.50, "0,5" -> 0.5, "58000" -> 58000
pub fn parse_indonesian_decimal(raw: &str) -> Option<Decimal> {
    let cleaned = raw
        .trim()
        .replace("Rp", "")
        .replace("rp", "")
        .replace("IDR", "")
        .replace(' ', "");

    if cleaned.is_empty() {
        return None;
    }

    let normalized = match (cleaned.rfind('.'), cleaned.rfind(',')) {
        (Some(dot_pos), Some(comma_pos)) => {
            if comma_pos > dot_pos {
                // Format Indonesia: 120.000,50
                cleaned.replace('.', "").replace(',', ".")
            } else {
                // Format US: 120,000.50
                cleaned.replace(',', "")
            }
        }
        (None, Some(_)) => {
            // Single comma decimal: 0,5 atau 12,25
            cleaned.replace(',', ".")
        }
        (Some(dot_pos), None) => {
            let after_dot = &cleaned[dot_pos + 1..];
            let dot_count = cleaned.matches('.').count();
            if dot_count > 1 || (after_dot.len() == 3 && !cleaned.starts_with("0.")) {
                // Format ribuan titik Indonesia: 58.000 atau 1.250.000
                cleaned.replace('.', "")
            } else {
                cleaned
            }
        }
        (None, None) => cleaned,
    };

    Decimal::from_str(&normalized).ok()
}
