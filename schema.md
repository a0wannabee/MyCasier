# Skema Database PostgreSQL 17 — MyCasier

> **Versi Dokumen:** 1.4.0 (Accounting & LAN DNS Hardening Release)  
> **RDBMS:** PostgreSQL 17 (Tanpa Redis — Cache, Session, & Queue menggunakan tabel bawaan Laravel di PostgreSQL)  
> **Ekstensi Wajib:** `pg_trgm` (pencarian cepat kasir & *similarity* teks), `pgcrypto`  
> **Jumlah Tabel Domain Inti:** **27 Tabel** (+ 3 tabel infrastruktur standar Laravel: `sessions`, `cache`, `jobs`)

---

## 1. Prinsip Utama Desain Database

1. **Presisi Tinggi Tanpa Floating-Point (`FLOAT`/`REAL` Dilarang):**
   - **Nominal Transaksi & Saldo Rupiah:** `NUMERIC(15, 2)`.
   - **Harga Modal / HPP Per Satuan (`avg_cost`, `last_buy_cost`, `unit_cost`, `base_unit_cost_snapshot`):** Wajib **`NUMERIC(15, 4)`** agar pembagian harga beli kemasan (misal 3 pcs = Rp 10.000 -> `Rp 3.333,3333 / pcs`) tidak menimbulkan akumulasi selisih pembulatan. Pembulatan ke 2 desimal hanya dilakukan pada hasil akhir baris (`line_cogs_snapshot`) dan tampilan layar.
   - **Kuantitas Stok & Faktor Konversi:** `NUMERIC(14, 4)` untuk mendukung barang curah/timbangan (`0.5000 kg`, `0.2500 kg`, `1 ons = 0.1000 kg`).
2. **Isolasi Multi-Toko Penuh (`store_id` Composite Uniqueness):**
   - Seluruh kode unik bisnis **wajib dikompositkan dengan `store_id`** (`UNIQUE (store_id, barcode)`, `UNIQUE (store_id, sku)`, `UNIQUE (store_id, code)`, `UNIQUE (store_id, invoice_number)`, `UNIQUE (store_id, receipt_number)`) sehingga Cabang ke-2 kelak dapat mendaftarkan barcode pabrikan yang sama (misal barcode Indomie) tanpa bentrok.
3. **Idempotensi Mutasi Kasir (`client_uuid`):**
   - Tabel `transactions`, `transaction_returns`, dan `debt_payments` wajib memiliki `client_uuid UUID NOT NULL` (`UNIQUE (store_id, client_uuid)`) yang di-generate browser sebelum request dikirim. Klik ganda saat sinyal terputus tidak akan pernah memotong stok atau mencatat pembayaran dua kali.
4. **Immutability Periode Laporan & Pemisahan Void vs Retur:**
   - **Void (`status = 'voided'`)** hanya diizinkan selama **shift kasir tempat transaksi tersebut dibuat masih berstatus `'open'`** (mendukung penuh shift yang melewati tengah malam; seluruh batas tanggal laporan mengacu pada `stores.timezone`).
   - Pembatalan penuh maupun **retur sebagian** setelah shift ditutup wajib menggunakan tabel **`transaction_returns`** & **`transaction_return_items`**, yang diakui secara akuntansi pada tanggal `returned_at` sehingga **laporan laba periode lalu tidak pernah berubah mundur**.
5. **Perlindungan Laba Palsu (`cost_status`):**
   - Jika produk baru belum memiliki HPP (`avg_cost = 0` dan `last_buy_cost = 0`), penjualan diblokir secara default kecuali kebijakan darurat toko diaktifkan—yang dalam hal ini menandai baris transaksi dengan `cost_status = 'unverified_zero'` agar dipisahkan dari perhitungan Laba Kotor terverifikasi.

---

## 2. Entity-Relationship Diagram (ERD — 27 Tabel Domain)

```mermaid
erDiagram
    stores ||--o{ users : employs
    stores ||--o{ store_settings : configures
    stores ||--o{ products : owns
    stores ||--o{ product_units : scopes_barcode
    stores ||--o{ customers : serves
    stores ||--o{ cashier_shifts : runs
    stores ||--o{ transactions : records
    stores ||--o{ qris_reconciliations : verifies
    stores ||--o{ financial_entries : tracks

    roles ||--o{ users : assigned_to
    roles ||--o{ role_permissions : grants
    permissions ||--o{ role_permissions : included_in

    categories ||--o{ products : classifies
    units ||--o{ products : base_unit
    products ||--o{ product_units : converts_via
    units ||--o{ product_units : unit_ref
    products ||--o{ product_aliases : learned_as
    suppliers ||--o{ product_aliases : uses_term

    suppliers ||--o{ stock_receipts : supplies
    stock_receipts ||--o{ stock_receipt_items : contains
    products ||--o{ stock_receipt_items : restocks
    products ||--o{ stock_movements : ledger

    cashier_shifts ||--o{ cash_drawer_logs : logs
    cashier_shifts ||--o{ transactions : processes
    customers ||--o{ transactions : buys
    transactions ||--o{ transaction_items : has_lines
    transactions ||--o{ transaction_returns : returned_via
    transaction_returns ||--o{ transaction_return_items : return_lines
    cashier_shifts ||--o{ transaction_returns : refunds_from

    customers ||--o{ customer_debts : owes
    transactions ||--o| customer_debts : creates_debt
    customer_debts ||--o{ debt_payments : paid_by
    cashier_shifts ||--o{ debt_payments : collects_into
```

---

## 3. Spesifikasi 27 Tabel Domain Inti

### 3.1 Kelompok Organisasi, User, RBAC & Pengaturan Toko (Tabel 1–6)

#### 1. `stores`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID toko (MVP default `1`). |
| `code` | `VARCHAR(32)` | `UNIQUE NOT NULL` | Kode cabang internal (`MAIN-01`). |
| `name` | `VARCHAR(150)` | `NOT NULL` | Nama toko di aplikasi & struk. |
| `address` | `TEXT` | `NULL` | Alamat lengkap toko. |
| `phone` | `VARCHAR(30)` | `NULL` | Nomor kontak/WhatsApp toko. |
| `logo_path` | `VARCHAR(255)` | `NULL` | Path logo toko lokal. |
| `timezone` | `VARCHAR(50)` | `NOT NULL DEFAULT 'Asia/Jakarta'` | Zona waktu cutoff laporan harian. |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Status aktif cabang. |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | Timestamp standar. |

#### 2. `roles`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID role. |
| `slug` | `VARCHAR(50)` | `UNIQUE NOT NULL` | `super_admin`, `manager`, `staff`. |
| `name` | `VARCHAR(100)` | `NOT NULL` | Nama tampilan role. |
| `is_system` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | Mencegah 3 role inti dihapus. |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | Timestamp standar. |

#### 3. `permissions`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID permission. |
| `slug` | `VARCHAR(100)` | `UNIQUE NOT NULL` | Slug standar: `pos.access`, `pos.void_approve`, `pos.return_approve`, `pos.override_debt_limit`, `inventory.stock_in`, `products.manage`, `finance.view_dashboard`, `finance.manage_expenses`, `finance.reconcile_qris`, `admin.settings`. |
| `module` | `VARCHAR(50)` | `NOT NULL` | Grup modul di UI matriks RBAC. |
| `description` | `TEXT` | `NOT NULL` | Penjelasan Bahasa Indonesia untuk UI Super Admin. |

#### 4. `role_permissions`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `role_id` | `BIGINT` | `NOT NULL FK -> roles(id)` | Referensi role (`ON DELETE CASCADE`). |
| `permission_id` | `BIGINT` | `NOT NULL FK -> permissions(id)` | Referensi izin (`ON DELETE CASCADE`). |
| *(PK)* | - | `PRIMARY KEY (role_id, permission_id)` | Dapat di-toggle Super Admin via UI. |

#### 5. `users`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID pengguna. |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | Cabang utama pengguna. |
| `role_id` | `BIGINT` | `NOT NULL FK -> roles(id)` | Role aktif pengguna. |
| `name` | `VARCHAR(120)` | `NOT NULL` | Nama lengkap kasir/manajer. |
| `username` | `VARCHAR(60)` | `UNIQUE NOT NULL` | Username login. |
| `email` | `VARCHAR(150)` | `UNIQUE NULL` | Email opsional. |
| `password` | `VARCHAR(255)` | `NOT NULL` | Hash password (`Argon2id`/`Bcrypt`). |
| `pin_hash` | `VARCHAR(255)` | `NULL` | Hash 6-digit PIN otorisasi Manajer / Super Admin. |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Status akun aktif. |
| `last_login_at` | `TIMESTAMPTZ` | `NULL` | Waktu login terakhir. |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | Timestamp standar. |

#### 6. `store_settings`
Menyimpan form pengaturan tanpa coding oleh Super Admin (di-cache menggunakan Laravel Database Cache dengan invalidasi otomatis saat update).
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID setting. |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | Referensi toko. |
| `namespace` | `VARCHAR(60)` | `NOT NULL` | `branding`, `receipt`, `payment`, `inventory_rules`, `ai_vision`, `excel_mapper`. |
| `payload` | `JSONB` | `NOT NULL DEFAULT '{}'` | Konfigurasi tervalidasi FormRequest (`UNIQUE (store_id, namespace)`). |
| `updated_by` | `BIGINT` | `NULL FK -> users(id)` | Pengubah terakhir. |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | Waktu perubahan terakhir. |

---

### 3.2 Kelompok Katalog Produk, Multi-Satuan & Memori AI Nota (Tabel 7–12)

#### 7. `categories`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID kategori. |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | Referensi toko. |
| `name` | `VARCHAR(100)` | `NOT NULL` | Nama kategori (`UNIQUE (store_id, name)`). |
| `color_hex` | `VARCHAR(9)` | `NULL` | Warna badge opsional. |
| `sort_order` | `INTEGER` | `NOT NULL DEFAULT 0` | Urutan filter di kasir. |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Status tampil. |

#### 8. `units`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID satuan. |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | Referensi toko. |
| `code` | `VARCHAR(20)` | `NOT NULL` | `pcs`, `pack`, `rtg`, `dus`, `kg`, `ons`, `gr`, `ltr` (`UNIQUE (store_id, code)`). |
| `name` | `VARCHAR(60)` | `NOT NULL` | Nama lengkap satuan. |
| `allow_decimal` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | `TRUE` untuk barang curah (`kg`, `ltr`), `FALSE` untuk satuan bulat (`pcs`, `dus`). |

#### 9. `products`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID produk. |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | Referensi toko. |
| `category_id` | `BIGINT` | `NULL FK -> categories(id)` | Kategori barang. |
| `base_unit_id` | `BIGINT` | `NOT NULL FK -> units(id)` | Satuan dasar pencatatan stok (`pcs` atau `kg`). |
| `sku` | `VARCHAR(60)` | `NOT NULL` | Kode SKU per toko: **`UNIQUE (store_id, sku)`**. |
| `name` | `VARCHAR(200)` | `NOT NULL` | Nama produk (indeks GIN `pg_trgm`). |
| `image_path` | `VARCHAR(255)` | `NULL` | Foto produk opsional. |
| `stock_qty` | `NUMERIC(14, 4)` | `NOT NULL DEFAULT 0` | Saldo stok dalam **satuan dasar**. |
| `min_stock_qty` | `NUMERIC(14, 4)` | `NOT NULL DEFAULT 0` | Batas notifikasi stok menipis. |
| `avg_cost` | `NUMERIC(15, 4)` | `NOT NULL DEFAULT 0` | **HPP Moving Average (4 desimal)** per 1 satuan dasar. |
| `last_buy_cost` | `NUMERIC(15, 4)` | `NOT NULL DEFAULT 0` | Harga beli terakhir / estimasi modal awal per 1 satuan dasar (fallback jika `avg_cost = 0`). |
| `is_pinned_pos` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | Sematkan di deretan tombol cepat layar depan Kasir (pengganti ringan Layout Builder di MVP). |
| `allow_negative_stock` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | Izinkan stok minus saat barang fisik sudah datang tapi nota belum diinput. |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Status aktif jual. |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | Timestamp standar. |

#### 10. `product_units`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID satuan jual/beli produk. |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | **Wajib ada** agar constraint `UNIQUE (store_id, barcode)` valid lintas cabang! |
| `product_id` | `BIGINT` | `NOT NULL FK -> products(id)` | Referensi produk (`ON DELETE CASCADE`). |
| `unit_id` | `BIGINT` | `NOT NULL FK -> units(id)` | Referensi satuan (`UNIQUE (product_id, unit_id)`). |
| `is_base` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | `TRUE` untuk satuan dasar (`conversion_factor = 1.0000`). |
| `conversion_factor` | `NUMERIC(14, 4)` | `NOT NULL CHECK (> 0)` | Rasio ke satuan dasar (`Pack = 10.0000`, `Ons = 0.1000`). |
| `barcode` | `VARCHAR(80)` | `NULL` | Unik per toko: **`UNIQUE (store_id, barcode) WHERE barcode IS NOT NULL`**. |
| `sell_price` | `NUMERIC(15, 2)` | `NOT NULL CHECK (>= 0)` | Harga jual umum satuan ini. |
| `member_price` | `NUMERIC(15, 2)` | `NULL CHECK (>= 0)` | *(Should - Fase 2)* Harga khusus Member. |
| `wholesale_min_qty` | `NUMERIC(14, 4)` | `NULL` | *(Fase 2)* Minimal qty grosir. |
| `wholesale_price` | `NUMERIC(15, 2)` | `NULL` | *(Fase 2)* Harga grosir otomatis. |
| `is_default_pos_unit` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | Satuan default saat diklik di kasir. |

#### 11. `suppliers`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID supplier. |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | Referensi toko. |
| `name` | `VARCHAR(150)` | `NOT NULL` | Nama perusahaan / agen / grosir supplier. |
| `pic_name` | `VARCHAR(120)` | `NULL` | Nama PIC / Sales supplier. |
| `products_supplied` | `TEXT` | `NULL` | Daftar produk / SKU utama yang disuplai perusahaan ini. |
| `phone` | `VARCHAR(30)` | `NULL` | Nomor WhatsApp / telepon PIC/supplier. |
| `address` | `TEXT` | `NULL` | Alamat perusahaan supplier. |
| `notes` | `TEXT` | `NULL` | Catatan jadwal sales. |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | Timestamp standar. |

#### 12. `product_aliases`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID memori singkatan AI Nota. |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | Referensi toko. |
| `supplier_id` | `BIGINT` | `NULL FK -> suppliers(id)` | Spesifik supplier atau global toko (`NULL`). |
| `alias_normalized` | `VARCHAR(200)` | `NOT NULL` | Teks singkatan ternormalisasi (`idm grg spc`). |
| `raw_unit_hint` | `VARCHAR(30)` | `NULL` | Singkatan satuan di nota (`ds`, `krt`, `rtg`). |
| `product_id` | `BIGINT` | `NOT NULL FK -> products(id)` | Produk hasil konfirmasi review. |
| `product_unit_id` | `BIGINT` | `NULL FK -> product_units(id)` | Satuan produk tujuan. |
| `usage_count` | `INTEGER` | `NOT NULL DEFAULT 1` | Jumlah pemakaian alias. |

---

### 3.3 Kelompok Stok Masuk, Konfirmasi Harga Jual & Kartu Stok (Tabel 13–15)

#### 13. `stock_receipts`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID dokumen barang masuk. |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | Referensi toko. |
| `receipt_number` | `VARCHAR(50)` | `NOT NULL` | Nomor internal per toko: **`UNIQUE (store_id, receipt_number)`**. |
| `source_type` | `VARCHAR(20)` | `NOT NULL` | `'manual'`, `'excel'`, atau `'ai_receipt'`. |
| `supplier_id` | `BIGINT` | `NULL FK -> suppliers(id)` | Supplier pengirim. |
| `supplier_invoice_no` | `VARCHAR(100)` | `NULL` | Nomor nota fisik supplier. |
| `invoice_date` | `DATE` | `NOT NULL` | Tanggal pembelian / nota supplier. |
| `arrived_date` | `DATE` | `NULL` | Tanggal barang tiba di toko. |
| `payment_method` | `VARCHAR(20)` | `NOT NULL DEFAULT 'cash'` | Metode pembayaran pembelian: `'cash'` atau `'credit'`. |
| `due_date` | `DATE` | `NULL` | Tanggal jatuh tempo pembayaran (wajib bila `payment_method = 'credit'`). |
| `payment_status` | `VARCHAR(20)` | `NOT NULL DEFAULT 'paid'` | Status pelunasan utang dagang: `'paid'`, `'partial'`, atau `'unpaid'`. |
| `status` | `VARCHAR(25)` | `NOT NULL` | `'draft_review'`, `'committed'`, `'cancelled'` *(Pegawai, Manajer, & Super Admin dapat langsung commit tanpa tertahan PIN)*. |
| `has_price_or_cost_alert` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | `TRUE` jika ada perubahan harga jual, perubahan isi kemasan, atau fluktuasi modal tajam (untuk filter sorotan cepat di Riwayat Manajer). |
| `source_file_path` | `VARCHAR(255)` | `NULL` | Path arsip foto `.webp` atau file `.xlsx`. |
| `ai_raw_extraction` | `JSONB` | `NULL` | Payload mentah hasil Vision AI untuk keperluan audit. |
| `total_amount` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Total nilai pembelian nota. |
| `paid_amount` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Nominal pembelian yang sudah dibayarkan ke supplier (`total_amount` bila `'cash'`, bertambah saat pelunasan utang dagang). |
| `notes` | `TEXT` | `NULL` | Catatan penerimaan. |
| `created_by` | `BIGINT` | `NOT NULL FK -> users(id)` | User penginput & pengonfirmasi isi kemasan/harga jual. |
| `committed_at` | `TIMESTAMPTZ` | `NULL` | Waktu stok, HPP, & harga jual resmi diperbarui. |
| `paid_at` | `TIMESTAMPTZ` | `NULL` | Waktu terakhir pembayaran / pelunasan utang dagang ke supplier. |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | Timestamp standar. |

#### 14. `stock_receipt_items`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID baris barang masuk. |
| `stock_receipt_id` | `BIGINT` | `NOT NULL FK -> stock_receipts(id)` | Header dokumen (`ON DELETE CASCADE`). |
| `product_id` | `BIGINT` | `NULL FK -> products(id)` | Wajib `NOT NULL` saat status `'committed'`. |
| `product_unit_id` | `BIGINT` | `NULL FK -> product_units(id)` | Satuan beli di nota (misal `Dus`, `Pack`, `Kg`). |
| `raw_ocr_text` | `VARCHAR(255)` | `NULL` | Teks mentah hasil bacaan AI. |
| `ai_confidence` | `NUMERIC(5, 4)` | `NULL` | Skor kemiripan (`0.0000`–`1.0000`). |
| `qty_input` | `NUMERIC(14, 4)` | `NOT NULL` | Qty kemasan di nota (misal `1` Dus). |
| `conversion_factor` | `NUMERIC(14, 4)` | `NOT NULL` | **Isi per kemasan yang dikonfirmasi penginput** pada nota ini (misal `12.0000` pcs/dus, tidak dipatok global!). |
| `save_conversion_as_default` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | Default **`FALSE`** agar variasi isi kemasan satu kali tidak merusak harga jual kemasan lama. Jika dicentang `TRUE` dan nilainya berubah, wajib konfirmasi ulang `unit_sell_price_updates` satuan tersebut! |
| `base_qty_added` | `NUMERIC(14, 4)` | `NOT NULL` | Total satuan dasar masuk (`qty_input * conversion_factor`). |
| `unit_buy_price` | `NUMERIC(15, 2)` | `NOT NULL` | Harga beli per satuan kemasan di nota (misal `Rp 58.000` / dus). |
| `line_discount` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Potongan harga baris dari supplier. |
| `subtotal` | `NUMERIC(15, 2)` | `NOT NULL` | Nilai bersih baris pembelian. |
| `net_base_buy_cost` | `NUMERIC(15, 4)` | `NOT NULL` | Modal beli per 1 satuan dasar pada nota ini (`subtotal / base_qty_added`, misal `4833.3333`). |
| `prev_avg_cost` | `NUMERIC(15, 4)` | `NULL` | Snapshot HPP 4 desimal sebelum nota masuk. |
| `new_avg_cost` | `NUMERIC(15, 4)` | `NULL` | Snapshot HPP *Moving Average* 4 desimal sesudah nota komit. |
| `prev_base_sell_price` | `NUMERIC(15, 2)` | `NULL` | Harga jual satuan dasar sebelumnya (ditarik otomatis untuk konfirmasi barang fluktuatif spt telur/gula). |
| `confirmed_base_sell_price` | `NUMERIC(15, 2)` | `NOT NULL` | **Harga jual satuan dasar hasil konfirmasi penginput** (misal dibulatkan ke `Rp 5.000` atau dinaikkan mengikuti modal). |
| `sell_price_changed` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | `TRUE` jika penginput mengubah harga jual dari harga sebelumnya. |
| `unit_sell_price_updates` | `JSONB` | `NULL` | Rincian konfirmasi perubahan harga jual satuan bertingkat lainnya (`[{"product_unit_id": 12, "old": 55000, "new": 57000}]`). |

#### 15. `stock_movements`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID mutasi kartu stok (*immutable*). |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | Referensi toko. |
| `product_id` | `BIGINT` | `NOT NULL FK -> products(id)` | Produk terkait. |
| `movement_type` | `VARCHAR(30)` | `NOT NULL` | `'purchase_in'`, `'sale_out'`, `'sale_void_in'`, `'return_good_in'`, `'return_damaged_in'`, `'damage_out'`, `'opname_adjust'`. |
| `reference_type` | `VARCHAR(50)` | `NOT NULL` | `'stock_receipt'`, `'transaction'`, `'transaction_return'`, `'manual_adjustment'`. |
| `reference_id` | `BIGINT` | `NOT NULL` | ID dokumen referensi. |
| `qty_change` | `NUMERIC(14, 4)` | `NOT NULL` | Perubahan dalam satuan dasar (`+` / `-`). |
| `balance_before` | `NUMERIC(14, 4)` | `NOT NULL` | Saldo sebelum mutasi. |
| `balance_after` | `NUMERIC(14, 4)` | `NOT NULL` | Saldo setelah mutasi. |
| `unit_cost` | `NUMERIC(15, 4)` | `NOT NULL` | Nilai HPP **4 desimal** per satuan dasar saat mutasi. |
| `notes` | `VARCHAR(255)` | `NULL` | Keterangan mutasi. |
| `created_by` | `BIGINT` | `NOT NULL FK -> users(id)` | Pelaku mutasi. |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | Waktu mutasi. |

---

### 3.4 Kelompok Pelanggan, Shift Kasir, Transaksi Idempoten & Retur (Tabel 16–22)

#### 16. `customers`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID pelanggan (Kasbon & Member). |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | Referensi toko. |
| `code` | `VARCHAR(40)` | `NOT NULL` | Kode pelanggan unik per toko: **`UNIQUE (store_id, code)`**. |
| `name` | `VARCHAR(150)` | `NOT NULL` | Nama pelanggan (indeks `pg_trgm`). |
| `phone` | `VARCHAR(30)` | `NULL` | Nomor HP/WhatsApp. |
| `address` | `TEXT` | `NULL` | Alamat pelanggan kasbon. |
| `is_member` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | Flag harga khusus Member *(Fase 2)*. |
| `member_tier` | `VARCHAR(30)` | `NULL` | `'regular'`, `'wholesale'`, `'vip'`. |
| `allow_debt` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Status izin kasbon. |
| `credit_limit` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 500000` | Plafon kasbon sebelum wajib PIN Manajer. |
| `current_debt_balance` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Total sisa kasbon aktif. |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | Timestamp standar. |

#### 17. `cashier_shifts`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID shift laci kasir. |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | Referensi toko. |
| `user_id` | `BIGINT` | `NOT NULL FK -> users(id)` | Kasir penanggung jawab shift. |
| `opened_at` | `TIMESTAMPTZ` | `NOT NULL` | Waktu buka shift. |
| `closed_at` | `TIMESTAMPTZ` | `NULL` | Waktu tutup shift. |
| `status` | `VARCHAR(20)` | `NOT NULL DEFAULT 'open'` | `'open'` atau `'closed'`. |
| `opening_cash` | `NUMERIC(15, 2)` | `NOT NULL` | Modal uang kembalian awal di laci. |
| `expected_closing_cash` | `NUMERIC(15, 2)` | `NULL` | Uang fisik seharusnya menurut rumus resmi Seksi 5.6. |
| `actual_closing_cash` | `NUMERIC(15, 2)` | `NULL` | Uang fisik hasil hitungan kasir (*blind count*). |
| `cash_difference` | `NUMERIC(15, 2)` | `NULL` | `actual_closing_cash - expected_closing_cash`. |
| `closing_notes` | `TEXT` | `NULL` | Catatan selisih tutup shift. |

#### 18. `cash_drawer_logs`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID mutasi kas kecil laci non-penjualan. |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | Referensi toko. |
| `cashier_shift_id` | `BIGINT` | `NOT NULL FK -> cashier_shifts(id)` | Shift aktif terkait. |
| `type` | `VARCHAR(20)` | `NOT NULL` | `'cash_in'` (tambah receh) atau `'cash_out'` (ambil kas laci operasional). |
| `amount` | `NUMERIC(15, 2)` | `NOT NULL CHECK (> 0)` | Nominal uang tunai. |
| `reason` | `VARCHAR(255)` | `NOT NULL` | Keterangan mutasi laci. |
| `approved_by` | `BIGINT` | `NULL FK -> users(id)` | Otorisasi Manajer untuk `cash_out`. |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | Waktu pencatatan. |

#### 19. `transactions`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID transaksi penjualan. |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | Referensi toko. |
| `client_uuid` | `UUID` | `NOT NULL` | Kunci idempotensi dari browser: **`UNIQUE (store_id, client_uuid)`**. |
| `cashier_shift_id` | `BIGINT` | `NOT NULL FK -> cashier_shifts(id)` | Shift tempat transaksi terjadi. |
| `cashier_id` | `BIGINT` | `NOT NULL FK -> users(id)` | Kasir pelaksana. |
| `customer_id` | `BIGINT` | `NULL FK -> customers(id)` | Wajib jika Kasbon atau Member. |
| `invoice_number` | `VARCHAR(50)` | `NOT NULL` | Nomor struk per toko: **`UNIQUE (store_id, invoice_number)`**. |
| `status` | `VARCHAR(25)` | `NOT NULL DEFAULT 'completed'` | `'completed'`, `'voided'` *(hanya boleh selama `cashier_shift_id` masih `'open'`!)*, `'pending_dynamic_qris'`. |
| `has_unverified_cost` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | `TRUE` jika ada item terjual dengan HPP belum diketahui (`cost_status = 'unverified_zero'`). |
| `subtotal` | `NUMERIC(15, 2)` | `NOT NULL` | Akumulasi `SUM(transaction_items.line_total)` sebelum diskon nota/header, pajak, & pembulatan. |
| `discount_amount` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Diskon tingkat nota/header (di luar diskon per baris item). |
| `tax_amount` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Pajak opsional. |
| `rounding_amount` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Pembulatan uang tunai. |
| `grand_total` | `NUMERIC(15, 2)` | `NOT NULL` | Total tagihan akhir. |
| `total_cogs_snapshot` | `NUMERIC(15, 2)` | `NOT NULL` | Akumulasi `line_cogs_snapshot` seluruh item struk. |
| `payment_method` | `VARCHAR(30)` | `NOT NULL` | `'cash'`, `'qris_static'`, `'qris_dynamic'`, `'debt'`, `'split'`. |
| `paid_cash` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Uang tunai bersih yang masuk laci (`cash_received - change_amount`). |
| `cash_received` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Uang fisik dari tangan pembeli. |
| `change_amount` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Kembalian tunai. |
| `paid_qris` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Nominal pembayaran via QRIS. |
| `qris_buyer_note` | `VARCHAR(120)` | `NULL` | Nama pengirim / 4 digit akhir RRN QRIS Statis untuk mempermudah cek mutasi Manajer. |
| `debt_amount` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Nominal yang masuk Kasbon. |
| `void_reason` | `TEXT` | `NULL` | Alasan Void (khusus koreksi di shift terbuka yang sama). |
| `void_approved_by` | `BIGINT` | `NULL FK -> users(id)` | Manajer pemberi PIN Void. |
| `voided_at` | `TIMESTAMPTZ` | `NULL` | Waktu Void. |
| `transacted_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Waktu transaksi terjadi. |

#### 20. `transaction_items`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID item struk. |
| `transaction_id` | `BIGINT` | `NOT NULL FK -> transactions(id)` | Header transaksi (`ON DELETE CASCADE`). |
| `product_id` | `BIGINT` | `NOT NULL FK -> products(id)` | Produk terjual. |
| `product_unit_id` | `BIGINT` | `NOT NULL FK -> product_units(id)` | Satuan jual terpilih. |
| `product_name_snapshot` | `VARCHAR(200)` | `NOT NULL` | Snapshot nama produk. |
| `unit_code_snapshot` | `VARCHAR(20)` | `NOT NULL` | Snapshot kode satuan (`pcs`, `pack`, `kg`). |
| `qty` | `NUMERIC(14, 4)` | `NOT NULL CHECK (> 0)` | Kuantitas satuan jual. |
| `qty_returned` | `NUMERIC(14, 4)` | `NOT NULL DEFAULT 0` | Akumulasi qty yang sudah pernah diretur agar tidak bisa diretur melebihi pembelian! |
| `conversion_factor_snapshot` | `NUMERIC(14, 4)` | `NOT NULL` | Faktor konversi saat transaksi. |
| `base_qty_deducted` | `NUMERIC(14, 4)` | `NOT NULL` | Stok dasar yang dipotong. |
| `unit_sell_price` | `NUMERIC(15, 2)` | `NOT NULL` | Harga jual per satuan jual. |
| `is_member_price` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | Penanda harga khusus Member. |
| `discount_amount` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Potongan harga baris. |
| `line_total` | `NUMERIC(15, 2)` | `NOT NULL` | Subtotal baris bersih. |
| `base_unit_cost_snapshot` | `NUMERIC(15, 4)` | `NOT NULL` | **Snapshot HPP 4 desimal** per 1 satuan dasar (`avg_cost`, fallback ke `last_buy_cost`). |
| `line_cogs_snapshot` | `NUMERIC(15, 2)` | `NOT NULL` | `ROUND(base_qty_deducted * base_unit_cost_snapshot, 2)`. |
| `cost_status` | `VARCHAR(25)` | `NOT NULL DEFAULT 'verified'` | `'verified'`, `'fallback_last_buy'`, atau `'unverified_zero'` (mencegah laba palsu 100%!). |

#### 21. `transaction_returns`
Menangani **Retur Sebagian (Partial Return)** maupun **Pembatalan Penuh Lintas Shift / Lintas Hari / Lintas Bulan** tanpa merusak laporan periode masa lalu.
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID dokumen retur penjualan. |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | Referensi toko. |
| `client_uuid` | `UUID` | `NOT NULL` | Idempotensi retur: **`UNIQUE (store_id, client_uuid)`**. |
| `return_number` | `VARCHAR(50)` | `NOT NULL` | Nomor nota retur: **`UNIQUE (store_id, return_number)`**. |
| `transaction_id` | `BIGINT` | `NOT NULL FK -> transactions(id)` | Struk asal yang diretur. |
| `cashier_shift_id` | `BIGINT` | `NULL FK -> cashier_shifts(id)` | **Nullable apabila `refund_cash = 0`** (misal refund murni potong kasbon / transfer QRIS saat tidak ada shift terbuka); wajib `NOT NULL` jika `refund_cash > 0` (`CHECK (refund_cash = 0 OR cashier_shift_id IS NOT NULL)`). |
| `processed_by` | `BIGINT` | `NOT NULL FK -> users(id)` | Kasir/Manajer pemroses retur. |
| `approved_by` | `BIGINT` | `NOT NULL FK -> users(id)` | Manajer pemberi PIN otorisasi retur (`pos.return_approve`). |
| `total_refund_amount` | `NUMERIC(15, 2)` | `NOT NULL` | Nilai tagihan kotor prorata yang dikembalikan ke pelanggan (`refund_cash + refund_qris + debt_reduction_amount`, sudah termasuk `tax_refunded`), dijamin `<= grand_total` struk asal. |
| `tax_refunded` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | **Porsi pajak prorata yang ikut dikembalikan** pada dokumen retur ini (`SUM(tax_refunded_line)`), dipisahkan agar pengurang Omzet Penjualan Bersih tidak terpotong pajak! |
| `refund_cash` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Uang tunai yang dikeluarkan dari laci shift aktif ke pelanggan. |
| `refund_qris` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Pengembalian via transfer/QRIS toko. |
| `debt_reduction_amount` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Pemotongan otomatis saldo kasbon pelanggan jika transaksi asal masih berhutang. |
| `total_cogs_reversed` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | **Membalik HPP seluruh baris yang diretur** (baik `'good_restock'` maupun `'damaged_writeoff'`) agar tidak pernah dihitung ganda antara HPP Penjualan dan Kerugian Stok! |
| `reason` | `TEXT` | `NOT NULL` | Alasan retur wajib diisi. |
| `returned_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | **Tanggal pengakuan akuntansi retur** (mengikuti `stores.timezone`, tidak mengubah laporan periode lalu). |

#### 22. `transaction_return_items`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID baris item retur. |
| `transaction_return_id` | `BIGINT` | `NOT NULL FK -> transaction_returns(id)` | Header retur (`ON DELETE CASCADE`). |
| `transaction_item_id` | `BIGINT` | `NOT NULL FK -> transaction_items(id)` | Referensi baris struk asal. |
| `product_id` | `BIGINT` | `NOT NULL FK -> products(id)` | Produk yang dikembalikan. |
| `qty_returned` | `NUMERIC(14, 4)` | `NOT NULL CHECK (> 0)` | Kuantitas satuan jual yang diretur. |
| `base_qty_returned` | `NUMERIC(14, 4)` | `NOT NULL` | Kuantitas satuan dasar yang dikembalikan. |
| `restock_condition` | `VARCHAR(25)` | `NOT NULL` | `'good_restock'` (masuk kembali ke stok layak jual + rekalkulasi `avg_cost`) atau `'damaged_writeoff'` (mencatat `return_damaged_in` `+qty` lalu langsung `damage_out` `-qty` sehingga masuk 1x ke Nilai Kerugian Stok). |
| `tax_refunded_line` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Porsi pajak prorata baris ini yang dikembalikan (`ROUND(transaction.tax_amount * weight, 2)`). |
| `refund_line_total` | `NUMERIC(15, 2)` | `NOT NULL` | Total rupiah pengembalian baris ini termasuk `tax_refunded_line` (lihat rumus `rules.md` §1.5). |
| `cogs_reversed_line` | `NUMERIC(15, 2)` | `NOT NULL` | Pembalikan HPP penjualan baris asal (`ROUND(base_qty_returned * base_unit_cost_snapshot, 2)`) untuk **semua** kondisi retur. |

---

### 3.5 Kelompok Kasbon, Rekonsiliasi QRIS, Keuangan & Audit (Tabel 23–27)

#### 23. `customer_debts`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID catatan piutang kasbon. |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | Referensi toko. |
| `customer_id` | `BIGINT` | `NOT NULL FK -> customers(id)` | Pelanggan yang berhutang. |
| `transaction_id` | `BIGINT` | `UNIQUE NULL FK -> transactions(id)` | `NULL` jika migrasi saldo kasbon buku warung lama. |
| `principal_amount` | `NUMERIC(15, 2)` | `NOT NULL` | Pokok kasbon awal. |
| `paid_amount` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Total yang sudah dibayar/dipotong retur. |
| `remaining_amount` | `NUMERIC(15, 2)` | `NOT NULL` | Sisa hutang berjalan. |
| `due_date` | `DATE` | `NULL` | Tanggal jatuh tempo opsional. |
| `status` | `VARCHAR(20)` | `NOT NULL` | `'unpaid'`, `'partial'`, `'paid'`, `'voided'`. |
| `debt_limit_approved_by` | `BIGINT` | `NULL FK -> users(id)` | Manajer pemberi PIN jika melewati plafon `credit_limit`. |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | Timestamp standar. |

#### 24. `debt_payments`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID cicilan / pelunasan kasbon. |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | Referensi toko. |
| `client_uuid` | `UUID` | `NOT NULL` | Idempotensi cicilan: **`UNIQUE (store_id, client_uuid)`**. |
| `customer_debt_id` | `BIGINT` | `NOT NULL FK -> customer_debts(id)` | Piutang yang dibayar. |
| `cashier_shift_id` | `BIGINT` | `NULL FK -> cashier_shifts(id)` | Wajib terisi jika diterima di kasir agar kas laci shift akurat. |
| `received_by` | `BIGINT` | `NOT NULL FK -> users(id)` | Penerima pembayaran. |
| `amount` | `NUMERIC(15, 2)` | `NOT NULL CHECK (> 0)` | Nominal pembayaran. |
| `payment_method` | `VARCHAR(30)` | `NOT NULL` | `'cash'`, `'qris_static'`, `'transfer'`. |
| `notes` | `VARCHAR(255)` | `NULL` | Catatan pelunasan. |
| `paid_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Waktu pembayaran. |

#### 25. `qris_reconciliations`
Mencegah kebocoran/kecurangan konfirmasi manual **QRIS Statis** dengan mencocokkan total pencatatan kasir terhadap mutasi rekening merchant sebenarnya.
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID rekonsiliasi QRIS harian/shift. |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | Referensi toko. |
| `reconciliation_date` | `DATE` | `NOT NULL` | Tanggal transaksi QRIS yang dicocokkan. |
| `cashier_shift_id` | `BIGINT` | `NULL FK -> cashier_shifts(id)` | Opsional per shift atau rekap 1 hari penuh. |
| `system_qris_sales` | `NUMERIC(15, 2)` | `NOT NULL` | Total `transactions.paid_qris` (`status = 'completed'`). |
| `system_qris_debt_payments` | `NUMERIC(15, 2)` | `NOT NULL` | Total `debt_payments` via `'qris_static'`. |
| `system_qris_refunds` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Pengembalian via QRIS hari itu. |
| `expected_net_qris` | `NUMERIC(15, 2)` | `NOT NULL` | Total bersih QRIS tercatat di sistem. |
| `actual_settled_amount` | `NUMERIC(15, 2)` | `NOT NULL` | Total dana QRIS nyata di aplikasi merchant / mutasi bank (sebelum MDR atau ditambah MDR). |
| `mdr_fee_amount` | `NUMERIC(15, 2)` | `NOT NULL DEFAULT 0` | Potongan biaya MDR QRIS (jika ada, misal 0.7% -> otomatis bisa dibukukan ke beban operasional). |
| `difference_amount` | `NUMERIC(15, 2)` | `NOT NULL` | `(actual_settled_amount + mdr_fee_amount) - expected_net_qris` (negatif = uang kurang/klik palsu!). |
| `status` | `VARCHAR(20)` | `NOT NULL` | `'matched'` atau `'discrepancy'`. |
| `notes` | `TEXT` | `NULL` | Catatan investigasi selisih. |
| `attachment_path` | `VARCHAR(255)` | `NULL` | Bukti tangkapan layar laporan settlement aplikasi QRIS merchant. |
| `verified_by` | `BIGINT` | `NOT NULL FK -> users(id)` | Manajer pemeriksa. |
| `verified_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | Waktu verifikasi. |

#### 26. `financial_entries`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID pengeluaran / pemasukan non-penjualan. |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | Referensi toko. |
| `entry_type` | `VARCHAR(20)` | `NOT NULL` | `'expense'` atau `'other_income'`. |
| `category` | `VARCHAR(60)` | `NOT NULL` | `'listrik_air'`, `'gaji_pegawai'`, `'plastik_kemasan'`, `'biaya_mdr_qris'`, `'transport'`, `'sewa'`, `'lainnya'`. |
| `amount` | `NUMERIC(15, 2)` | `NOT NULL CHECK (> 0)` | Nominal Rupiah. |
| `payment_source` | `VARCHAR(30)` | `NOT NULL` | `'store_bank_or_safe'` atau `'cashier_drawer'`. |
| `cash_drawer_log_id` | `BIGINT` | `NULL FK -> cash_drawer_logs(id)` | Terhubung jika diambil dari uang tunai laci shift aktif. |
| `entry_date` | `DATE` | `NOT NULL` | Tanggal pengakuan biaya/pendapatan. |
| `description` | `TEXT` | `NOT NULL` | Keterangan lengkap. |
| `attachment_path` | `VARCHAR(255)` | `NULL` | Foto nota biaya operasional. |
| `created_by` | `BIGINT` | `NOT NULL FK -> users(id)` | Manajer/Super Admin pencatat. |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | Timestamp standar. |

#### 27. `audit_logs`
| Kolom | Tipe Data | Constraint | Keterangan |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | ID audit (*append-only*). |
| `store_id` | `BIGINT` | `NOT NULL FK -> stores(id)` | Referensi toko. |
| `actor_id` | `BIGINT` | `NULL FK -> users(id)` | Pelaku aksi. |
| `approver_id` | `BIGINT` | `NULL FK -> users(id)` | Manajer pemberi PIN/Approval. |
| `event_type` | `VARCHAR(80)` | `NOT NULL` | `stock.committed`, `product.sell_price_changed`, `product.conversion_changed`, `transaction.voided`, `transaction.returned`, `qris.discrepancy`, `admin.permission_toggled`, dll. |
| `auditable_type` | `VARCHAR(80)` | `NULL` | Nama entitas terkait. |
| `auditable_id` | `BIGINT` | `NULL` | ID entitas terkait. |
| `old_values` / `new_values` | `JSONB` | `NULL` | Perubahan nilai sebelum & sesudah. |
| `ip_address` | `INET` | `NULL` | IP perangkat. |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | Waktu kejadian. |

*(Catatan Ekstensi Fase 2: Saat fitur **Custom Fields Builder** diaktifkan pada Fase 2, ditambahkan tabel `custom_field_definitions` dan kolom `custom_attributes JSONB` pada `products`/`customers` tanpa mengubah struktur 27 tabel inti di atas).*

---

## 4. Indeks Kritis PostgreSQL (Multi-Store Safe)

```sql
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Pencarian instan produk di kasir (< 50ms)
CREATE INDEX idx_products_name_trgm ON products USING GIN (name gin_trgm_ops);
CREATE INDEX idx_products_store_pinned ON products (store_id, is_active, is_pinned_pos);

-- Barcode unik PER TOKO (aman saat kelak buka cabang ke-2!)
CREATE UNIQUE INDEX idx_product_units_store_barcode
    ON product_units (store_id, barcode)
    WHERE barcode IS NOT NULL;

-- Idempotensi checkout, retur, & cicilan kasbon
CREATE UNIQUE INDEX idx_transactions_idempotency ON transactions (store_id, client_uuid);
CREATE UNIQUE INDEX idx_returns_idempotency ON transaction_returns (store_id, client_uuid);
CREATE UNIQUE INDEX idx_debt_payments_idempotency ON debt_payments (store_id, client_uuid);

-- Pencarian cepat singkatan nota supplier (AI Alias)
CREATE INDEX idx_product_aliases_lookup ON product_aliases (store_id, alias_normalized);

-- Laporan keuangan & retur per periode
CREATE INDEX idx_transactions_store_date ON transactions (store_id, status, transacted_at DESC);
CREATE INDEX idx_returns_store_date ON transaction_returns (store_id, returned_at DESC);
CREATE INDEX idx_customer_debts_active ON customer_debts (store_id, customer_id, status)
    WHERE status IN ('unpaid', 'partial');
```

---

## 5. Rumus SQL Resmi Laporan Keuangan & Rekonsiliasi Laci Shift

Seluruh query laporan memfilter `store_id = :store_id` dan rentang waktu `:start_at` s/d `:end_at`:

1. **Omzet Penjualan Kotor Terverifikasi (Periode `:start_at`..`:end_at`):**
   `SUM(grand_total - tax_amount)` dari `transactions` di mana `status = 'completed'` dan `transacted_at BETWEEN :start_at AND :end_at`. *(Transaksi `voided` pada shift yang masih terbuka otomatis terkecuali; item dengan `cost_status = 'unverified_zero'` ditampilkan terpisah pada kartu peringatan HPP belum lengkap).*
2. **Pengurang Retur Penjualan Tanpa Pajak (Diakui pada Tanggal `returned_at`):**
   `SUM(total_refund_amount - tax_refunded)` dari `transaction_returns` di mana `returned_at BETWEEN :start_at AND :end_at`.
   *(Karena Omzet Kotor di poin 1 tidak memasukkan `tax_amount`, pengurang retur wajib mengurangi `tax_refunded` terlebih dahulu agar Omzet Penjualan Bersih tidak terpotong berlebih ketika fitur pajak diaktifkan!).*
3. **Omzet Penjualan Bersih:**
   `Omzet Penjualan Kotor - Pengurang Retur Penjualan`.
4. **HPP Penjualan Bersih (Net Sales COGS):**
   `SUM(transactions.total_cogs_snapshot WHERE status = 'completed' AND transacted_at BETWEEN :start_at AND :end_at) - SUM(transaction_returns.total_cogs_reversed WHERE returned_at BETWEEN :start_at AND :end_at)`.
   *(Karena `total_cogs_reversed` membalik HPP semua barang yang diretur termasuk yang rusak, HPP barang retur rusak terhapus bersih dari HPP Penjualan lalu dicatat tepat **satu kali** pada Nilai Kerugian Stok di poin 5 — bebas penghitungan ganda!).*
5. **Laba Kotor & Laba Bersih Toko:**
   - `Laba Kotor = Omzet Penjualan Bersih - HPP Penjualan Bersih`.
   - `Nilai Kerugian Stok = SUM(ABS(qty_change) * unit_cost)` dari `stock_movements` dengan `movement_type IN ('damage_out', 'opname_adjust')` dan `qty_change < 0` (termasuk langkah write-off `damage_out` dari retur rusak `'damaged_writeoff'`).
   - `Laba Bersih = Laba Kotor + Pemasukan Lain (other_income) - Pengeluaran Operasional (expense) - Nilai Kerugian Stok`.
6. **Ekspektasi Uang Tunai Fisik Laci Shift Kasir (`expected_closing_cash` untuk `:shift_id`):**
   ```sql
   SELECT
       s.opening_cash
     + COALESCE((SELECT SUM(t.paid_cash) FROM transactions t
                 WHERE t.cashier_shift_id = s.id AND t.status = 'completed'), 0)
     + COALESCE((SELECT SUM(dp.amount) FROM debt_payments dp
                 WHERE dp.cashier_shift_id = s.id AND dp.payment_method = 'cash'), 0)
     - COALESCE((SELECT SUM(tr.refund_cash) FROM transaction_returns tr
                 WHERE tr.cashier_shift_id = s.id), 0)
     + COALESCE((SELECT SUM(cdl.amount) FROM cash_drawer_logs cdl
                 WHERE cdl.cashier_shift_id = s.id AND cdl.type = 'cash_in'), 0)
     - COALESCE((SELECT SUM(cdl.amount) FROM cash_drawer_logs cdl
                 WHERE cdl.cashier_shift_id = s.id AND cdl.type = 'cash_out'), 0)
   AS expected_closing_cash
   FROM cashier_shifts s
   WHERE s.id = :shift_id;
   ```
