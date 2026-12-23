# Dokumentasi Arsitektur Sistem — MyCasier

> **Versi Dokumen:** 1.4.0 (Accounting & LAN DNS Hardening Release)  
> **Pola Arsitektur:** Lean Hybrid Monolith (`Laravel 12 + Inertia React + PostgreSQL 17`) + Focused Compute Sidecar (`Rust Axum`) + Browser-Native `ESC/POS`  
> **Rekomendasi Deployment Utama (Rp 0/Bulan):**  
> - **Utama (Opsi 2 — Paling Aman & Tahan Internet Mati):** Mini-Server 6–12W di Router Wi-Fi Toko + **Caddy (Auto TLS via Cloudflare DNS-01)** + **Split-Horizon DNS LAN** + **Cloudflare Tunnel (`cloudflared`)**  
> - **Alternatif Cloud (Opsi 1 / VPS Murah):** Cloud VM + Cloudflare Tunnel *(dengan catatan risiko idle reclaim pada Always-Free tier)*  

---

## 1. Gambaran Umum Arsitektur (Lean & Offline-Capable LAN)

Berdasarkan audit arsitektur untuk menjaga MVP tetap ramping namun sangat tangguh untuk operasional nyata:
1. **Tanpa Redis:** Seluruh *Session*, *Cache* pengaturan toko, dan *Job Queue* menggunakan driver `database` bawaan **Laravel 12 di atas PostgreSQL 17**—menghemat RAM dan memangkas 1 service infrastruktur.
2. **ESC/POS Pindah ke TypeScript di Browser (`escposEncoder.ts`):** Perenderan byte struk thermal 58mm/80mm, kode QR, *auto-cutter*, dan sinyal pembuka laci `ESC p` dijalankan langsung di browser kasir. Mencetak nota & *reprint* tidak membutuhkan *round-trip* ke server dan tetap instan walau koneksi terputus.
3. **Rust Sidecar (`127.0.0.1:8081`) Fokus pada 2 Beban Berat:**
   - **Streaming Excel Parser (`calamine` + `rust_decimal`):** Memvalidasi ribuan baris Excel stok masuk dalam milidetik.
   - **Image Pre-processing + Vision AI (`gemini-3.8-flash` / `gemini-3.5-flash-lite`) + Fuzzy Product Matcher:** Menajamkan foto nota tulis tangan, kompresi arsip `.webp`, mengekstrak JSON nota, dan mencocokkan nama singkatan ke katalog/alias.
4. **HTTPS Valid Penuh di LAN Lokal Saat Internet ISP Mati:**
   Menggunakan **hostname tunggal `https://kasir.domain.my.id`** dengan **Caddy DNS-01 (Cloudflare API)** + **Split-Horizon DNS di Router Wi-Fi Toko**. Saat internet ISP toko putus (*LOS merah*), perangkat di Wi-Fi toko tetap terhubung lewat **HTTPS resmi** ke IP LAN Mini-Server—sehingga *Secure Cookie* login, **WebUSB**, **WebBluetooth**, dan **Kamera HP** tidak pernah gagal!

```mermaid
flowchart TB
    subgraph Clients["Perangkat Pengguna (Selalu Akses https://kasir.domain.my.id)"]
        Desktop["Desktop / Mini-PC Kasir\nChrome + TS ESC/POS -> WebUSB + Scanner + RJ11 Drawer"]
        Tablet["Tablet Android Kasir\nChrome + TS ESC/POS -> WebBluetooth Printer"]
        Mobile["Smartphone Pegawai & Manajer\nKamera Foto Nota AI & Executive Dashboard"]
    end

    subgraph Network["Routing Jaringan Pintar"]
        CF["Jaringan Publik Cloudflare\n(Akses Luar Toko / 4G -> Cloudflare Tunnel)"]
        SplitDNS["Split-Horizon DNS Router Wi-Fi Toko\n(Akses Dalam Toko -> Langsung IP LAN Mini-Server\nTetap HTTPS Hijau Walau Internet ISP Putus!)"]
    end

    subgraph Host["Server MyCasier (Ubuntu 24.04 LTS — Mini-Server Toko / Cloud)"]
        Caddy["Caddy v2 Reverse Proxy\n(Sertifikat TLS Resmi Let's Encrypt via Cloudflare DNS-01)"]
        
        subgraph AppLayer["Application Layer (Hanya 2 Runtime, Tanpa Redis)"]
            Laravel["Laravel 12 + Inertia.js v2 + React 19 TS\n(Auth, RBAC, Idempotent POS, Retur, Kasbon, QRIS Recon, Keuangan)"]
            Rust["Rust Axum Sidecar (127.0.0.1:8081)\n1. Excel Streaming Parser (calamine + rust_decimal)\n2. Image Enhancer + Vision AI + Fuzzy Matcher"]
        end

        subgraph DataLayer["Single Persistence Engine"]
            PG[("PostgreSQL 17\n27 Tabel Domain + Cache/Session/Queue\nNUMERIC(15,4), pg_trgm")]
            Storage["Local Private Disk\n(Arsip Foto Nota WebP, Bukti Mutasi QRIS, Local Backup)"]
        end
    end

    subgraph External["Layanan Eksternal (Saat Internet Aktif)"]
        VisionAI["Vision LLM Provider\n(Default: gemini-3.8-flash / gemini-3.5-flash-lite)"]
        BackupCloud[("Offsite Encrypted Backup\nCloudflare R2 Free 10GB / Google Drive")]
    end

    Mobile & Desktop & Tablet -->|Dari Luar Toko (4G)| CF
    CF <-->|cloudflared Tunnel| Caddy
    Desktop & Tablet & Mobile -->|Di Dalam Wi-Fi Toko| SplitDNS
    SplitDNS -->|HTTPS Valid di LAN| Caddy
    Caddy --> Laravel
    Laravel <--> PG
    Laravel <-->|Loopback HTTP JSON\nX-Internal-Token| Rust
    Rust <--> Storage
    Laravel <--> Storage
    Laravel -->|Daily Cron Backup| BackupCloud
    Rust -->|HTTPS Structured JSON| VisionAI
```

---

## 2. Stack Teknologi Lengkap

| Lapisan | Teknologi | Versi Target | Peran Spesifik |
| :--- | :--- | :--- | :--- |
| **Frontend UI** | React + TypeScript + Inertia.js | React 19, TS 5.x, Inertia v2 | Antarmuka SPA responsif Desktop, Tablet, & Mobile dengan font `.woff2` *self-hosted*. |
| **Styling & UI Kit** | Tailwind CSS + shadcn/ui + Lucide | Tailwind v4 | Mendukung *Light/Dark Mode* & warna aksen dinamis toko. |
| **Client POS & Print** | Zustand + TypeScript ESC/POS Encoder | Zustand 5.x | State keranjang `< 16ms`, `client_uuid` idempotency, kompilasi byte `ESC/POS` langsung di browser ke WebUSB/WebBluetooth. |
| **Core Backend** | Laravel (PHP-FPM / FrankenPHP) | Laravel 12, PHP 8.4 | Routing, RBAC, mutasi DB atomik (`lockForUpdate`), HPP 4 desimal, Kasbon, Retur, Rekonsiliasi QRIS. |
| **Compute Sidecar** | Rust (`axum`, `tokio`, `rust_decimal`) | Rust 1.85+ | Microservice internal ringan (`~20 MB RAM`) khusus Excel & Vision AI Nota. |
| **Crates Rust Utama** | `calamine`, `image`, `reqwest`, `strsim`, `rust_decimal` | Latest Stable | Streaming `.xlsx`/`.csv`, pra-pemrosesan foto nota `.webp`, klien Vision AI, *fuzzy string matching*. |
| **Database Tunggal** | PostgreSQL | PostgreSQL 17 | Menyimpan 27 tabel bisnis + `sessions`, `cache`, dan `jobs` Laravel (menggantikan Redis). |
| **Reverse Proxy & TLS** | Caddy v2 (`caddy-dns/cloudflare`) + `cloudflared` | Caddy 2.9+ | Auto-renewal sertifikat TLS via DNS-01 Challenge (tanpa buka port router) + Cloudflare Tunnel. |

---

## 3. Struktur Direktori Monorepo

```text
MyCasier/
├── web/                              # Aplikasi Utama Laravel 12 + Inertia React
│   ├── app/
│   │   ├── Actions/                  # Use-case atomik (IdempotentCheckout, ProcessReturn, CommitStockReceipt, ReconcileQris)
│   │   ├── Http/
│   │   │   ├── Controllers/          # PosController, ReturnController, StockInController, FinanceController, SettingsController
│   │   │   ├── Middleware/           # CheckDynamicPermission, VerifyManagerPin, BelongsToStoreScope
│   │   │   └── Resources/            # Filter server-side: sembunyikan avg_cost/last_buy_cost historis & /finance/* dari staff!
│   │   ├── Models/                   # 27 Eloquent Models sesuai schema.md
│   │   └── Services/
│   │       └── RustEngineClient.php  # HTTP Client ke 127.0.0.1:8081 (Excel & Vision OCR)
│   ├── public/
│   │   └── fonts/                    # Self-hosted Plus Jakarta Sans & JetBrains Mono (.woff2) agar LAN offline sempurna
│   └── resources/
│       └── js/
│           ├── Pages/
│           │   ├── Pos/              # Kasir (Desktop Keyboard, Tablet Split+Numpad, Mobile Bottom-Sheet) & Modal Retur
│           │   ├── Inventory/        # Produk, Multi-Satuan, Stok Masuk + Konfirmasi Isi Kemasan & Harga Jual Real-Time
│           │   ├── Customers/        # Buku Kasbon, Cicilan Idempoten, & Member (Fase 2)
│           │   ├── Finance/          # Dashboard Laba Bersih, Rekonsiliasi QRIS Statis vs Mutasi, Pengeluaran
│           │   └── Settings/         # Form Pengaturan Toko & Struk, Matriks Toggle RBAC, AI Key/Model, Backup 1-Klik
│           ├── stores/               # Zustand: useCartStore.ts (mengelola client_uuid), usePrinterStore.ts
│           └── lib/
│               ├── escposEncoder.ts  # Compiler TypeScript: JSON Transaksi + Setting Struk -> Raw ESC/POS Bytes (58/80mm)
│               └── thermalPrinter.ts # Driver WebUSB, WebBluetooth (chunked BLE write), & Fallback Print/WA
│
├── rust-engine/                      # Focused Compute Sidecar (Rust + Axum)
│   ├── Cargo.toml
│   └── src/
│       ├── main.rs                   # Axum bind 127.0.0.1:8081 + constant-time X-Internal-Token middleware
│       ├── excel/                    # Streaming Excel reader (calamine + rust_decimal) & row validator
│       ├── vision/                   # EXIF orient, contrast boost nota tulis tangan, kompresi WebP, adapter Gemini/OpenAI
│       └── matcher/                  # Exact alias lookup + fuzzy product/unit matching
│
└── deploy/                           # Paket Deployment (Opsi 2 Mini-Server Toko & Opsi 1 Cloud)
    ├── docker-compose.prod.yml       # Caddy (DNS-01) + AdGuard Home (LAN DNS) + Laravel + Rust + PG17 + cloudflared
    ├── caddy/Caddyfile               # TLS resmi Let's Encrypt via Cloudflare DNS-01 untuk LAN & Tunnel
    ├── adguard/AdGuardHome.yaml      # DNS Rewrite lokal kasir.domain.my.id -> IP LAN Mini-Server
    ├── scripts/setup-ubuntu-dns.sh   # Menonaktifkan DNSStubListener systemd-resolved Ubuntu agar port 53 bebas bentrok
    └── scripts/backup-offsite.sh     # pg_dump terenkripsi + rclone ke Cloudflare R2 / Google Drive gratis
```

---

## 4. Kontrak API Internal: Laravel <-> Rust Sidecar (`127.0.0.1:8081`)

Rust Sidecar tidak terekspos keluar dan diverifikasi dengan header `X-Internal-Token` secara *constant-time*.

### 4.1 `GET /internal/v1/health`
Mengembalikan status kesehatan proses Rust, versi binary, dan penggunaan memori.

### 4.2 `POST /internal/v1/excel/parse`
- **Input:** Path file `.xlsx` / `.csv` + JSON `column_mapping` + daftar kode satuan toko.
- **Proses:** Membaca baris secara *streaming* dengan `calamine`, memvalidasi desimal menggunakan `rust_decimal`, mendeteksi format angka lokal Indonesia, dan menandai baris error/duplikat.
- **Output:** JSON `valid_rows`, `warning_rows`, dan `error_rows` untuk layar *Preview* sebelum dikomit Laravel.

### 4.3 `POST /internal/v1/receipt-ocr/process`
- **Input:** Path foto nota mentah, konfigurasi Vision AI (`provider`, `model` default `gemini-3.8-flash` atau `gemini-3.5-flash-lite`, `decrypted_api_key`), serta ringkasan katalog produk & `product_aliases` toko (`store_id`).
- **Proses:**
  1. Memperbaiki rotasi EXIF, meningkatkan kontras lokal tulisan tangan/karbon, mengecilkan sisi panjang maks `1600px`, dan menyimpan arsip `.webp` (`~100 KB`).
  2. Memanggil Vision LLM dengan skema JSON terstruktur.
  3. Mencocokkan tiap item ke `product_aliases` terlebih dahulu, lalu menjalankan *fuzzy similarity* terhadap nama produk & satuan toko.
- **Output:** Path `.webp`, metadata nota, dan daftar item beserta `confidence_score`, `match_status`, serta `top_candidates`.

*(Catatan: Pencetakan nota thermal **tidak lagi** memanggil Rust, melainkan dirender secara instan di sisi klien oleh `escposEncoder.ts` sehingga tetap bekerja 100% tanpa jaringan server).*

---

## 5. Diagram Alur Sekuens Kritis

### 5.1 Alur Foto Nota AI + Konfirmasi Isi Kemasan & Harga Jual (Tanpa Blokir PIN)

```mermaid
sequenceDiagram
    actor User as Penginput (Pegawai / Manajer / Super Admin)
    participant Web as Laravel + React
    participant Rust as Rust Sidecar (:8081)
    participant AI as Vision LLM (gemini-3.8-flash)
    participant DB as PostgreSQL 17

    User->>Web: Foto & Upload Nota Supplier
    Web->>Rust: POST /internal/v1/receipt-ocr/process
    Rust->>AI: Gambar .webp teroptimasi + JSON Schema
    AI-->>Rust: Baris item nota
    Rust-->>Web: Hasil ekstraksi + pencocokan Alias/Fuzzy
    Web->>DB: Tarik konversi terakhir & harga jual sebelumnya untuk produk yang cocok
    Web-->>User: Tampilkan Tabel Review + Kalkulator Modal Satuan & Harga Jual
    Note over User,Web: 1. Konfirmasi isi per Dus/Pack (misal 1 Dus = 12 pcs)<br/>2. Lihat modal satuan baru (misal Rp 4.833,33) vs Harga Jual Lama<br/>3. Konfirmasi Harga Jual tetap atau ganti (misal ke Rp 5.000)
    User->>Web: Klik "Konfirmasi & Simpan Stok Masuk" (Bebas tanpa blokir PIN)
    Web->>DB: BEGIN TRANSACTION (lockForUpdate produk)
    Web->>DB: Hitung avg_cost baru NUMERIC(15,4), tambah stock_qty, & update sell_price
    Web->>DB: Simpan snapshot prev/new harga jual di stock_receipt_items & stock_movements
    Web->>DB: Upsert product_aliases + catat perubahan di audit_logs untuk Riwayat Manajer
    Web->>DB: COMMIT
```

### 5.2 Alur Checkout Idempoten & Cetak ESC/POS Langsung di Browser

```mermaid
sequenceDiagram
    actor Cashier as Kasir
    participant UI as React POS + escposEncoder.ts
    participant App as Laravel 12
    participant DB as PostgreSQL 17
    participant Printer as Printer Thermal (WebUSB/BLE) + Laci RJ11

    Cashier->>UI: Susun keranjang (browser membuat client_uuid unik untuk keranjang ini)
    Cashier->>UI: Klik Bayar (Cash / QRIS Statis / Kasbon)
    UI->>App: POST /pos/checkout (client_uuid, items, payment, manager_pin?)
    App->>DB: BEGIN TRANSACTION
    App->>DB: Cek UNIQUE(store_id, client_uuid) -> Jika sudah ada, kembalikan struk lama (Idempoten!)
    App->>DB: Lock produk (FOR UPDATE), tentukan HPP 4 desimal (avg_cost -> fallback last_buy_cost -> guard 0)
    App->>DB: Potong stock_qty, simpan transactions & transaction_items, update shift / kasbon
    App->>DB: COMMIT
    App-->>UI: Transaksi Sukses (JSON struk) -> Reset client_uuid keranjang baru
    UI->>UI: escposEncoder.ts kompilasi byte ESC/POS 58mm/80mm + sinyal buka laci
    UI->>Printer: Kirim byte langsung via WebUSB / WebBluetooth
    Printer-->>Cashier: Struk tercetak & Laci terbuka (< 0.3 detik)!
```

---

## 6. Detail Jaringan HTTPS LAN Offline (AdGuard Home + Caddy DNS-01 + Proteksi Private DNS)

Banyak router bawaan ISP Indonesia (seperti ONT IndiHome ZTE/Huawei/FiberHome) **tidak memiliki fitur Local DNS Override**, dan fitur **Private DNS (DoT) di Android / Secure DNS (DoH) di Chrome** secara default mem-bypass DNS lokal ke internet (sehingga gagal saat ISP putus). Untuk menjamin kasir 100% tetap berjalan offline di Wi-Fi toko:

1. **Satu Hostname Resmi untuk Semua Kondisi:** Seluruh perangkat selalu mengakses `https://kasir.namatoko.my.id` (tidak pernah berganti ke `http://192.168.x.x`).
2. **Sertifikat TLS Resmi Tanpa Buka Port Inbound:** Caddy pada Mini-Server menggunakan modul `caddy-dns/cloudflare` untuk menyelesaikan tantangan **Let's Encrypt DNS-01** sehingga memiliki sertifikat SSL/TLS valid secara lokal.
3. **AdGuard Home di Mini-Server Ubuntu 24.04 (Anti Bentrok Port 53 & Isolasi Wi-Fi Pengunjung):**
   - **Wajib Bebaskan Port 53 Ubuntu:** Sebelum menyalakan container AdGuard Home, skrip `deploy/scripts/setup-ubuntu-dns.sh` menonaktifkan stub listener bawaan Ubuntu (`DNSStubListener=no` pada `/etc/systemd/resolved.conf.d/adguard.conf` + update symlink `/etc/resolv.conf` + restart `systemd-resolved`) agar port `53` tidak gagal *bind*.
   - **DNS Rewrite Lokal:** AdGuard Home (`~15 MB RAM`) memetakan `kasir.namatoko.my.id -> 192.168.1.50` (IP statis Mini-Server).
   - **Strategi Terbaik Mengatasi Router ZTE/IndiHome & Menjaga Wi-Fi Pengunjung Tetap Aman:**
     - **Opsi A (Paling Direkomendasikan — SSID Kasir Terpisah + DNS Statis di Perangkat Kasir):** Buat SSID ke-2 khusus staf/kasir di router ONT (misal `MyCasier_POS`, terpisah dari `WiFi_Tamu`), biarkan DHCP router ISP tetap standar untuk tamu, lalu **set IP/DNS Statis (`DNS 1: 192.168.1.50`, kosongkan DNS 2)** hanya pada PC/Tablet/HP Kasir. Dengan cara ini: (1) tidak terkendala router ZTE yang mengunci DHCP DNS, dan (2) **jika Mini-Server sedang dimatikan/diservis, Wi-Fi pengunjung/keluarga tidak ikut mati DNS-nya**!
     - **Opsi B (Jaringan Khusus Operasional Toko Penuh):** Jika Wi-Fi toko murni dipakai staf (tidak ada Wi-Fi pengunjung) namun router ZTE mengunci pengaturan DNS pada DHCP, **matikan DHCP Server di router ZTE dan nyalakan DHCP Server di AdGuard Home** (atau arahkan DHCP DNS router ke `192.168.1.50` jika router mendukung, dengan konsekuensi bila Mini-Server mati maka DNS seluruh jaringan tersebut ikut berhenti sampai Mini-Server menyala kembali).
4. **Checklist Wajib Setup Perangkat Kasir (Anti Bypass DoH/DoT):**
   - **Di Tablet / HP Android Kasir & Pegawai:** Buka *Pengaturan -> Jaringan & Internet -> **DNS Pribadi (Private DNS) -> Pilih MATI (Off)***.
   - **Di Browser Chrome / Edge Kasir:** Buka *Settings -> Privacy & Security -> Security -> **Use Secure DNS -> Matikan (Off)***.
   - Dengan konfigurasi ini, ketika kabel fiber ISP putus (*LOS merah*), `kasir.namatoko.my.id` pasti dijawab oleh AdGuard Home ke `192.168.1.50` dalam `< 2ms` dengan HTTPS hijau penuh!
5. **Self-Hosted Assets & Fonts:** Seluruh font (`Plus Jakarta Sans` & `JetBrains Mono` `.woff2`), ikon, dan bundle JS/CSS disajikan lokal oleh Caddy tanpa satu pun request ke CDN eksternal.
