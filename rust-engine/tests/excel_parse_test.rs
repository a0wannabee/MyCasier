use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

use mycasier_rust_engine::excel::{parse_indonesian_decimal, parse_spreadsheet_file};
use rust_decimal::Decimal;
use std::str::FromStr;

#[test]
fn parses_indonesian_rupiah_and_decimal_formats_accurately() {
    assert_eq!(
        parse_indonesian_decimal("Rp 120.000"),
        Some(Decimal::from_str("120000").expect("dec"))
    );
    assert_eq!(
        parse_indonesian_decimal("120.000,50"),
        Some(Decimal::from_str("120000.50").expect("dec"))
    );
    assert_eq!(
        parse_indonesian_decimal("0,5"),
        Some(Decimal::from_str("0.5").expect("dec"))
    );
    assert_eq!(
        parse_indonesian_decimal("0.2500"),
        Some(Decimal::from_str("0.2500").expect("dec"))
    );
}

#[test]
fn parses_csv_with_valid_warning_and_error_rows() {
    let tmp_path: PathBuf = std::env::temp_dir().join("mycasier_test_stock_in.csv");
    let csv_body = "\
sku,nama_barang,satuan,isi_kemasan,qty,harga_beli,diskon
IDM-GRG-01,Indomie Goreng,dus,40,2,Rp 120.000,0
BRS-RMS-01,Beras Ramos,kg,1,0.5,13.500,0
TLR-AYM-01,Telur Ayam,dus,,1,Rp 58.000,0
BAD-ROW,Barang Rusak,pcs,1,-5,1000,0
";
    fs::write(&tmp_path, csv_body).expect("write temp csv");

    let result = parse_spreadsheet_file(
        &tmp_path,
        &HashMap::new(),
        &["pcs".into(), "dus".into(), "kg".into()],
    )
    .expect("parse csv");

    let _ = fs::remove_file(&tmp_path);

    assert_eq!(result.engine, "rust-calamine");
    assert_eq!(result.valid_rows.len(), 2);
    assert_eq!(result.warning_rows.len(), 1); // missing conversion_factor for dus
    assert_eq!(result.error_rows.len(), 1); // negative qty
}
