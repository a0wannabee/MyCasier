# Product Requirements Document (PRD) — MyCasier

> **Versi Dokumen:** 1.4.0 (Accounting & LAN DNS Hardening Release)  
> **Status:** Approved Baseline  
> **Target Produk:** Aplikasi Web Kasir (POS), Inventori Berbasis AI, & Manajemen Keuangan Toko Ritel/Kelontong  
> **Platform:** Responsive Web App (Desktop, Tablet, Mobile) dengan **HTTPS LAN Offline-Ready (Split-DNS + Caddy + Cloudflare Tunnel)**  

---

## 1. Ringkasan Eksekutif & Visi Produk

**MyCasier** adalah aplikasi web kasir (*Point of Sale*), manajemen stok pintar, dan pemantauan laba/rugi yang dirancang khusus untuk operasional nyata toko kelontong/sembako dan ritel campuran di Indonesia.

Tiga masalah utama di lapangan yang diselesaikan MyCasier:
1. **Input stok melelahkan & rawan salah ketik modal:** Barang datang ratusan item dengan nota supplier (cetak maupun tulis tangan) bersingkatan unik, di mana salah ketik satu angka nol saja oleh pegawai bisa merusak perhitungan laba.
2. **Satuan jual fleksibel, retur eceran, & kasbon:** Barang dibeli dalam `Dus`, dijual dalam `Pack/Renteng` atau `Pcs`, barang curah dijual dalam `kg` pecahan (`0.5 kg`, `1.25 kg`), sering terjadi retur sebagian item, serta pelanggan sering bertransaksi **Kasbon (hutang/cicil)**.
3. **Ketergantungan internet & pencetakan nota lambat:** Saat internet Wi-Fi toko gangguan, kasir tidak boleh lumpuh dan pencetakan nota fisik thermal harus tetap instan tanpa bolak-balik server.

**Solusi MyCasier:**
Menggabungkan kecepatan pengembangan **Laravel 12 + Inertia React 19 + PostgreSQL 17** (tanpa beban Redis), **TypeScript Browser ESC/POS Encoder** (cetak struk thermal 1-klik langsung dari browser secara offline), serta **Rust Axum Sidecar** khusus untuk pemrosesan berat (streaming ribuan baris Excel & optimasi gambar + Vision AI pembaca nota supplier + *fuzzy matching*).

---

## 2. Profil Target Toko & Strategi Skala

- **Fokus Saat Ini (MVP):** Satu toko fisik utama (kelontong / sembako / ritel campuran) dengan kesiapan multi-cabang penuh di level database (seluruh kode unik seperti `barcode`, `sku`, `kode_pelanggan`, dan `nomor_struk` dikunci unik **per `store_id`**).
- **Akses Multi-Perangkat (Responsive First):**
  - **Desktop / Mini-PC:** Terminal kasir utama (*barcode scanner*, *keyboard shortcuts*, printer WebUSB, laci RJ11).
  - **Tablet Android:** Terminal kasir sentuh (*split-screen* + *on-screen numpad* + printer WebBluetooth).
  - **Mobile (Smartphone):** Kamera pegawai untuk memotret nota supplier, kasir ringkas dengan *bottom-sheet cart*, serta dashboard laba & rekonsiliasi QRIS bagi Manajer dari mana saja.

---

## 3. Peran Pengguna & Matriks Hak Akses (RBAC)

MyCasier memiliki 3 *role* bawaan dengan izin granular yang dapat di-toggle Super Admin melalui UI:

| Modul / Kemampuan (Permission Slug) | Super Admin | Manajer | Pegawai (`staff`) |
| :--- | :---: | :---: | :---: |
| **Pengaturan Sistem, RBAC, AI Key & Backup** (`admin.settings`) | Penuh | Tidak | Tidak |
| **Dashboard Laba/Rugi Toko, Rekap Omzet & Arus Kas** (`finance.view_dashboard`) | Penuh | Penuh | **Diblokir Server-Side** |
| **Rekonsiliasi Harian QRIS Statis vs Mutasi Bank** (`finance.reconcile_qris`) | Penuh | Penuh | Tidak |
| **Input Pengeluaran Operasional & Stok Rusak** (`finance.manage_expenses`) | Penuh | Penuh | Tidak |
| **Otorisasi Void Shift Aktif & Retur Penjualan** (`pos.void_approve`, `pos.return_approve`) | Penuh | Penuh (PIN) | Butuh PIN Manajer |
| **Override Plafon Limit Kasbon Pelanggan** (`pos.override_debt_limit`) | Penuh | Penuh (PIN) | Butuh PIN Manajer |
| **Master Produk, Konversi Isi Kemasan & Harga Jual** (`products.manage`) | Penuh | Penuh | **Penuh** *(tercatat di Audit Log)* |
| **Input Stok Masuk + Konfirmasi Isi Kemasan & Harga Jual** (`inventory.stock_in`) | Penuh | Penuh | **Penuh** *(tanpa blokir PIN, tercatat lengkap di Riwayat Manajer)* |
| **Operasional Kasir, Shift Laci, Kasbon & Cetak Nota** (`pos.access`) | Penuh | Penuh | **Penuh** |

---

## 4. Prioritas Fitur (Metode MoSCoW — Lean MVP)

### 4.1 MUST HAVE (Wajib Ada di Rilis MVP / Fase 1)
1. **Autentikasi, Dynamic RBAC Matrix, & Otorisasi PIN 6-Digit Manajer.**
2. **Manajemen Produk Multi-Satuan & Guardrail HPP Nol:**
   - Stok disimpan dalam satuan dasar (`pcs` atau `kg` hingga 4 desimal `NUMERIC(14,4)`).
   - Tiap satuan (`pcs`, `pack`, `dus`, `kg`, `ons`) memiliki rasio konversi, harga jual, dan `barcode` unik per toko (`UNIQUE(store_id, barcode)`).
   - **Pencegahan Laba Palsu Produk Baru:** Penjualan produk dengan `avg_cost = 0` otomatis menggunakan fallback `last_buy_cost` (estimasi modal awal); jika tetap `0`, penjualan diblokir secara default (atau ditandai `cost_status = 'unverified_zero'` terpisah di laporan laba jika mode jual darurat diaktifkan).
3. **Tiga Jalur Input Stok Masuk + Konfirmasi Isi Kemasan & Harga Jual Real-Time:**
   - **Manual**, **Import Excel** (via Rust `calamine` + pemetaan kolom), dan **Foto Nota Supplier via Vision AI** (Rust image enhancer + `gemini-3.8-flash` / `gemini-3.5-flash-lite` + *fuzzy matching* + memori singkatan `product_aliases` + layar Review).
   - **Konfirmasi Isi Kemasan Tidak Kaku & Proteksi Harga Kemasan:** Karena `1 Dus` tidak pasti isi 40 dan `1 Pack` tidak pasti isi 12, setiap baris stok masuk **wajib menampilkan input konfirmasi isi per kemasan** (*pre-filled* dari pembelian sebelumnya). Perubahan isi kemasan secara default hanya berlaku untuk nota tersebut (`save_conversion_as_default = false`); jika penginput mencentang simpan sebagai standar baru produk, sistem **wajib meminta konfirmasi ulang harga jual kemasan (Dus/Pack) tersebut** agar harga jual dus lama tidak salah terpakai pada isi dus baru.
   - **Kalkulator Modal Satuan Nota & Konfirmasi Harga Jual Langsung (Telur/Gula/Sembako Fluktuatif):**
     - Sistem langsung membagi harga beli nota tersebut dengan isinya (`net_base_buy_cost`, misal `Rp 58.000 / 12 = Rp 4.833,33 / pcs`) tanpa perlu membocorkan HPP rata-rata historis toko (`avg_cost`) kepada Pegawai, lalu menyandingkannya dengan **Harga Jual Sebelumnya** (atau saran pembulatan `Rp 5.000` untuk barang baru).
     - **Pegawai, Manajer, maupun Super Admin** bebas mengonfirmasi harga jual tetap atau baru tanpa blokir PIN, dilengkapi *peringatan visual non-blocking* jika harga jual `<` modal nota, serta tercatat lengkap di Riwayat Manajer.
4. **Perhitungan HPP *Moving Average* Presisi Tinggi (`NUMERIC(15,4)`):**
   - Menghitung rata-rata tertimbang hingga 4 angka desimal agar barang seperti `3 pcs = Rp 10.000` (`Rp 3.333,3333`) akurat tanpa penumpukan selisih pembulatan.
5. **Terminal Kasir (POS) Responsif & Checkout Idempoten (`client_uuid`):**
   - Setiap keranjang memiliki `client_uuid` unik dari browser agar klik ulang saat sinyal putus **tidak pernah mencatat transaksi ganda atau memotong stok 2x**.
   - Fitur *Pinned Products* (`is_pinned_pos`) untuk tombol cepat barang terlaris, kalkulator terbalik `Rp -> Kg` untuk barang curah, pembayaran **Cash**, **QRIS Statis** (dengan input opsional nama/4-digit ref pengirim), **Split Payment**, dan **Kasbon**.
6. **Manajemen Kasbon (Piutang Pelanggan) & Cicilan Idempoten:**
   - Plafon hutang (`credit_limit`), DP sebagian atau hutang penuh, buku kasbon, dan penerimaan cicilan/pelunasan (Cash/QRIS).
7. **Kontrol Shift Laci Kasir, Void Shift Terbuka, & Retur Sebagian Prorata (`Partial Return`):**
   - **Buka & Tutup Shift** (*blind count* uang fisik terhadap rumus eksak kas laci).
   - **Void Penuh:** Hanya diizinkan selama **shift tempat transaksi dibuat masih berstatus `'open'`** (mendukung shift lewat tengah malam, dengan PIN Manajer).
   - **Retur Penjualan (Sebagian maupun Penuh Setelah Shift Tutup):** Menghitung pengembalian dana secara **prorata terhadap diskon nota, pajak (`tax_refunded` dipisahkan agar pengurang Omzet Bersih tetap konsisten tanpa pajak), & batas `grand_total`**, membalik HPP penjualan untuk seluruh item retur (item layak jual kembali ke stok & merekalkulasi `avg_cost`, item rusak dicatat 1x ke kerugian stok tanpa *double-count*), mengizinkan proses tanpa shift terbuka jika refund non-tunai (`refund_cash = 0`), dan diakui pada `returned_at` sesuai `stores.timezone`.
8. **Cetak Nota Fisik ESC/POS Langsung dari Browser (TypeScript):**
   - Kompilasi byte `ESC/POS` 58mm/80mm + sinyal buka laci RJ11 dijalankan langsung di browser (`escposEncoder.ts`) lewat **WebUSB** dan **WebBluetooth**—tetap bekerja 100% tanpa internet luar, disertai fallback Print Browser / WhatsApp.
9. **Dashboard Keuangan Manajer & Rekonsiliasi Harian QRIS Statis:**
   - Laporan **Laba Kotor**, **Pengeluaran Operasional**, **Kerugian Stok**, **Laba Bersih**, serta pemisahan **Laba Akrual vs Arus Kas Riil**.
   - **Menu Rekonsiliasi QRIS Statis:** Mencocokkan total QRIS tercatat di kasir setiap hari/shift dengan nominal nyata masuk di mutasi rekening/aplikasi merchant QRIS (termasuk pencatatan potongan MDR) untuk mencegah klik konfirmasi QRIS palsu.
10. **Form Pengaturan Super Admin Tanpa Coding (Lean MVP Settings):**
    - Form profil & warna aksen toko (*Light/Dark Mode*), form pengaturan teks header/footer & ukuran kertas struk 58/80mm, matriks toggle hak akses Role, upload gambar QRIS Statis, aturan pajak & saran pembulatan harga jual, setting model & API Key Vision AI terenkripsi, serta backup database 1-klik.

### 4.2 SHOULD HAVE (Prioritas Fase 2)
1. **Sistem Member & Harga Khusus Member / Grosir Bertingkat.**
2. **Custom Fields Builder & Visual POS Layout / Receipt Drag-and-Drop Builder:**
   - Menambah kolom dinamis (`JSONB`) pada Produk/Pelanggan dan penataan visual tata letak kasir/struk tingkat lanjut.
3. **Stock Opname Terpandu via HP & PWA Offline Queue** *(untuk deployment murni Cloud)*.

### 4.3 COULD HAVE (Pengembangan Lanjutan / Fase 3)
1. **QRIS Dinamis Otomatis (Webhook Midtrans / Xendit / Duitku).**
2. **Aktivasi UI Multi-Cabang & Transfer Stok Antar-Toko** di atas fondasi `store_id` yang sudah siap.
3. **Pengingat Jatuh Tempo Kasbon & Struk Otomatis via WhatsApp API.**

### 4.4 WON'T HAVE (Di Luar Cakupan Saat Ini)
1. Akuntansi jurnal umum korporat *double-entry* penuh (penyusutan aset gedung, pajak badan).
2. Toko online *e-commerce* publik untuk pembeli akhir.
3. Integrasi kabel serial ke mesin EDC perbankan tertutup.

---

## 5. Spesifikasi Perhitungan Kritis

### 5.1 Contoh Presisi 4 Desimal HPP Moving Average
- Stok awal produk X: `0 pcs`. Masuk nota pembelian `1 pack` (`3 pcs`) seharga `Rp 10.000`.
- `avg_cost` disimpan sebagai `10000 / 3 = Rp 3.333,3333` (`NUMERIC(15,4)`).
- Saat terjual `3 pcs`, `line_cogs_snapshot = ROUND(3 × 3333.3333, 2) = Rp 10.000,00` (tepat 100%, tidak kehilangan Rp 0,01 yang menumpuk pada ribuan transaksi).

### 5.2 Rumus Rekonsiliasi Kas Tunai Laci Shift (`expected_closing_cash`)
$$\text{Kas Ekspektasi Laci} = \text{Modal Awal} + \text{Cash Penjualan Completed Shift Ini} + \text{Cash Cicilan Kasbon Shift Ini} - \text{Cash Refund Retur Shift Ini} + \text{Kas Masuk Laci} - \text{Kas Keluar Laci}$$
*(Catatan: Transaksi yang di-Void pada shift terbuka yang sama berstatus `'voided'` sehingga otomatis tidak menambah Cash Penjualan shift tersebut).*

---

## 6. Kebutuhan Non-Fungsional (NFR)

1. **Keandalan Offline LAN 100% HTTPS:**
   - Pada deployment Mini-Server Toko (Opsi Utama), perangkat kasir di Wi-Fi toko wajib selalu mengakses hostname `https://kasir.domain.my.id` melalui Split-Horizon DNS lokal + sertifikat TLS Caddy DNS-01, serta menggunakan font `.woff2` *self-hosted* sehingga login, kamera, WebUSB, dan WebBluetooth tetap berjalan 100% saat internet ISP toko mati.
2. **Kecepatan Interaksi & Responsivitas 3 Kelas Layar:**
   - Optimistic cart `< 16ms`, pencarian `pg_trgm` `< 80ms`, cetak ESC/POS lokal `< 300ms`, tanpa *horizontal overflow* dari layar HP `360px`, Tablet `768px`, hingga Desktop `1920px`.
