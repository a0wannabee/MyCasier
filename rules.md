# Aturan Engineering, Logika Bisnis & Keamanan (Rules) — MyCasier

> **Versi Dokumen:** 1.4.0 (Accounting & LAN DNS Hardening Release)  
> **Sifat Dokumen:** Mengikat (*Mandatory Invariants*) bagi seluruh developer manusia maupun AI Coding Agent.

---

## 1. Aturan Emas Keuangan, Presisi, & Stok

1. **Presisi Desimal Ketat & Larangan Floating-Point:**
   - Dilarang menggunakan `FLOAT` / `DOUBLE` / tipe `number` float biasa untuk kalkulasi uang dan stok.
   - **PostgreSQL:** `NUMERIC(15, 2)` untuk nominal transaksi/saldo Rupiah, **`NUMERIC(15, 4)` untuk seluruh harga modal/HPP per satuan** (`avg_cost`, `last_buy_cost`, `prev_avg_cost`, `new_avg_cost`, `stock_movements.unit_cost`, `base_unit_cost_snapshot`), dan `NUMERIC(14, 4)` untuk kuantitas stok serta faktor konversi.
   - **PHP / Rust / TypeScript:** Gunakan `Brick\Math\BigDecimal` (atau `bcmath` skala >= 4) di Laravel, `rust_decimal::Decimal` di Rust, dan `decimal.js-light` di React. Bulatkan ke 2 desimal hanya pada hasil akhir subtotal baris (`line_cogs_snapshot`) dan saat ditampilkan ke UI.

2. **Pencegahan Laba Palsu pada Produk Tanpa HPP (`Zero-Cost Guard`):**
   - Saat checkout transaksi, penentuan `base_unit_cost_snapshot` wajib mengikuti rantai berikut:
     1. Gunakan `products.avg_cost` apabila `> 0` (`cost_status = 'verified'`).
     2. Jika `0`, gunakan `products.last_buy_cost` apabila `> 0` (`cost_status = 'fallback_last_buy'`).
     3. Jika keduanya `0`: secara default **tolak transaksi item tersebut** sampai modal awal diisi. Apabila kebijakan darurat toko mengizinkan jual tanpa modal, wajib tandai `cost_status = 'unverified_zero'` dan `transactions.has_unverified_cost = TRUE`, lalu **pisahkan dari angka Laba Kotor terverifikasi** di dashboard Manajer.

3. **Idempotensi Wajib pada Seluruh Mutasi Uang & Stok Kasir (`client_uuid`):**
   - Browser wajib membuat `client_uuid` (`crypto.randomUUID()`) sebelum mengirim request `POST /pos/checkout`, `POST /pos/returns`, dan `POST /customers/debt-payments`.
   - Backend wajib mengecek `UNIQUE (store_id, client_uuid)` di dalam transaksi database: jika UUID tersebut sudah tercatat, kembalikan *response* sukses dari data yang sudah ada tanpa memotong stok atau mendebit kas/kasbon ulang.

4. **Aturan Cutoff Periode, Void Lintas Tengah Malam, & Akuntansi Retur (Anti Double-Count):**
   - **Zona Waktu Toko:** Seluruh batas hari/bulan laporan wajib dievaluasi dalam zona waktu `stores.timezone` (misal `'Asia/Jakarta'`).
   - **Void (`transactions.status = 'voided'`):** **HANYA boleh dilakukan selama `cashier_shifts.status = 'open'` pada shift tempat transaksi tersebut dibuat** (tanpa pembatasan tanggal kalender yang sama agar shift malam yang melewati pukul `00:00` tetap bisa melakukan koreksi Void sebelum tutup shift, wajib PIN Manajer `pos.void_approve`). Saat Void terjadi, stok dikembalikan (`sale_void_in`) dan `products.avg_cost` direkalkulasi memakai `base_unit_cost_snapshot`.
   - **Retur Penjualan (`transaction_returns` & `transaction_return_items`):** Wajib digunakan untuk **retur sebagian item** maupun **pembatalan transaksi setelah shift ditutup** (wajib PIN Manajer `pos.return_approve`), dan selalu diakui pada tanggal `returned_at`.
   - **Shift Nullable pada Retur Non-Tunai:** `transaction_returns.cashier_shift_id` bernilai `NULL` apabila `refund_cash = 0` (misal refund murni memotong saldo kasbon pelanggan atau via transfer), dan wajib `NOT NULL` merujuk shift `'open'` apabila `refund_cash > 0`.
   - **Perlakuan HPP & Stok pada Barang Retur (Anti Hitung Ganda Kerugian):**
     - `total_cogs_reversed` **wajib membalik HPP penjualan (`cogs_reversed_line`) untuk SEMUA baris retur** (baik `'good_restock'` maupun `'damaged_writeoff'`).
     - Untuk **`'good_restock'` (Layak Jual Kembali):** Stok bertambah `+base_qty_returned` (`return_good_in`), dan **`products.avg_cost` wajib direkalkulasi** menggunakan `base_unit_cost_snapshot` baris struk asal (`if old_qty <= 0 then snapshot else ((old_qty * old_avg) + (ret_qty * snapshot)) / (old_qty + ret_qty)`) agar nilai persediaan neraca sama persis dengan HPP yang dipulihkan.
     - Untuk **`'damaged_writeoff'` (Barang Rusak):** Mencatat `return_damaged_in` (`+qty`) lalu seketika `damage_out` (`-qty`) pada `unit_cost = base_unit_cost_snapshot` (saldo stok layak jual tidak bertambah, HPP penjualan terbalik `0`, dan nilai barang rusak tercatat **tepat 1 kali** di `Nilai Kerugian Stok`).

5. **Rumus Prorata Refund pada Transaksi Berdiskon Nota, Pajak (`tax_refunded`), & Pembulatan:**
   - Agar pengembalian dana retur sebagian tidak pernah melebihi `grand_total` sekaligus memisahkan porsi pajak dari Omzet Penjualan Bersih, setiap baris retur wajib menghitung:
     1. `line_ratio = qty_returned / item.qty`
     2. `gross_return_share = item.line_total * line_ratio`
     3. `weight = gross_return_share / transaction.subtotal` *(di mana `transaction.subtotal = SUM(all items line_total)`)*
     4. `net_revenue_refund_line = ROUND(gross_return_share - (transaction.discount_amount * weight), 2)`
     5. `tax_refunded_line = ROUND(transaction.tax_amount * weight, 2)`
     6. `refund_line_total = net_revenue_refund_line + tax_refunded_line`
   - Header `transaction_returns` menyimpan `tax_refunded = SUM(tax_refunded_line)` dan `total_refund_amount = SUM(refund_line_total)`, sehingga pengurang **Omzet Penjualan Bersih** adalah **`total_refund_amount - tax_refunded`** (konsisten *excl. pajak* dengan rumus Omzet Kotor `grand_total - tax_amount`).
   - **Aturan Penutup Selisih Pembulatan (`Final Return Cap`):** Akumulasi seluruh `total_refund_amount` atas satu transaksi **dilarang melebihi `transaction.grand_total`**. Apabila seluruh sisa barang pada struk tersebut diretur habis (retur terakhir), maka `tax_refunded = transaction.tax_amount - total_tax_already_refunded` dan `total_refund_amount = transaction.grand_total - total_already_refunded` (otomatis menyerap sisa pembulatan prorata 1 perak maupun `rounding_amount` tunai awal).

6. **Pemisahan Akrual vs Kas Laci & Rekonsiliasi QRIS Statis:**
   - Kas laci shift (`expected_closing_cash`) hanya menghitung transaksi `status = 'completed'` pada `cashier_shift_id` tersebut (`paid_cash`), ditambah cicilan kasbon tunai shift tersebut, dikurangi `transaction_returns.refund_cash` shift tersebut, dan ditambah/dikurangi `cash_drawer_logs`.
   - Pembayaran **QRIS Statis** tidak masuk laci tunai dan wajib diverifikasi Manajer melalui modul **Rekonsiliasi Harian QRIS (`qris_reconciliations`)** terhadap mutasi rekening merchant sebenarnya.

7. **Konfirmasi Wajib Isi Kemasan & Harga Jual Saat Stok Masuk (Anti Salah Harga Dus):**
   - **Dilarang Mematok Rasio Kemasan Global:** Setiap baris input stok kemasan (`Dus`, `Pack`, `Bal`, `Renteng`) wajib menampilkan kolom konfirmasi **`Isi per Kemasan (conversion_factor)`**.
   - **Proteksi Perubahan Isi Kemasan (`save_conversion_as_default = FALSE`):** Checkbox *"Simpan sebagai standar isi kemasan produk"* wajib default **`FALSE`**. Apabila penginput mencentang `TRUE` dan nilai `conversion_factor` berubah dari nilai lama (misal isi Dus berubah dari `40` menjadi `12`), **UI dan Backend FormRequest WAJIB meminta konfirmasi/input ulang `sell_price` untuk satuan kemasan tersebut** agar tidak pernah terjadi dus isi 12 terjual dengan harga dus isi 40 (atau sebaliknya).
   - **Kalkulasi Modal Satuan & Konfirmasi Harga Jual Real-Time:** Layar Stok Masuk menampilkan modal satuan nota yang sedang diinput (`net_base_buy_cost = subtotal / base_qty_added`) berdampingan dengan **Harga Jual Sebelumnya** (`prev_base_sell_price`) atau saran pembulatan, dan bebas dikonfirmasi oleh **Pegawai (`staff`)**, **Manajer**, maupun **Super Admin** tanpa blokir PIN (wajib merekam jejak perubahan ke `audit_logs` untuk Riwayat Manajer).

8. **Transaksi Atomik & Row-Level Locking:**
   - Seluruh mutasi saldo `products.stock_qty`, `customers.current_debt_balance`, dan `cashier_shifts` wajib di dalam `DB::transaction()` dengan `lockForUpdate()`, serta selalu menulis jejak pada `stock_movements` dan `audit_logs`.

---

## 2. Aturan Multi-Store, Keamanan RBAC, & Jaringan HTTPS LAN

1. **Composite Uniqueness Berbasis `store_id`:**
   - Dilarang membuat constraint `UNIQUE` global pada `product_units.barcode`, `products.sku`, `customers.code`, `transactions.invoice_number`, `transaction_returns.return_number`, maupun `stock_receipts.receipt_number`. Semuanya **wajib** dikompositkan dengan `store_id`, contoh: `UNIQUE (store_id, barcode) WHERE barcode IS NOT NULL`.
   - Semua query model operasional wajib difilter dengan `store_id` (Global Scope `BelongsToStore`).

2. **Batas Presisi Akses Data Modal pada Role Pegawai (`staff`):**
   - Saat alur **Stok Masuk**, `staff` **hanya boleh** melihat harga beli nota yang sedang ia input sendiri (`unit_buy_price` & `net_base_buy_cost` nota tersebut) beserta harga jual (`sell_price` / `prev_base_sell_price`) untuk menentukan konfirmasi harga jual.
   - Backend Laravel **wajib memfilter keluar** seluruh field HPP akumulasi/historis toko (**`products.avg_cost`**, **`products.last_buy_cost`**, **`prev_avg_cost`**, **`new_avg_cost`**, **`cogs_snapshot`**) dari setiap *response* JSON / Inertia Props untuk role `staff` di seluruh halaman (Katalog Produk, Kasir POS, maupun Stok Masuk), serta memblokir penuh (`403 Forbidden`) seluruh endpoint laporan keuangan toko (`/finance/*`).

3. **Wajib HTTPS Resmi di LAN Lokal + Proteksi Bypass Private DNS Android:**
   - Browser memblokir **WebUSB**, **WebBluetooth**, **Kamera (`getUserMedia`)**, dan **Secure Session Cookie** pada origin `http://192.168.x.x`.
   - Deployment Mini-Server Ubuntu 24.04 wajib mematikan `DNSStubListener` pada `systemd-resolved` terlebih dahulu agar port `53` tidak bentrok, lalu menjalankan **Caddy v2 (TLS DNS-01 Cloudflare)** + **AdGuard Home**.
   - Untuk mencegah Wi-Fi pengunjung/keluarga ikut putus internet jika Mini-Server dimatikan serta mengatasi router ISP (ZTE/Huawei) yang mengunci DHCP DNS: rekomendasikan **SSID Wi-Fi khusus Kasir** dengan **DNS Statis = IP Mini-Server** langsung pada perangkat kasir (atau aktifkan DHCP Server AdGuard Home pada jaringan khusus kasir), serta wajib matikan **Android Private DNS (DoT)** dan **Browser Secure DNS (DoH)** di perangkat kasir.

4. **Aset & Font 100% Self-Hosted (Bebas CDN Eksternal):**
   - Font `Plus Jakarta Sans` dan `JetBrains Mono` (`.woff2`), seluruh ikon, serta script aplikasi wajib di-host lokal di dalam `web/public/`. Dilarang memuat Google Fonts CDN atau script eksternal agar aplikasi tidak mengalami *timeout* saat internet ISP toko mati.

5. **Keamanan Rust Sidecar & Kredensial AI:**
   - Rust Sidecar hanya *bind* ke `127.0.0.1:8081` dengan verifikasi *constant-time* `X-Internal-Token`.
   - API Key Vision AI disimpan terenkripsi (`Crypt::encryptString`) di PostgreSQL dan tidak pernah dikirim utuh ke browser.

---

## 3. Standar Kualitas Kode & Pengujian

- **Laravel (`web/`):** Tanpa Redis (gunakan driver `database` untuk session, cache, dan queue); gunakan *Action Pattern*; wajib lolos `php artisan test` dan `./vendor/bin/pint`.
- **Rust (`rust-engine/`):** Bebas `.unwrap()`/`.expect()` di jalur request; gunakan `rust_decimal`; wajib lolos `cargo fmt --check`, `cargo clippy -- -D warnings`, dan `cargo test`.
- **Frontend (`web/resources/js/`):** TypeScript `strict: true`; kompilasi struk thermal ESC/POS wajib berjalan di sisi klien (`escposEncoder.ts`) dengan unit test *byte layout* 32 karakter (58mm) & 48 karakter (80mm); wajib lulus uji responsif Mobile (`375px`), Tablet (`820px`), dan Desktop (`1366px+`).
