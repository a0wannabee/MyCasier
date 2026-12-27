# CLAUDE.md — Konteks Cepat Proyek MyCasier

Dokumen ini adalah panduan operasional ringkas (v1.4) untuk AI Coding Assistant saat bekerja di repositori **MyCasier**. Baca file ini terlebih dahulu sebelum mengubah kode.

---

## 1. Apa Itu MyCasier?
Aplikasi web **Kasir (POS), Inventori Multi-Satuan + Vision AI Nota, Manajemen Kasbon, Retur Sebagian, & Laporan Laba Bersih** untuk toko kelontong/ritel Indonesia, dengan desain **100% responsif (Desktop, Tablet, Mobile)**.

- **Web Core & UI (`web/`):** Laravel 12 (PHP 8.4) + Inertia.js v2 + React 19 (TypeScript) + Tailwind CSS v4 + `shadcn/ui` + Zustand + **TypeScript Browser ESC/POS (`escposEncoder.ts`)**.
- **Focused Compute Sidecar (`rust-engine/`):** Rust (`Axum 0.8` + `rust_decimal`) di `127.0.0.1:8081` khusus 2 tugas berat: parsing Excel cepat (`calamine`) dan pra-pemrosesan foto nota `.webp` + Vision AI (default **`gemini-3.8-flash`** / `gemini-3.5-flash-lite`) + *fuzzy matching* produk/alias.
- **Database Tunggal (Tanpa Redis):** **PostgreSQL 17** menyimpan **27 tabel domain inti** + 3 tabel bawaan Laravel (`sessions`, `cache`, `jobs`), dengan ekstensi `pg_trgm`.
- **Deployment Utama (Rp 0/Bulan & Kebal Internet Putus):** Mini-Server 6W di Router Wi-Fi Toko + **Caddy v2 (Auto TLS Let's Encrypt via Cloudflare DNS-01)** + **AdGuard Home LAN DNS** (dengan *Private DNS* Android & *Secure DNS* Chrome dimatikan di perangkat kasir) + **Cloudflare Tunnel (`cloudflared`)** + Auto-Backup ke Cloudflare R2 / Google Drive. Seluruh perangkat selalu mengakses **`https://kasir.domain.my.id`**!

---

## 2. Peta Dokumen Referensi (Single Source of Truth)
- Kebutuhan fitur, MoSCoW Lean MVP, & rumus laci/HPP -> `prd.md`
- Arsitektur tanpa Redis, kontrak Rust `:8081`, TypeScript ESC/POS, & Split-DNS HTTPS -> `architecture.md`
- Definisi **27 tabel domain PostgreSQL**, indeks komposit `store_id`, & query SQL resmi -> `schema.md`
- Token warna, font `.woff2` *self-hosted*, & layout responsif Desktop/Tab/Mobile -> `design-system.md`
- Filter kualitas & anti-slop UI (Mode: `during`) -> `.agents/skills/antislop/SKILL.md` + `.agents/skills/antislop-ui/SKILL.md`
- Hardware printer WebUSB/WebBluetooth, laci RJ11, Mini-Server 6W, & risiko Cloud Free -> `hardware.md`
- Invarian keuangan (`NUMERIC(15,4)`), `client_uuid`, cutoff Void vs Retur, & keamanan RBAC -> `rules.md`
- Pembagian 5 peran spesialis sub-agent & kontrak sinkronisasi -> `AGENTS.md`
- Log keputusan arsitektur & checklist milestone aktif -> `status.md`

---

## 3. Perintah Pengembangan Standar

### Aplikasi Laravel + React (`web/`)
```bash
cd web
composer install && npm install
php artisan migrate --seed
npm run dev                  # Vite HMR (React + Tailwind v4)
php artisan serve            # Local web server (:8000)
php artisan queue:work       # Database queue worker (PostgreSQL)
php artisan test             # Jalankan automated tests
./vendor/bin/pint            # Format kode PHP
npm run typecheck            # tsc --noEmit (TypeScript strict check)
```

### Engine Komputasi Rust (`rust-engine/`)
```bash
cd rust-engine
cargo run                    # Menjalankan Axum di 127.0.0.1:8081
cargo test                   # Unit & integration test Rust
cargo fmt --check            # Cek format Rust
cargo clippy -- -D warnings  # Linter ketat tanpa warning
```

---

## 4. Checklist Pengaman Wajib Sebelum Menyelesaikan Task
1. **Presisi HPP 4 Desimal:** Semua kolom HPP per satuan wajib `NUMERIC(15, 4)` (bulatkan ke 2 desimal hanya di subtotal baris & UI); dilarang memakai `float` di PHP/Rust/TS!
2. **Idempotensi & Multi-Store Unique:** Checkout, retur, & cicilan kasbon wajib memakai `client_uuid` (`UNIQUE(store_id, client_uuid)`). Barcode, SKU, kode pelanggan, & nomor struk wajib `UNIQUE(store_id, ...)`.
3. **Zero-Cost Guard & Konfirmasi Isi Kemasan + Harga Jual:**
   - Produk dengan HPP `0` wajib fallback ke `last_buy_cost` atau diblokir/ditandai `unverified_zero`.
   - Setiap baris Stok Masuk wajib meminta konfirmasi **Isi per Kemasan** (`save_conversion_as_default` default `FALSE`; jika dicentang `TRUE` dan isi berubah, **wajib konfirmasi ulang harga jual kemasan tersebut**!). Tampilkan `net_base_buy_cost` nota ini & tarik **Harga Jual Sebelumnya** agar `staff`/`manager`/`super_admin` dapat langsung mengonfirmasi harga jual tanpa blokir PIN (tercatat di `audit_logs`).
4. **Cutoff Void vs Retur Prorata (Anti Double-Count):**
   - *Void* hanya diizinkan selama `cashier_shifts.status = 'open'` tempat transaksi dibuat (mendukung shift lewat tengah malam; evaluasi periode memakai `stores.timezone`).
   - Setelah shift tutup atau untuk retur sebagian, gunakan `transaction_returns` (`cashier_shift_id` nullable bila `refund_cash = 0`), hitung refund **prorata terhadap diskon nota & pajak** (maks `grand_total`, simpan porsi pajak di `tax_refunded` sehingga pengurang Omzet Bersih = `total_refund_amount - tax_refunded`), dan balik HPP penjualan untuk **semua** item retur (`good_restock` merekalkulasi `avg_cost`; `damaged_writeoff` masuk 1x ke kerugian stok).
5. **Batas Data Modal `staff` & Offline-Safe Assets:** `staff` hanya boleh melihat `net_base_buy_cost` pada nota yang sedang ia input—backend **wajib memfilter keluar** `avg_cost`, `last_buy_cost`, `prev_avg_cost`, `new_avg_cost`, `cogs_snapshot` dari seluruh payload `staff` dan memblokir `403` untuk `/finance/*`; gunakan font `.woff2` *self-hosted* & TypeScript ESC/POS browser.
6. **Filter UI Anti-Slop (Mode `during`):** Untuk seluruh pekerjaan UI (`web/resources/js/`, `web/resources/css/`), wajib memuat skill `.agents/skills/antislop/SKILL.md` + `.agents/skills/antislop-ui/SKILL.md` dalam **Mode: `during`** dengan `design-system.md` sebagai arah desain (*design direction*), lalu tutup pengiriman UI dengan laporan *Delivery Gate*.
7. **Update Status:** Perbarui progres di `status.md` setiap menyelesaikan fitur/milestone.
