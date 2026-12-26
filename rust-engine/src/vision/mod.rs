use std::fs;
use std::io::Cursor;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::extract::State;
use axum::Json;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use image::metadata::Orientation;
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};

use crate::error::AppError;
use crate::excel::parse_indonesian_decimal;
use crate::matcher::{
    match_receipt_item, AliasRecord, CandidateProduct, CatalogProductInfo,
};
use crate::AppState;

#[derive(Debug, Deserialize)]
pub struct ReceiptOcrRequest {
    pub file_path: String,
    pub provider: String, // gemini | openai
    pub model: String,    // default: gemini-3.8-flash | gemini-3.5-flash-lite
    pub api_key: String,
    #[serde(default)]
    pub supplier_id: Option<i64>,
    #[serde(default)]
    pub custom_prompt: Option<String>,
    #[serde(default)]
    pub catalog: Vec<CatalogProductInfo>,
    #[serde(default)]
    pub aliases: Vec<AliasRecord>,
}

#[derive(Debug, Deserialize)]
struct RawAiExtraction {
    supplier_name: Option<String>,
    supplier_invoice_no: Option<String>,
    invoice_date: Option<String>,
    #[serde(default)]
    items: Vec<RawAiLineItem>,
}

#[derive(Debug, Deserialize)]
struct RawAiLineItem {
    raw_item_text: String,
    qty: serde_json::Value,
    raw_unit: Option<String>,
    unit_buy_price: serde_json::Value,
    #[serde(default)]
    line_discount: Option<serde_json::Value>,
    #[serde(default)]
    subtotal: Option<serde_json::Value>,
}

#[derive(Debug, Serialize)]
pub struct MatchedReceiptItem {
    pub raw_ocr_text: String,
    pub qty_input: Decimal,
    pub raw_unit: Option<String>,
    pub unit_buy_price: Decimal,
    pub line_discount: Decimal,
    pub subtotal: Decimal,
    pub matched_product_id: Option<i64>,
    pub matched_product_name: Option<String>,
    pub matched_product_unit_id: Option<i64>,
    pub matched_unit_code: Option<String>,
    pub confidence_score: f64,
    pub match_status: &'static str,
    pub top_candidates: Vec<CandidateProduct>,
}

#[derive(Debug, Serialize)]
pub struct ReceiptOcrResponse {
    pub engine: &'static str,
    pub archived_webp_path: String,
    pub supplier_name: Option<String>,
    pub supplier_invoice_no: Option<String>,
    pub invoice_date: Option<String>,
    pub items: Vec<MatchedReceiptItem>,
}

pub async fn process_receipt_ocr_handler(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<ReceiptOcrRequest>,
) -> Result<Json<ReceiptOcrResponse>, AppError> {
    if payload.api_key.trim().is_empty() {
        return Err(AppError::BadRequest(
            "API Key Vision AI belum dikonfigurasi".into(),
        ));
    }

    let source_path = resolve_safe_path(&state.config.storage_base_path, &payload.file_path)?;
    let storage_base = state.config.storage_base_path.clone();

    // 1. Pre-process image on blocking thread: resize <= 1600px, boost contrast, archive WebP
    let (archived_webp_rel, webp_bytes) =
        tokio::task::spawn_blocking(move || preprocess_and_archive_webp(&source_path, &storage_base))
            .await
            .map_err(|e| AppError::Internal(format!("Gagal memproses gambar nota: {e}")))??;

    // 2. Call Vision LLM provider using shared timeout-protected HTTP client
    let raw_extraction = match payload.provider.to_ascii_lowercase().as_str() {
        "gemini" => call_gemini_vision(
            &state.http_client,
            &payload.model,
            &payload.api_key,
            &webp_bytes,
            payload.custom_prompt.as_deref(),
        )
        .await?,
        "openai" => call_openai_vision(
            &state.http_client,
            &payload.model,
            &payload.api_key,
            &webp_bytes,
            payload.custom_prompt.as_deref(),
        )
        .await?,
        other => {
            return Err(AppError::BadRequest(format!(
                "Provider Vision AI '{other}' tidak didukung (gunakan gemini atau openai)"
            )))
        }
    };

    // 3. Run Exact Alias + Fuzzy Matcher on every extracted line item
    let mut matched_items = Vec::with_capacity(raw_extraction.items.len());
    for raw_item in raw_extraction.items {
        // Never silently coerce unreadable/zero OCR qty into 1; return 0 + needs_review so operator must confirm!
        let parsed_qty = json_val_to_decimal(&raw_item.qty).filter(|d| *d > Decimal::ZERO);
        let qty_is_valid = parsed_qty.is_some();
        let qty = parsed_qty.unwrap_or(Decimal::ZERO);

        let buy_price = json_val_to_decimal(&raw_item.unit_buy_price)
            .filter(|d| *d >= Decimal::ZERO)
            .unwrap_or(Decimal::ZERO);
        let discount = raw_item
            .line_discount
            .as_ref()
            .and_then(json_val_to_decimal)
            .filter(|d| *d >= Decimal::ZERO)
            .unwrap_or(Decimal::ZERO);
        let subtotal = if qty_is_valid {
            raw_item
                .subtotal
                .as_ref()
                .and_then(json_val_to_decimal)
                .filter(|d| *d >= Decimal::ZERO)
                .unwrap_or_else(|| ((qty * buy_price) - discount).max(Decimal::ZERO))
        } else {
            Decimal::ZERO
        };

        let outcome = match_receipt_item(
            &raw_item.raw_item_text,
            raw_item.raw_unit.as_deref(),
            payload.supplier_id,
            &payload.catalog,
            &payload.aliases,
        );

        let final_status = if !qty_is_valid && outcome.match_status != "new_product" {
            "needs_review"
        } else {
            outcome.match_status
        };
        let final_confidence = if qty_is_valid {
            outcome.confidence_score
        } else {
            outcome.confidence_score.min(0.45)
        };

        matched_items.push(MatchedReceiptItem {
            raw_ocr_text: raw_item.raw_item_text,
            qty_input: qty,
            raw_unit: raw_item.raw_unit,
            unit_buy_price: buy_price,
            line_discount: discount,
            subtotal,
            matched_product_id: outcome.matched_product_id,
            matched_product_name: outcome.matched_product_name,
            matched_product_unit_id: outcome.matched_product_unit_id,
            matched_unit_code: outcome.matched_unit_code,
            confidence_score: final_confidence,
            match_status: final_status,
            top_candidates: outcome.top_candidates,
        });
    }

    Ok(Json(ReceiptOcrResponse {
        engine: "rust-vision",
        archived_webp_path: archived_webp_rel,
        supplier_name: raw_extraction.supplier_name,
        supplier_invoice_no: raw_extraction.supplier_invoice_no,
        invoice_date: raw_extraction.invoice_date,
        items: matched_items,
    }))
}

fn resolve_safe_path(base_dir: &Path, relative_path: &str) -> Result<PathBuf, AppError> {
    let rel = Path::new(relative_path);
    if rel.is_absolute() {
        return Err(AppError::BadRequest(
            "file_path harus berupa path relatif di dalam direktori storage".into(),
        ));
    }

    for component in rel.components() {
        if matches!(
            component,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        ) {
            return Err(AppError::BadRequest(
                "file_path tidak boleh mengandung traversal direktori".into(),
            ));
        }
    }

    let canonical_base = fs::canonicalize(base_dir).map_err(|_| {
        AppError::Internal("Direktori storage dasar tidak ditemukan atau tidak dapat diakses".into())
    })?;

    let full = base_dir.join(rel);
    if !full.exists() {
        return Err(AppError::BadRequest(format!(
            "File gambar nota tidak ditemukan: {relative_path}"
        )));
    }

    let canonical_full = fs::canonicalize(&full).map_err(|_| {
        AppError::BadRequest(format!("File gambar nota tidak dapat diakses: {relative_path}"))
    })?;

    if !canonical_full.starts_with(&canonical_base) {
        return Err(AppError::BadRequest(
            "Akses file di luar direktori storage ditolak".into(),
        ));
    }

    Ok(canonical_full)
}

fn preprocess_and_archive_webp(
    source_path: &Path,
    storage_base: &Path,
) -> Result<(String, Vec<u8>), AppError> {
    let mut decoder = ImageReader::open(source_path)
        .map_err(|e| AppError::BadRequest(format!("Gagal membuka gambar nota: {e}")))?
        .with_guessed_format()
        .map_err(|e| AppError::BadRequest(format!("Gagal mendeteksi format gambar nota: {e}")))?
        .into_decoder()
        .map_err(|e| AppError::BadRequest(format!("Gagal membaca header gambar nota: {e}")))?;

    // Auto-orient smartphone photos according to EXIF orientation metadata
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);

    let mut img = DynamicImage::from_decoder(decoder)
        .map_err(|e| AppError::BadRequest(format!("Gagal mendekode gambar nota: {e}")))?;
    img.apply_orientation(orientation);

    let resized = if img.width() > 1600 || img.height() > 1600 {
        img.thumbnail(1600, 1600)
    } else {
        img
    };

    // Slight contrast boost makes faint handwritten carbon/pen text easier for Vision LLM
    let enhanced = resized.adjust_contrast(16.0);

    let mut buffer = Cursor::new(Vec::new());
    enhanced
        .write_to(&mut buffer, ImageFormat::WebP)
        .map_err(|e| AppError::Internal(format!("Gagal mengompresi gambar ke WebP: {e}")))?;
    let webp_bytes = buffer.into_inner();

    let stem = source_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("receipt");
    let epoch_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let rel_archive = format!("receipts-webp/{stem}-{epoch_ms}.webp");
    let abs_archive = storage_base.join(&rel_archive);

    if let Some(parent) = abs_archive.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| AppError::Internal(format!("Gagal membuat folder arsip WebP: {e}")))?;
    }
    fs::write(&abs_archive, &webp_bytes)
        .map_err(|e| AppError::Internal(format!("Gagal menulis arsip WebP: {e}")))?;

    Ok((rel_archive, webp_bytes))
}

fn build_extraction_prompt(custom_prompt: Option<&str>) -> String {
    let base = "Kamu adalah asisten ekstraksi nota belanja supplier toko kelontong Indonesia (baik nota cetak maupun tulis tangan). \
Ekstrak seluruh baris barang ke dalam JSON valid TANPA markdown backticks dengan struktur persis: \
{\"supplier_name\": string|null, \"supplier_invoice_no\": string|null, \"invoice_date\": \"YYYY-MM-DD\"|null, \
\"items\": [{\"raw_item_text\": string, \"qty\": number, \"raw_unit\": string|null, \"unit_buy_price\": number, \"line_discount\": number, \"subtotal\": number}]}. \
Aturan: angka Rupiah kembalikan sebagai angka polos tanpa titik ribuan (contoh 120000), kuantitas desimal pakai titik (contoh 0.5).";

    match custom_prompt.map(str::trim).filter(|s| !s.is_empty()) {
        Some(extra) => format!("{base}\nInstruksi tambahan toko: {extra}"),
        None => base.to_string(),
    }
}

fn sanitize_model_slug(model: &str, default_slug: &str) -> Result<String, AppError> {
    let trimmed = model.trim();
    if trimmed.is_empty() {
        return Ok(default_slug.to_string());
    }
    if trimmed.len() > 80
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err(AppError::BadRequest(
            "Nama model Vision AI mengandung karakter tidak valid".into(),
        ));
    }
    Ok(trimmed.to_string())
}

async fn call_gemini_vision(
    client: &reqwest::Client,
    model: &str,
    api_key: &str,
    webp_bytes: &[u8],
    custom_prompt: Option<&str>,
) -> Result<RawAiExtraction, AppError> {
    let primary_slug = sanitize_model_slug(model, "gemini-3.5-flash-lite")?;
    let body = serde_json::json!({
        "contents": [{
            "parts": [
                { "text": build_extraction_prompt(custom_prompt) },
                {
                    "inline_data": {
                        "mime_type": "image/webp",
                        "data": BASE64.encode(webp_bytes)
                    }
                }
            ]
        }],
        "generationConfig": {
            "responseMimeType": "application/json"
        }
    });

    let mut target_slug = primary_slug.clone();
    let res = loop {
        let url = format!(
            "https://generativelanguage.googleapis.com/v1beta/models/{target_slug}:generateContent"
        );
        let attempt = client
            .post(url)
            .header("x-goog-api-key", api_key)
            .json(&body)
            .send()
            .await
            .map_err(|e| AppError::Internal(format!("Gagal menghubungi Gemini API: {e}")))?;

        // Auto-fallback to gemini-3.5-flash-lite if a retired 2.x model returns 404 Not Found
        if attempt.status() == reqwest::StatusCode::NOT_FOUND
            && target_slug != "gemini-3.5-flash-lite"
        {
            target_slug = "gemini-3.5-flash-lite".to_string();
            continue;
        }
        break attempt;
    };

    if !res.status().is_success() {
        let status = res.status();
        let text = res.text().await.unwrap_or_default();
        return Err(AppError::Internal(format!(
            "Gemini API mengembalikan error {status}: {text}"
        )));
    }

    let json: serde_json::Value = res
        .json()
        .await
        .map_err(|e| AppError::Internal(format!("Respons Gemini bukan JSON valid: {e}")))?;

    let raw_text = json["candidates"][0]["content"]["parts"][0]["text"]
        .as_str()
        .ok_or_else(|| AppError::Internal("Respons Gemini tidak berisi teks hasil ekstraksi".into()))?;

    parse_ai_json_text(raw_text)
}

async fn call_openai_vision(
    client: &reqwest::Client,
    model: &str,
    api_key: &str,
    webp_bytes: &[u8],
    custom_prompt: Option<&str>,
) -> Result<RawAiExtraction, AppError> {
    let model_slug = sanitize_model_slug(model, "gpt-4o-mini")?;

    let data_uri = format!("data:image/webp;base64,{}", BASE64.encode(webp_bytes));
    let body = serde_json::json!({
        "model": model_slug,
        "response_format": { "type": "json_object" },
        "messages": [{
            "role": "user",
            "content": [
                { "type": "text", "text": build_extraction_prompt(custom_prompt) },
                { "type": "image_url", "image_url": { "url": data_uri } }
            ]
        }]
    });

    let res = client
        .post("https://api.openai.com/v1/chat/completions")
        .bearer_auth(api_key)
        .json(&body)
        .send()
        .await
        .map_err(|e| AppError::Internal(format!("Gagal menghubungi OpenAI API: {e}")))?;

    if !res.status().is_success() {
        let status = res.status();
        let text = res.text().await.unwrap_or_default();
        return Err(AppError::Internal(format!(
            "OpenAI API mengembalikan error {status}: {text}"
        )));
    }

    let json: serde_json::Value = res
        .json()
        .await
        .map_err(|e| AppError::Internal(format!("Respons OpenAI bukan JSON valid: {e}")))?;

    let raw_text = json["choices"][0]["message"]["content"]
        .as_str()
        .ok_or_else(|| AppError::Internal("Respons OpenAI kosong".into()))?;

    parse_ai_json_text(raw_text)
}

fn parse_ai_json_text(raw: &str) -> Result<RawAiExtraction, AppError> {
    let trimmed = raw
        .trim()
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();

    serde_json::from_str::<RawAiExtraction>(trimmed)
        .map_err(|e| AppError::Internal(format!("Output JSON Vision AI tidak sesuai skema: {e}")))
}

fn json_val_to_decimal(val: &serde_json::Value) -> Option<Decimal> {
    match val {
        serde_json::Value::Number(n) => parse_indonesian_decimal(&n.to_string()),
        serde_json::Value::String(s) => parse_indonesian_decimal(s),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageBuffer, Rgba};

    #[test]
    fn unreadable_or_non_positive_qty_is_not_coerced_to_one() {
        let null_val = serde_json::Value::Null;
        let corrupt_val = serde_json::Value::String("??".into());
        let zero_val = serde_json::json!(0);

        assert!(json_val_to_decimal(&null_val).filter(|d| *d > Decimal::ZERO).is_none());
        assert!(json_val_to_decimal(&corrupt_val).filter(|d| *d > Decimal::ZERO).is_none());
        assert!(json_val_to_decimal(&zero_val).filter(|d| *d > Decimal::ZERO).is_none());
    }

    #[test]
    fn model_slug_sanitizer_blocks_path_injection() {
        assert!(sanitize_model_slug("gemini-3.8-flash", "gemini-3.8-flash").is_ok());
        assert!(sanitize_model_slug("../evil/endpoint?x=1", "gemini-3.8-flash").is_err());
    }

    #[test]
    fn preprocess_decodes_and_archives_unique_webp() {
        let base_dir = std::env::temp_dir().join("mycasier_vision_test");
        let _ = fs::create_dir_all(&base_dir);
        let src = base_dir.join("sample_nota.png");

        let img: ImageBuffer<Rgba<u8>, Vec<u8>> =
            ImageBuffer::from_pixel(32, 24, Rgba([240, 240, 240, 255]));
        img.save(&src).expect("save png");

        let (rel_webp, bytes) =
            preprocess_and_archive_webp(&src, &base_dir).expect("webp archive");
        assert!(rel_webp.starts_with("receipts-webp/sample_nota-"));
        assert!(rel_webp.ends_with(".webp"));
        assert!(!bytes.is_empty());

        let _ = fs::remove_dir_all(&base_dir);
    }
}
