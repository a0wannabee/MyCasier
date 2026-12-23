# MyCasier

**MyCasier** adalah aplikasi web kasir (*Point of Sale*), manajemen inventori multi-satuan berbantuan **Vision AI**, pencatatan **Kasbon**, serta pemantauan **Laba Bersih** yang dirancang khusus untuk operasional nyata toko kelontong, sembako, dan ritel campuran di Indonesia.

Dibangun dengan pendekatan **Responsive First** (Desktop, Tablet, & Mobile) dan arsitektur **HTTPS LAN Offline-Ready** sehingga kasir tetap bisa bertransaksi dan mencetak nota fisik 1-klik meskipun koneksi internet ISP toko sedang gangguan—sementara Manajer & Super Admin tetap dapat memantau toko dari mana saja.

> **Status Proyek:** Fase 0 (Blueprint & Audit Arsitektur **v1.4.1**) — **Selesai 100%** · Siap masuk **Milestone 1** (lihat [`status.md`](./status.md)).

---

## Fitur Utama

- **Input Stok 3 Jalur + Konfirmasi Harga Jual Real-Time**
  - Input **Manual**, **Import Excel** cepat (streaming via Rust `calamine`), dan **Foto Nota Supplier dengan Vision AI** (nota cetak maupun tulis tangan) lengkap dengan pembelajaran singkatan barang otomatis (`product_aliases`).
  - Konfirmasi **isi per kemasan** yang fleksibel per produk (`1 Dus` tidak dipatok global) serta kalkulator modal satuan otomatis dan konfirmasi **Harga Jual** langsung (ideal untuk barang fluktuatif seperti telur, gula, dan minyak).
- **Multi-Satuan & Presisi Akuntansi Ketat**
  - Mendukung satuan kemasan (`pcs`, `pack`, `renteng`, `dus`) maupun barang timbangan/curah (`kg`, `ons`, `gram` dengan kuantitas desimal `NUMERIC(14,4)` serta kalkulator terbalik `Rp -> Kg`).
  - Perhitungan HPP **Moving Average** dengan presisi 4 desimal (`NUMERIC(15,4)`), *Zero-Cost Sale Guard*, serta pemisahan tegas antara **Omzet Akrual** dan **Arus Kas Riil**.
- **Terminal Kasir (POS) Responsif & Cetak Nota Fisik Offline**
  - Adaptif untuk **Desktop** (*keyboard shortcuts* & *barcode scanner*), **Tablet** (*split-pane* + *on-screen numpad*), dan **Mobile** (*bottom-sheet cart* & kamera nota).
  - Checkout idempoten (`client_uuid`), metode pembayaran **Cash**, **QRIS Statis**, **Split Payment**, dan **Kasbon / Piutang Pelanggan**.
  - Kompilasi struk **ESC/POS (58mm & 80mm)** langsung di TypeScript browser via **WebUSB** & **WebBluetooth** lengkap dengan sinyal buka laci uang otomatis (**RJ11**) dan fallback cetak browser / WhatsApp.
- **Kontrol Shift, Retur Sebagian, & Keuangan Manajer**
  - Buka/Tutup Shift Laci Kas (*blind count*), **Void** pada shift terbuka (aman lewat tengah malam), serta **Retur Sebagian/Penuh Prorata** (memisahkan porsi pajak `tax_refunded` dan mencegah *double-count* barang retur rusak).
  - Dashboard **Laba Kotor & Laba Bersih**, pencatatan pengeluaran operasional/stok rusak, serta **Rekonsiliasi Harian QRIS Statis vs Mutasi Bank**.
- **RBAC 3 Role & Pengaturan Super Admin Tanpa Coding**
  - `Super Admin`: Akses penuh + form pengaturan toko, teks struk, matriks toggle RBAC, konfigurasi QRIS/AI, dan backup 1-klik.
  - `Manajer`: Operasional penuh dari stok masuk hingga laporan laba/rugi, kasbon, pengeluaran, dan PIN otorisasi.
  - `Pegawai`: Stok masuk & operasional kasir tanpa akses ke dashboard keuangan makro toko maupun HPP akumulasi historis.

---

## Arsitektur & Tech Stack

| Lapisan | Teknologi | Peran |
| :--- | :--- | :--- |
| **Web Core & Backend** | Laravel 12 (PHP 8.4) | Auth, Dynamic RBAC, mutasi DB atomik, POS, Kasbon, Retur, Keuangan, & Pengaturan. |
| **Frontend UI** | Inertia.js v2 + React 19 (TypeScript) + Tailwind CSS v4 + `shadcn/ui` + Zustand | SPA responsif 3 layar, font `.woff2` *self-hosted*, & **TypeScript ESC/POS** (`WebUSB` / `WebBluetooth`). |
| **Compute Sidecar** | Rust (`Axum 0.8`, `calamine`, `image`, `rust_decimal`, `strsim`) | Microservice internal (`127.0.0.1:8081`) khusus parsing Excel berat, optimasi foto nota `.webp`, Vision AI (`gemini-3.8-flash` / `gemini-3.5-flash-lite`), & *fuzzy matching*. |
| **Database Tunggal** | PostgreSQL 17 (`pg_trgm`) | 27 tabel domain + `sessions`, `cache`, dan `jobs` Laravel (tanpa Redis). |
| **Deployment & Jaringan** | Caddy v2 (DNS-01 TLS) + AdGuard Home + `cloudflared` Tunnel | Rekomendasi utama **Rp 0/bulan** di Mini-Server 6W toko: tetap HTTPS valid di LAN saat ISP mati + akses publik 24 jam + auto-backup ke Cloudflare R2 / Google Drive. |

---

## Peta Dokumentasi

Seluruh cetak biru spesifikasi proyek tersimpan di direktori utama repositori ini:

| Dokumen | Deskripsi |
| :--- | :--- |
| [`prd.md`](./prd.md) | *Product Requirements Document*: visi, matriks RBAC, prioritas MoSCoW (*Must / Should / Could*), dan alur kerja bisnis. |
| [`architecture.md`](./architecture.md) | Arsitektur hybrid Laravel + Rust Sidecar, kontrak API internal `:8081`, diagram sekuens, & topologi HTTPS LAN (Caddy + AdGuard Home + Cloudflare Tunnel). |
| [`schema.md`](./schema.md) | Spesifikasi **27 tabel domain PostgreSQL 17**, ERD, indeks komposit multi-toko (`store_id`), dan rumus SQL resmi laporan keuangan & laci shift. |
| [`Logika-Ekonomi-Kasir-MyCasier.md`](./Logika-Ekonomi-Kasir-MyCasier.md) | Ringkasan rumus ekonomi, akuntansi HPP *Moving Average*, margin vs markup, kasbon, dan retur beserta contoh angka Rupiah. |
| [`design-system.md`](./design-system.md) | Panduan UI/UX responsif Desktop/Tablet/Mobile, token warna *Light/Dark Mode*, font *self-hosted*, dan spesifikasi komponen POS. |
| [`hardware.md`](./hardware.md) | Rekomendasi paket hardware kasir (Minimal vs Alternatif), printer thermal 58/80mm, laci RJ11, Mini-Server 6W, serta panduan setup Wi-Fi/SSID kasir. |
| [`rules.md`](./rules.md) | Invarian engineering, aturan presisi desimal, idempotensi `client_uuid`, prorata retur, keamanan RBAC, dan standar kode. |
| [`CLAUDE.md`](./CLAUDE.md) | Konteks cepat, perintah harian (`web/` & `rust-engine/`), dan checklist pengaman untuk AI Coding Assistant. |
| [`AGENTS.md`](./AGENTS.md) | Panduan orkestrasi 5 peran spesialis sub-agent & protokol sinkronisasi kontrak lintas bahasa. |
| [`status.md`](./status.md) | Log keputusan arsitektur dan checklist peta jalan implementasi (*Milestone 1 – 7*, Fase 2, & Fase 3). |

---

## Rencana Struktur Monorepo

```text
MyCasier/
├── web/                # Aplikasi utama Laravel 12 + Inertia React 19 (TS) + Browser ESC/POS
├── rust-engine/        # Internal Compute Sidecar Rust (Axum): Excel & Vision AI Nota
├── deploy/             # Docker Compose, Caddy DNS-01, AdGuard Home, cloudflared, & Offsite Backup
└── *.md                # Dokumentasi fondasi (PRD, Arsitektur, Skema DB, Design System, Hardware, Rules)
```

---

## Peta Jalan Singkat

- **Fase 0 (Selesai):** Brainstorming, audit akuntansi & jaringan LAN HTTPS, serta penyusunan seluruh dokumen fondasi (`v1.4.1`).
- **Fase 1 — Core MVP (`Milestone 1–7`):** Scaffolding monorepo & 27 tabel PostgreSQL, Auth/RBAC, 3 jalur stok masuk (Manual/Excel/AI Nota), POS idempoten + Kasbon + Retur Prorata, Browser ESC/POS, Dashboard Laba & Rekonsiliasi QRIS, dan paket deploy.
- **Fase 2 (`Should`):** Harga Khusus Member/Grosir, Custom Fields & Visual Layout Builder, Stock Opname via HP, & PWA Offline Queue.
- **Fase 3 (`Could`):** QRIS Dinamis Otomatis (webhook payment gateway), UI Multi-Cabang, & integrasi WhatsApp API.
