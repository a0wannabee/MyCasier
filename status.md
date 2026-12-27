# Status Proyek & Peta Jalan Implementasi — MyCasier

> **Pembaruan Terakhir:** 2026-12-27 (Core MVP + Hardening + Barcode Suite + Siklus Pembelian & Utang Dagang Selesai & Live di ASUS Ubuntu 24.04 Server — 57 Test / 617 Assertions Lulus)  
> **Fase Aktif:** Live Production di ASUS VivoBook E410MA (`Ubuntu 24.04 LTS` + Tailscale Funnel HTTPS)  

---

## 1. Ringkasan Status Saat Ini

| Area | Status | Keterangan |
| :--- | :---: | :--- |
| **Brainstorming & Audit Arsitektur (v1.2)** | Selesai | Seluruh 16 temuan audit (Kritis, Penting, Minor) & pemangkasan scope MVP telah diterapkan. |
| **Dokumentasi Fondasi (9 File)** | Selesai | `prd.md`, `architecture.md`, `schema.md`, `design-system.md`, `hardware.md`, `rules.md`, `CLAUDE.md`, `AGENTS.md`, `status.md`. |
| **Backend Core (`web/` - Laravel 12 + PG17)** | Selesai (Day 1–7) | Auth, Dynamic RBAC, PIN Manajer, Katalog, Stok Masuk 3 jalur, Shift Laci Blind Count, Checkout Idempoten, Buku Kasbon, Void Shift Aktif, Retur Prorata, Dashboard Laba Bersih, Rekonsiliasi QRIS, & Settings + Backup 1-Klik. |
| **Focused Sidecar (`rust-engine/` - Axum)** | Selesai | Axum `:8081`, `X-Internal-Token`, `/health`, Excel (`calamine`), & Vision AI Nota (`.webp` enhancer, Gemini/OpenAI, fuzzy matcher) + unit tests. |
| **Frontend & Browser ESC/POS (React 19 TS)** | Selesai (Day 1–7 + Barcode & Pembelian) | Soft Bento v1.5 responsif 100% self-hosted fonts: Live Overview (+ Utang Dagang & Jatuh Tempo), POS (`Tutup Kasir`, `Uang Pas (F8)`, Zoom QRIS, Global HID Scan + Kamera 1D Beruntun + Link/Reaktivasi Barcode), Kasbon, Siklus Pembelian & Stok Masuk (Daftar Supplier PIC/WA/Produk, Cash/Kredit + Jatuh Tempo, Tgl Tiba, `.xlsx` multi-kolom, auto-create produk, & Global/Kamera Scan), Produk (Generator Barcode Internal `20...` non-curah + Cetak Label ESC/POS `GS k` & Stiker SVG), Keuangan (+ Pelunasan Utang Dagang & WIB), Pengguna, & Pengaturan. |
| **Live Server Ubuntu 24.04 + Tailscale Funnel** | Aktif / Live | Deployed di laptop server Ubuntu 4GB (`Nginx + PHP-FPM 8.3 + PostgreSQL 17 + systemd mycasier-rust + Tailscale Funnel HTTPS`). |

---

## 2. Log Keputusan Arsitektur & Produk (Decision Log v1.2)

1. **Multi-Store Ready Tanpa Bentrok Barcode:** Fokus MVP untuk 1 toko ritel/kelontong, dengan *composite uniqueness* berbasis `store_id` pada seluruh tabel (`UNIQUE(store_id, barcode)`, `sku`, `code`, `invoice_number`, `receipt_number`).
2. **Infrastruktur Utama Kebal Internet Putus (`Rp 0/Bulan`):** Rekomendasi utama adalah **Mini-Server 6W di Router Wi-Fi Toko + Caddy v2 (Auto TLS Let's Encrypt via Cloudflare DNS-01) + AdGuard Home LAN DNS + Cloudflare Tunnel (`cloudflared`)** + Auto-Backup ke Cloudflare R2 / Google Drive. DHCP DNS diarahkan ke IP Mini-Server dengan **Private DNS Android & Secure DNS Chrome dimatikan** pada perangkat kasir agar `https://kasir.domain.my.id` tetap jalan 100% di LAN saat internet ISP mati (mengatasi router IndiHome/ZTE yang mengunci local DNS).
3. **Arsitektur Ramping Tanpa Redis:** **PostgreSQL 17** menjadi satu-satunya engine persistensi (**27 tabel domain inti** + `sessions`, `cache`, `jobs` Laravel). Redis dihapus untuk menghemat RAM & menyederhanakan operasi.
4. **Pembagian Peran Baru: Browser ESC/POS + Focused Rust Sidecar:**
   - Kompilasi byte struk thermal **`ESC/POS` dipindah ke TypeScript di browser (`escposEncoder.ts`)** agar cetak & *reprint* berjalan instan secara offline tanpa bolak-balik server.
   - **Rust Sidecar (`127.0.0.1:8081`)** tetap dipertahankan secara fokus untuk 2 beban berat: streaming Excel (`calamine` + `rust_decimal`) dan optimasi foto nota `.webp` + orkestrasi Vision AI (`gemini-3.8-flash` / `gemini-3.5-flash-lite`) + *fuzzy matching*.
5. **Presisi Akuntansi, Perlindungan Laba Palsu, & Konfirmasi Harga Jual Barang Fluktuatif:**
   - HPP per satuan memakai **`NUMERIC(15, 4)`** (dibulatkan ke 2 desimal hanya di subtotal akhir & tampilan).
   - Produk tanpa HPP (`avg_cost = 0`) memakai fallback `last_buy_cost`; jika tetap `0`, penjualan diblokir default atau ditandai `unverified_zero` terpisah dari Laba Kotor.
   - **Konfirmasi Isi Kemasan & Harga Jual Bebas Tanpa Blokir PIN:** Isi per `Dus`/`Pack` wajib dikonfirmasi saat stok masuk (`save_conversion_as_default` default `FALSE`; jika dicentang `TRUE` dan isi berubah, **wajib konfirmasi ulang harga jual satuan kemasan tersebut**!). `staff` melihat `net_base_buy_cost` nota yang sedang diinput (tanpa menerima `avg_cost`/`last_buy_cost` historis toko) berdampingan dengan `prev_base_sell_price` untuk mengonfirmasi harga jual tetap atau baru tanpa tertahan PIN—tercatat lengkap di Riwayat Manajer.
6. **Idempotensi, Cutoff Void Lintas Tengah Malam, Retur Prorata Anti Double-Count, & Rekonsiliasi QRIS:**
   - Checkout, retur, dan cicilan kasbon wajib idempoten dengan `client_uuid` (`UNIQUE(store_id, client_uuid)`).
   - *Void* diizinkan selama `cashier_shifts.status = 'open'` pada shift asal (mendukung shift lewat tengah malam; cutoff laporan memakai `stores.timezone`). Setelah shift tutup atau untuk **retur sebagian**, wajib melalui `transaction_returns` (`cashier_shift_id` nullable bila `refund_cash = 0`), menghitung refund secara **prorata atas diskon nota & pajak** (maks `grand_total`), dan membalik HPP semua baris retur (`good_restock` merekalkulasi `avg_cost` dengan `base_unit_cost_snapshot`; `damaged_writeoff` masuk 1x ke kerugian stok tanpa *double-count*).
   - Pembayaran **QRIS Statis** dilengkapi modul **Rekonsiliasi Harian QRIS vs Mutasi Rekening Merchant (`qris_reconciliations`)**.
7. **Lean MVP Settings:** *Custom Fields Builder* dan *Visual POS Layout/Receipt Builder* digeser ke **Fase 2**; MVP menggunakan Form Pengaturan Toko & Struk yang ringkas, toggle `is_pinned_pos` pada produk, serta matriks toggle RBAC.

---

## 3. Peta Jalan Implementasi Bertahap (Implementation Checklist)

### Fase 1 — Lean & Hardened Core MVP (`MUST HAVE`)

#### Milestone 1: Fondasi Monorepo, 27 Tabel PostgreSQL & Self-Hosted UI Shell
- [x] Inisialisasi `web/` (Laravel 12 tanpa Redis, memakai PostgreSQL driver untuk session/cache/queue + Inertia + React 19 TS + Tailwind v4).
- [x] Bundel lokal font `.woff2` (`Plus Jakarta Sans` & `JetBrains Mono`) tanpa satu pun dependensi CDN eksternal.
- [x] Inisialisasi `rust-engine/` (Axum + `rust_decimal` + middleware `X-Internal-Token` + `/internal/v1/health`) & `RustEngineClient.php`.
- [x] Migrasi PostgreSQL 17 lengkap (**27 tabel domain** sesuai `schema.md` + ekstensi `pg_trgm` + seluruh composite index `store_id`).
- [x] Seeder awal (Toko utama, 3 Role, Permission Matrix standar, Satuan dasar) & layout responsif (`AppShell` Soft Bento v1.5 Desktop/Tablet/Mobile + *Light/Dark Mode* + logo tema MyCasier).

#### Milestone 2: Auth, Dynamic RBAC, PIN Manajer & Katalog Multi-Satuan
- [x] Login, manajemen user, hashing 6-digit PIN Manajer, & endpoint verifikasi PIN dengan *rate-limiter* + `audit_logs`.
- [x] CRUD Kategori, Satuan (`allow_decimal`), Supplier, dan Master Produk (`avg_cost NUMERIC(15,4)`, `last_buy_cost`, `is_pinned_pos`).
- [x] Multi-Satuan (`product_units` dengan `store_id` & `UNIQUE(store_id, barcode)`) + isolasi server-side agar seluruh field HPP historis/akumulasi toko (`avg_cost`, `last_buy_cost`, `prev_avg_cost`, `new_avg_cost`, `cogs_snapshot`) tidak pernah dikirim ke `staff` (sementara `net_base_buy_cost` nota yang sedang diinput tetap tersedia saat Stok Masuk).

#### Milestone 3: Tiga Jalur Stok Masuk + Konfirmasi Isi Kemasan & Harga Jual Real-Time
- [x] Stok Masuk Manual + konfirmasi isi per kemasan (`save_conversion_as_default = FALSE`, wajib konfirmasi ulang harga jual kemasan bila dicentang `TRUE` & rasio berubah) + kalkulator `net_base_buy_cost` -> konfirmasi/ubah Harga Jual tanpa blokir PIN, tercatat di `stock_receipt_items` & `audit_logs`.
- [x] Kalkulasi HPP *Moving Average* 4 desimal atomik (`lockForUpdate`) + `stock_movements`.
- [x] Endpoint Rust `/internal/v1/excel/parse` (`calamine`) + Form Pemetaan Kolom Excel & Preview Commit.
- [x] Endpoint Rust `/internal/v1/receipt-ocr/process` (optimasi `.webp` + `gemini-3.8-flash` / `gemini-3.5-flash-lite` + pencocokan `product_aliases` & *fuzzy matching*) + Layar Review Interaktif HP/Desktop lengkap dengan konfirmasi isi kemasan & harga jual.

#### Milestone 4: POS Idempoten, Shift Laci, Kasbon, & Retur Sebagian
- [x] Modul Buka Shift, Kas Masuk/Keluar Laci, & Tutup Shift menggunakan rumus SQL eksak Seksi 5.6 `schema.md`.
- [x] Layar POS Responsif (Zustand dengan `client_uuid` idempoten, *Pinned Products*, *Unit Pill Switcher*, kalkulator `Rp -> Kg`, *Keyboard Shortcuts* Desktop, *Numpad* Tablet, *Bottom-Sheet* Mobile).
- [x] Checkout Idempoten + *Zero-Cost Guard* (`verified` / `fallback_last_buy` / blokir atau `unverified_zero`) untuk metode Cash, QRIS Statis, Split, & Kasbon.
- [x] Buku Kasbon Pelanggan, cicilan idempoten (`debt_payments`), pembatasan *Void* selama shift asal `'open'` (aman lewat tengah malam + rekalkulasi `avg_cost`), serta modul **Retur Sebagian & Penuh Prorata (`transaction_returns`)** dengan PIN Manajer (`cashier_shift_id` nullable bila `refund_cash = 0`, anti *double-count* barang rusak).

#### Milestone 5: Browser-Native ESC/POS (`escposEncoder.ts` + WebUSB / WebBluetooth)
- [x] Implementasi `escposEncoder.ts` di browser untuk kertas 58mm (32 kol) & 80mm (48 kol), auto-cutter, dan sinyal buka laci RJ11 (`ESC p`) + unit test perataan teks struk.
- [x] Driver `thermalPrinter.ts` (WebUSB & WebBluetooth 1-klik offline-capable) + fallback Print Browser & kirim struk WhatsApp.

#### Milestone 6: Keuangan Manajer, Rekonsiliasi QRIS, & Lean Settings Super Admin
- [x] Pencatatan Pengeluaran Operasional & Stok Rusak + Dashboard Laba Bersih Manajer (memisahkan periode retur `returned_at` & penanda item `unverified_zero`).
- [x] Modul **Rekonsiliasi Harian QRIS Statis vs Mutasi Rekening Merchant (`qris_reconciliations`)**.
- [x] Form Pengaturan Super Admin (Profil & warna aksen toko, form struk + preview monospace, matriks toggle RBAC, upload QRIS Statis, aturan saran pembulatan harga jual, API Key & model AI terenkripsi, backup 1-klik).

#### Milestone 7: Pengujian Akuntansi Kritis & Paket Deploy Caddy + AdGuard Home + Cloudflare Tunnel
- [x] Automated test suite (`57 passed / 617 assertions` di SQLite & PostgreSQL 17 GitHub Actions CI + TypeScript 1D decoder/encoder roundtrip tests + Rust `cargo clippy -D warnings` & `cargo test`) untuk presisi `NUMERIC(15,4)`, klik ganda `client_uuid`, prorata retur nota berdiskon & distribusi cap non-negatif lintas baris, anti *double-count* retur rusak + ledger 2 langkah seimbang (`return_damaged_in` + `damage_out`), perlindungan `avg_cost` saat void/retur item HPP `0`, konfirmasi harga kemasan saat konversi berubah, rumus laci shift + approval `cash_out`, rekonsiliasi QRIS, ekspor/template `.xlsx` multi-kolom, normalisasi & penautan barcode + reaktivasi produk nonaktif + generator barcode internal `20...` (blokir satuan curah desimal), siklus pembelian (Supplier PIC/Produk/WA/Alamat, Cash/Kredit + Jatuh Tempo, Tgl Tiba, Utang Dagang & pelunasan arus kas riil), serta uji `0` kebocoran `avg_cost` historis ke `staff`.
- [ ] Paket `deploy/` siap jalan: `setup-ubuntu-dns.sh` (nonaktifkan `DNSStubListener` port 53 Ubuntu), `Caddyfile` (TLS Let's Encrypt via Cloudflare DNS-01), container `AdGuard Home` LAN DNS (panduan SSID Kasir + Static DNS / opsi DHCP AdGuard + mematikan *Private/Secure DNS*), `cloudflared` service, dan `backup-offsite.sh` ke Cloudflare R2 / Google Drive.

---

### Fase 2 — Ekspansi Kustomisasi & Loyalitas (`SHOULD HAVE`)
- [ ] **Role/Tier Member & Harga Khusus Member / Grosir.**
- [ ] **Custom Fields Builder (`JSONB`) & Visual POS Layout / Receipt Builder.**
- [ ] **Stock Opname Terpandu via HP**, **Integrasi Barcode Timbangan Digital Cetak Stiker (`21`/`22` + Kode PLU)**, & **PWA Offline Queue** *(untuk deployment Cloud)*.

### Fase 3 — Pembayaran Otomatis & Multi-Cabang (`COULD HAVE`)
- [ ] Integrasi **QRIS Dinamis Otomatis** (Midtrans / Xendit / Duitku webhook).
- [ ] Aktivasi UI **Multi-Cabang** & transfer stok antar-toko.
- [ ] Pengingat jatuh tempo kasbon & pengiriman struk otomatis via WhatsApp API.
