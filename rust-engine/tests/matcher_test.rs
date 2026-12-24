use mycasier_rust_engine::matcher::{
    match_receipt_item, normalize_text, normalize_unit_hint, AliasRecord, CatalogProductInfo,
    CatalogUnitInfo,
};

fn sample_catalog() -> Vec<CatalogProductInfo> {
    vec![
        CatalogProductInfo {
            id: 1,
            sku: "IDM-GRG-01".into(),
            name: "Indomie Goreng Original".into(),
            units: vec![
                CatalogUnitInfo {
                    product_unit_id: 10,
                    unit_code: "pcs".into(),
                    is_base: true,
                    conversion_factor: "1.0000".into(),
                },
                CatalogUnitInfo {
                    product_unit_id: 11,
                    unit_code: "dus".into(),
                    is_base: false,
                    conversion_factor: "40.0000".into(),
                },
            ],
        },
        CatalogProductInfo {
            id: 2,
            sku: "BRS-RMS-01".into(),
            name: "Beras Ramos Super Curah".into(),
            units: vec![CatalogUnitInfo {
                product_unit_id: 20,
                unit_code: "kg".into(),
                is_base: true,
                conversion_factor: "1.0000".into(),
            }],
        },
    ]
}

#[test]
fn normalizes_indonesian_unit_abbreviations() {
    assert_eq!(normalize_unit_hint(Some("DS")).as_deref(), Some("dus"));
    assert_eq!(normalize_unit_hint(Some("krt")).as_deref(), Some("dus"));
    assert_eq!(normalize_unit_hint(Some("rtg")).as_deref(), Some("rtg"));
    assert_eq!(normalize_unit_hint(Some("bks")).as_deref(), Some("pcs"));
    assert_eq!(normalize_unit_hint(Some("Kilo")).as_deref(), Some("kg"));
}

#[test]
fn matches_exact_alias_with_100_percent_confidence() {
    let catalog = sample_catalog();
    let aliases = vec![AliasRecord {
        supplier_id: Some(5),
        alias_normalized: normalize_text("IDM GRG SPC"),
        raw_unit_hint: Some("ds".into()),
        product_id: 1,
        product_unit_id: Some(11),
        usage_count: 3,
    }];

    let result = match_receipt_item("IDM GRG SPC!", Some("DS"), Some(5), &catalog, &aliases);

    assert_eq!(result.match_status, "exact_alias");
    assert_eq!(result.confidence_score, 1.0);
    assert_eq!(result.matched_product_id, Some(1));
    assert_eq!(result.matched_product_unit_id, Some(11));
}

#[test]
fn fuzzy_matches_similar_name_and_marks_unknown_as_new_product() {
    let catalog = sample_catalog();

    let fuzzy = match_receipt_item("Beras Ramos Super", Some("kg"), None, &catalog, &[]);
    assert_eq!(fuzzy.matched_product_id, Some(2));
    assert!(fuzzy.confidence_score >= 0.70);

    let unknown = match_receipt_item("Sabun Cuci Merek Baru XYZ", Some("bks"), None, &catalog, &[]);
    assert_eq!(unknown.match_status, "new_product");
    assert_eq!(unknown.matched_product_id, None);
}
