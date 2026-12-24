use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use strsim::jaro_winkler;

#[derive(Debug, Clone, Deserialize)]
pub struct CatalogUnitInfo {
    pub product_unit_id: i64,
    pub unit_code: String,
    pub is_base: bool,
    pub conversion_factor: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CatalogProductInfo {
    pub id: i64,
    pub sku: String,
    pub name: String,
    pub units: Vec<CatalogUnitInfo>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AliasRecord {
    pub supplier_id: Option<i64>,
    pub alias_normalized: String,
    pub raw_unit_hint: Option<String>,
    pub product_id: i64,
    pub product_unit_id: Option<i64>,
    pub usage_count: i32,
}

#[derive(Debug, Clone, Serialize)]
pub struct CandidateProduct {
    pub product_id: i64,
    pub product_name: String,
    pub sku: String,
    pub score: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct MatchOutcome {
    pub matched_product_id: Option<i64>,
    pub matched_product_name: Option<String>,
    pub matched_product_unit_id: Option<i64>,
    pub matched_unit_code: Option<String>,
    pub confidence_score: f64,
    pub match_status: &'static str, // exact_alias | high_confidence | needs_review | new_product
    pub top_candidates: Vec<CandidateProduct>,
}

pub fn normalize_text(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut prev_space = true;

    for ch in raw.chars() {
        if ch.is_alphanumeric() {
            for lower in ch.to_lowercase() {
                out.push(lower);
            }
            prev_space = false;
        } else if !prev_space {
            out.push(' ');
            prev_space = true;
        }
    }

    out.trim().to_string()
}

pub fn normalize_unit_hint(raw_unit: Option<&str>) -> Option<String> {
    let cleaned = raw_unit?.trim().to_ascii_lowercase();
    if cleaned.is_empty() {
        return None;
    }

    let mapped = match cleaned.as_str() {
        "ds" | "dus" | "krt" | "karton" | "ctn" | "box" => "dus",
        "pk" | "pak" | "pack" | "ball" | "bal" | "slop" => "pack",
        "rtg" | "renteng" | "rntg" => "rtg",
        "kg" | "kilo" | "kilogram" => "kg",
        "ons" => "ons",
        "gr" | "gram" | "g" => "gr",
        "ltr" | "liter" | "l" => "ltr",
        "pcs" | "pc" | "bks" | "bungkus" | "btl" | "botol" | "biji" | "bh" | "buah" | "sch" | "sachet" => "pcs",
        other => other,
    };

    Some(mapped.to_string())
}

pub fn match_receipt_item(
    raw_text: &str,
    raw_unit: Option<&str>,
    supplier_id: Option<i64>,
    catalog: &[CatalogProductInfo],
    aliases: &[AliasRecord],
) -> MatchOutcome {
    let normalized = normalize_text(raw_text);
    let unit_hint = normalize_unit_hint(raw_unit);

    // 1. Exact Alias Lookup (prefer supplier-specific alias, then global store alias)
    let mut best_alias: Option<&AliasRecord> = None;
    for alias in aliases {
        if alias.alias_normalized != normalized {
            continue;
        }
        let supplier_matches = alias.supplier_id.is_some() && alias.supplier_id == supplier_id;
        let is_global = alias.supplier_id.is_none();

        if !supplier_matches && !is_global {
            continue;
        }

        match best_alias {
            None => best_alias = Some(alias),
            Some(current) => {
                let current_specific = current.supplier_id.is_some() && current.supplier_id == supplier_id;
                if (supplier_matches && !current_specific)
                    || (supplier_matches == current_specific && alias.usage_count > current.usage_count)
                {
                    best_alias = Some(alias);
                }
            }
        }
    }

    if let Some(alias) = best_alias {
        if let Some(prod) = catalog.iter().find(|p| p.id == alias.product_id) {
            let chosen_unit = alias
                .product_unit_id
                .and_then(|uid| prod.units.iter().find(|u| u.product_unit_id == uid))
                .or_else(|| pick_best_unit(prod, unit_hint.as_deref()));

            return MatchOutcome {
                matched_product_id: Some(prod.id),
                matched_product_name: Some(prod.name.clone()),
                matched_product_unit_id: chosen_unit.map(|u| u.product_unit_id),
                matched_unit_code: chosen_unit.map(|u| u.unit_code.clone()),
                confidence_score: 1.0,
                match_status: "exact_alias",
                top_candidates: vec![CandidateProduct {
                    product_id: prod.id,
                    product_name: prod.name.clone(),
                    sku: prod.sku.clone(),
                    score: 1.0,
                }],
            };
        }
    }

    // 2. Fuzzy similarity against store catalog (Jaro-Winkler + Token overlap)
    let mut scored: Vec<(&CatalogProductInfo, f64)> = catalog
        .iter()
        .map(|prod| {
            let prod_norm = normalize_text(&prod.name);
            let sku_norm = normalize_text(&prod.sku);
            let score = combined_similarity(&normalized, &prod_norm, &sku_norm);
            (prod, score)
        })
        .collect();

    scored.sort_by(|a, b| b.1.total_cmp(&a.1));

    let top_candidates: Vec<CandidateProduct> = scored
        .iter()
        .take(3)
        .filter(|(_, s)| *s >= 0.35)
        .map(|(p, s)| CandidateProduct {
            product_id: p.id,
            product_name: p.name.clone(),
            sku: p.sku.clone(),
            score: (*s * 10000.0).round() / 10000.0,
        })
        .collect();

    if let Some((best_prod, best_score)) = scored.first().copied() {
        let rounded_score = (best_score * 10000.0).round() / 10000.0;

        if rounded_score >= 0.90 {
            let chosen_unit = pick_best_unit(best_prod, unit_hint.as_deref());
            return MatchOutcome {
                matched_product_id: Some(best_prod.id),
                matched_product_name: Some(best_prod.name.clone()),
                matched_product_unit_id: chosen_unit.map(|u| u.product_unit_id),
                matched_unit_code: chosen_unit.map(|u| u.unit_code.clone()),
                confidence_score: rounded_score,
                match_status: "high_confidence",
                top_candidates,
            };
        }

        if rounded_score >= 0.50 {
            let chosen_unit = pick_best_unit(best_prod, unit_hint.as_deref());
            return MatchOutcome {
                matched_product_id: Some(best_prod.id),
                matched_product_name: Some(best_prod.name.clone()),
                matched_product_unit_id: chosen_unit.map(|u| u.product_unit_id),
                matched_unit_code: chosen_unit.map(|u| u.unit_code.clone()),
                confidence_score: rounded_score,
                match_status: "needs_review",
                top_candidates,
            };
        }

        return MatchOutcome {
            matched_product_id: None,
            matched_product_name: None,
            matched_product_unit_id: None,
            matched_unit_code: unit_hint,
            confidence_score: rounded_score,
            match_status: "new_product",
            top_candidates,
        };
    }

    MatchOutcome {
        matched_product_id: None,
        matched_product_name: None,
        matched_product_unit_id: None,
        matched_unit_code: unit_hint,
        confidence_score: 0.0,
        match_status: "new_product",
        top_candidates: Vec::new(),
    }
}

fn pick_best_unit<'a>(
    prod: &'a CatalogProductInfo,
    unit_hint: Option<&str>,
) -> Option<&'a CatalogUnitInfo> {
    if let Some(hint) = unit_hint {
        if let Some(exact) = prod
            .units
            .iter()
            .find(|u| u.unit_code.eq_ignore_ascii_case(hint))
        {
            return Some(exact);
        }
    }

    prod.units
        .iter()
        .find(|u| u.is_base)
        .or_else(|| prod.units.first())
}

fn combined_similarity(query: &str, target_name: &str, target_sku: &str) -> f64 {
    if query.is_empty() || target_name.is_empty() {
        return 0.0;
    }

    if query == target_name || (!target_sku.is_empty() && query == target_sku) {
        return 1.0;
    }

    let jw = jaro_winkler(query, target_name);

    let q_tokens: HashSet<&str> = query.split_whitespace().collect();
    let t_tokens: HashSet<&str> = target_name.split_whitespace().collect();
    let union_len = q_tokens.union(&t_tokens).count().max(1);
    let intersect_len = q_tokens.intersection(&t_tokens).count();
    let token_jaccard = intersect_len as f64 / union_len as f64;

    let contains_bonus = if target_name.contains(query) || query.contains(target_name) {
        0.12
    } else {
        0.0
    };

    ((jw * 0.58) + (token_jaccard * 0.42) + contains_bonus).min(0.99)
}
