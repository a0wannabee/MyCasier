# AGENTS.md — Panduan Orkestrasi & Kolaborasi AI Agents MyCasier

> **Versi Dokumen:** 1.4.0  
> **Kompatibilitas:** Antigravity (Subagents / Workflows), Claude Code, OpenAI Codex, Cursor Agents.

---

## 1. Tujuan Dokumen

Proyek **MyCasier** menggabungkan backend utama **PHP/Laravel 12** di atas **PostgreSQL 17** (tanpa Redis), sidecar komputasi fokus **Rust/Axum**, frontend responsif **React 19 TypeScript + Inertia + Tailwind v4**, kompilator struk browser **TypeScript ESC/POS (WebUSB / WebBluetooth)**, serta integrasi **Vision AI**.

Dokumen ini mengatur batas tanggung jawab (*ownership boundaries*), kontrak sinkronisasi lintas bahasa, dan alur verifikasi agar satu maupun beberapa AI Agent yang bekerja paralel tidak merusak aturan akuntansi maupun keamanan.

---

## 2. Profil Spesialis Agent (Role Definitions)

Saat mendelegasikan tugas ke *subagent* atau membagi fase pengembangan, gunakan 5 peran spesialis berikut:

### Agent 1 — `database-architect`
- **Area Kepemilikan:** `web/database/migrations/`, `web/database/seeders/`, `schema.md`.
- **Tanggung Jawab:**
  - Memelihara migrasi **27 tabel domain PostgreSQL 17** (+ tabel `sessions`, `cache`, `jobs` Laravel), ekstensi `pg_trgm`, presisi **`NUMERIC(15,4)` untuk HPP per satuan**, `NUMERIC(15,2)` untuk uang, dan `NUMERIC(14,4)` untuk kuantitas stok.
  - Menegakkan *composite uniqueness* berbasis `store_id` (`UNIQUE(store_id, barcode)`, `sku`, `code`, `invoice_number`, `receipt_number`, `client_uuid`).
- **Aturan Ketat:** Dilarang membuat `UNIQUE` global pada entitas toko atau mengubah struktur tabel tanpa memperbarui `schema.md`.

### Agent 2 — `laravel-core-finance`
- **Area Kepemilikan:** `web/app/`, `web/routes/`, `web/config/`, `web/tests/Feature/`.
- **Tanggung Jawab:**
  - Autentikasi, Dynamic RBAC (`pos.void_approve`, `pos.return_approve`, `finance.reconcile_qris`), validasi PIN Manajer, & *Global Store Scope* (mengacu `stores.timezone`).
  - `Actions/Inventory/`: Stok masuk dengan konfirmasi isi kemasan (`save_conversion_as_default = FALSE`; jika dicentang `TRUE` & nilai berubah, wajib konfirmasi ulang harga jual kemasan itu!) serta konfirmasi/pembaruan Harga Jual langsung tanpa blokir PIN, kalkulasi HPP *Moving Average* 4 desimal (`lockForUpdate`), dan penulisan `stock_movements`, `product_aliases`, & `audit_logs`.
  - `Actions/Pos/`: Buka/tutup shift sesuai rumus SQL resmi, checkout idempoten (`client_uuid`), *Zero-Cost Guard*, pembatasan *Void* selama shift asal masih `'open'` (aman untuk shift lewat tengah malam + rekalkulasi `avg_cost`), serta **Retur Sebagian/Penuh Prorata** (`transaction_returns`: `cashier_shift_id` nullable bila `refund_cash = 0`, prorata diskon header/pajak maks `grand_total` dengan `tax_refunded` dipisah dari pengurang omzet, balik HPP semua baris retur di mana `good_restock` merekalkulasi `avg_cost` dan `damaged_writeoff` masuk 1x ke kerugian stok).
  - `Actions/Finance/`: Laba Kotor, Pengeluaran, Kerugian Stok (tanpa double-count retur rusak), Laba Bersih, Arus Kas Riil, dan **Rekonsiliasi Harian QRIS Statis** (`qris_reconciliations`).
  - `Settings/`: Form pengaturan toko & struk (Laravel Database Cache, tanpa Redis) + backup 1-klik.
- **Aturan Ketat:** Role `staff` hanya boleh menerima `net_base_buy_cost` dari nota yang sedang ia input; wajib memfilter keluar seluruh field HPP historis/akumulasi toko (`avg_cost`, `last_buy_cost`, `prev_avg_cost`, `new_avg_cost`, `cogs_snapshot`) dari setiap response `staff` dan memblokir `403` akses `/finance/*`.

### Agent 3 — `rust-compute-engine`
- **Area Kepemilikan:** `rust-engine/`, `deploy/`.
- **Tanggung Jawab:**
  - Server internal Axum (`127.0.0.1:8081`) dengan middleware *constant-time* `X-Internal-Token`.
  - Modul `excel/`: Streaming parser `.xlsx`/`.csv` via `calamine` + `rust_decimal`.
  - Modul `vision/` & `matcher/`: Auto-orientasi EXIF, peningkatan kontras nota tulis tangan, kompresi arsip `.webp`, pemanggilan API Vision LLM (default `gemini-3.8-flash` / `gemini-3.5-flash-lite`), serta *exact alias + fuzzy product matching*.
  - Konfigurasi `deploy/` menggunakan **Caddy v2 (Cloudflare DNS-01 TLS) + AdGuard Home LAN DNS + `cloudflared` Tunnel** (termasuk nonaktifkan `DNSStubListener` port 53 Ubuntu, opsi SSID Kasir + Static DNS / DHCP AdGuard, serta panduan mematikan *Private/Secure DNS* di perangkat kasir) agar `https://kasir.domain.my.id` tetap jalan 100% saat ISP mati tanpa mengganggu Wi-Fi tamu.
- **Aturan Ketat:** Bebas `.unwrap()` pada jalur request; gunakan `rust_decimal`; jangan merender ESC/POS di Rust dan jangan menulis langsung ke tabel transaksi PostgreSQL.

### Agent 4 — `responsive-ui-pos`
- **Area Kepemilikan:** `web/resources/js/`, `web/resources/css/`, `web/public/fonts/`.
- **Tanggung Jawab:**
  - Implementasi `design-system.md` dengan font `.woff2` **100% self-hosted** (tanpa CDN eksternal), *Light/Dark Mode*, `tabular-nums`, dan adaptasi penuh **Mobile (`< 768px`)**, **Tablet (`768px – 1023px`)**, & **Desktop (`>= 1024px`)**.
  - Layar POS Zustand (siklus hidup `client_uuid` idempoten, *Unit Pill Switcher*, kalkulator `Rp -> Kg`, produk *Pinned*, modal Retur Sebagian).
  - Kompilator struk browser `escposEncoder.ts` (58mm/80mm, QR, auto-cutter, sinyal laci `ESC p`) & driver `thermalPrinter.ts` (WebUSB, WebBluetooth, fallback print/WA) yang bekerja penuh secara offline.
  - Layar Review Foto Nota AI, UI Rekonsiliasi QRIS Manajer, dan Form Pengaturan Super Admin.
- **Aturan Ketat:** Untuk setiap pekerjaan UI (`web/resources/js/`, `web/resources/css/`), wajib menggunakan `design-system.md` sebagai arah desain (*design direction* setara `DESIGN.md`) serta memuat skill `antislop` (`.agents/skills/antislop/SKILL.md`) + `antislop-ui` (`.agents/skills/antislop-ui/SKILL.md`) dengan **Mode: `during`** (diterapkan selama perencanaan & penulisan kode, ditutup dengan *Delivery Gate*).

### Agent 5 — `qa-security-verifier`
- **Area Kepemilikan:** `web/tests/`, `rust-engine/tests/`, audit kepatuhan `rules.md`.
- **Tanggung Jawab:**
  - Menguji skenario akuntansi kritis: presisi `3 pcs = Rp 10.000` (`NUMERIC(15,4)`), konfirmasi ulang harga jual dus saat `conversion_factor` berubah, klik ganda checkout (`client_uuid`), *Zero-Cost Guard*, Void pada shift lewat tengah malam, retur prorata pada nota berdiskon, anti *double-count* retur barang rusak + rekalkulasi `avg_cost` pada retur bagus, rumus kas laci shift, serta rekonsiliasi QRIS.
  - Memastikan `0` kebocoran `avg_cost`/`last_buy_cost` historis ke `staff` & blokir `403` di `/finance/*`, `0` request ke CDN eksternal saat LAN offline, dan responsivitas pada `375px`, `820px`, & `1440px`.

---

## 3. Kontrak Sinkronisasi & Protokol Eksekusi

1. **Urutan Perubahan Lintas Lapisan:** Kunci `schema.md` -> Kunci kontrak JSON `RustEngineClient.php` <-> struct `serde` Rust -> Kunci tipe TypeScript `web/resources/js/types/`.
2. **Siklus Wajib Tiap Sesi:** Baca `CLAUDE.md` & `status.md` -> Implementasi bersih sesuai `rules.md` -> Jalankan verifikasi (`php artisan test`, `npm run typecheck`, `cargo test && cargo clippy`) -> Perbarui checklist di `status.md`.
3. **Standar Pekerjaan UI (`antislop` Mode `during`):** Setiap tugas pembuatan, perubahan, atau review UI wajib mengaktifkan skill `antislop` + `antislop-ui` pada **Mode: `during`** dengan berpedoman pada `design-system.md` sebagai dokumen arah desain proyek.

<!-- antislop:start -->
## antislop
For UI, copy, people, mobile layout, code comments, or a pixel clone from a reference, read these installed skill files directly (use these paths even if a same-named global skill exists):
- Core filter, UI, copy, or code comments: `antislop`: `.agents/skills/antislop/SKILL.md`
- UI / visual: `antislop-ui`: `.agents/skills/antislop-ui/SKILL.md`
Before starting UI, web, copy, or code comment work, follow the core's "Two Usage Modes" section in strict order: explicit session instruction first, then global preference, then ask. A session instruction always wins. For a resolved mode, say `antislop active: <mode> (session override).` or `antislop active: <mode> (global preference).` once before presenting findings or making edits, using the actual mode and source. Acknowledging the user's request without naming the source does not replace this notice. For a task with no UI, copy, interface, or comment surface, do not load or apply antislop and do not ask the mode question.
Only an explicit choice of antislop during or after selects a session mode. A request to review, audit, or avoid file edits does not select a mode; read the global preference in that case. Another skill's mode does not select antislop's mode.
If the mode is unresolved, ask during/after and end the response; wait for the answer before any UI review, planning, or concept. For read-only tasks, put the active-mode notice only at the start of the final answer, never in progress messages. For editing tasks, announce before the first edit and omit it from the final answer.
To update antislop later: `npx antislop-ai --update`, or run `npx antislop-ai` and pick Overwrite them.
<!-- antislop:end -->
