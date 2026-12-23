# Design System & Panduan UI/UX Responsif — MyCasier

> **Versi Dokumen:** 1.4.0 (Offline-Safe Self-Hosted Fonts & Lean MVP Release)  
> **Arah Estetika:** *Clean Modern Retail — Tactile Precision*  
> **Fondasi UI:** Tailwind CSS v4 + `shadcn/ui` + Lucide Icons (Light Mode, Dark Mode, & Dynamic Brand Accent)  
> **Target Perangkat:** Desktop (`>= 1024px`), Tablet (`768px – 1023px`), dan Mobile (`< 768px`)  

---

## 1. Filosofi Desain Utama

1. **Kecepatan Tanpa Salah Sentuh (*Zero-Friction Checkout*):**
   Setiap aksi utama di kasir (tambah barang, ganti satuan `pcs`/`pack`/`kg`, pilih uang pas, konfirmasi QRIS, catat kasbon, cetak struk) maksimal membutuhkan **1–2 ketukan/tombol** tanpa berpindah halaman.
2. **Keterbacaan Angka Mutlak (*Tabular Financial Clarity*):**
   Seluruh nominal Rupiah, kuantitas desimal `kg`, sisa stok, dan saldo kasbon wajib menggunakan perataan angka sejajar (`tabular-nums`) dengan kontras tinggi.
3. **100% Mandiri Tanpa Internet Luar (*Zero External CDN*):**
   Seluruh font, ikon SVG, dan stylesheet wajib disajikan secara lokal (*self-hosted*). Saat kabel internet ISP toko putus dan kasir berjalan melalui jaringan Wi-Fi LAN lokal (`https://kasir.domain.my.id` via Split-DNS), antarmuka tetap termuat instan `< 100ms` tanpa *timeout* menunggu Google Fonts CDN.
4. **Adaptif Berdasarkan Konteks Perangkat (*Context-Aware Responsiveness*):**
   - **Desktop:** Dioptimalkan untuk *Barcode Scanner* + *Keyboard Shortcuts* satu tangan.
   - **Tablet:** Dioptimalkan untuk sentuhan jari dengan *On-Screen Numpad* (tanpa terhalang keyboard virtual Android).
   - **Mobile:** Dioptimalkan untuk satu jempol (*Bottom Sheet*, *Bottom Nav*), kamera foto nota langsung, dan kartu laporan laba & rekonsiliasi QRIS bagi Manajer.

---

## 2. Sistem Warna & Dynamic Theme Tokens (OKLCH)

### 2.1 Token Dasar (Light Mode vs Dark Mode)

| Token CSS | Fungsi UI | Light Mode (Siang / Terang) | Dark Mode (Malam / Redup) |
| :--- | :--- | :--- | :--- |
| `--background` | Latar kanvas utama aplikasi | `oklch(0.985 0.002 247)` (`#F9FAFB`) | `oklch(0.145 0.014 255)` (`#0B0F17`) |
| `--card` / `--surface` | Permukaan kartu, tabel, panel keranjang | `oklch(1.000 0 0)` (`#FFFFFF`) | `oklch(0.195 0.016 255)` (`#131A26`) |
| `--foreground` | Teks utama & nominal harga | `oklch(0.165 0.015 255)` (`#0F172A`) | `oklch(0.965 0.005 255)` (`#F1F5F9`) |
| `--muted-foreground` | Label sekunder, SKU, timestamp | `oklch(0.480 0.018 255)` (`#64748B`) | `oklch(0.680 0.015 255)` (`#94A3B8`) |
| `--border` | Garis pemisah halus antar baris | `oklch(0.910 0.008 255)` (`#E2E8F0`) | `oklch(0.275 0.018 255)` (`#1E293B`) |
| `--primary` *(Default)* | Tombol Bayar, Aksi Utama *(Emerald Retail)* | `oklch(0.560 0.165 155)` (`#059669`) | `oklch(0.680 0.170 155)` (`#10B981`) |
| `--primary-foreground` | Teks di atas tombol utama | `oklch(0.990 0 0)` (`#FFFFFF`) | `oklch(0.130 0.020 155)` (`#022C22`) |

Super Admin dapat mengganti preset warna aksen toko (*Emerald Retail*, *Ocean Commerce*, *Indigo Modern*, *Amber Grocer*, *Teal Fresh*, *Slate Minimal*) melalui form Pengaturan Toko.

### 2.2 Warna Semantik Khusus Domain MyCasier

| Konteks Bisnis | Warna Semantik | Penggunaan Spesifik di UI |
| :--- | :--- | :--- |
| **Success / Verified / Matched** | `Emerald` (`bg-emerald-500/12 text-emerald-700 dark:text-emerald-400`) | Transaksi lunas, Rekonsiliasi QRIS cocok, Printer Terhubung, Baris AI Nota **Cocok >= 90%**. |
| **Warning / Review / Price Change** | `Amber` (`bg-amber-500/15 text-amber-800 dark:text-amber-300`) | Baris AI Nota **Perlu Review (50–89%)**, Sorotan **Perubahan Harga Jual / Modal Fluktuatif** di Riwayat Manajer, Penjualan **HPP Belum Terverifikasi**. |
| **Info / New Item / Pinned** | `Sky` (`bg-sky-500/12 text-sky-700 dark:text-sky-300`) | Baris AI Nota **Produk Baru**, Badge konversi satuan (`1 Pack = 10 Pcs`), Badge Harga Member *(Fase 2)*. |
| **Danger / Discrepancy / Overdue** | `Rose` (`bg-rose-500/12 text-rose-700 dark:text-rose-400`) | Kasbon lewat plafon/jatuh tempo, Selisih laci kasir atau mutasi QRIS minus, Void/Retur struk. |

---

## 3. Tipografi Self-Hosted & Aturan Pembulatan Tampilan

1. **Wajib Self-Hosted `.woff2` (Tanpa Google Fonts CDN):**
   - **`Plus Jakarta Sans Variable` (`--font-sans`):** Di-bundle lokal melalui `@fontsource-variable/plus-jakarta-sans` atau `web/public/fonts/` untuk seluruh label UI.
   - **`JetBrains Mono Variable` (`--font-mono`):** Di-bundle lokal untuk SKU/Barcode, input PIN 6-digit, dan preview teks struk thermal `32 kolom (58mm)` / `48 kolom (80mm)`.
2. **Aturan Tampilan Angka (`tabular-nums`):**
   - **Harga Jual & Tagihan Kasir:** Format Rupiah bulat berpemisah titik (`Rp 33.500`).
   - **Harga Modal / HPP (Khusus Manajer & Super Admin):** Meskipun disimpan `NUMERIC(15, 4)` di database (`3333.3333`), bulatkan ke **2 desimal** saat ditampilkan di layar (`Rp 3.333,33`) dengan *tooltip* opsional 4 desimal penuh.
   - **Kuantitas Satuan:** Potong nol desimal tak perlu (`2 pcs`, `1 pack`, `0,5 kg`, `1,25 kg`).

---

## 4. Arsitektur Tata Letak Responsif (Desktop, Tablet, Mobile)

| Fitur / Area UI | Mobile (`< 768px`) | Tablet (`768px – 1023px`) | Desktop (`>= 1024px`) |
| :--- | :--- | :--- | :--- |
| **Navigasi Global** | **Bottom Navigation Bar** (maks 5 menu sesuai role) + Drawer menu lainnya. | **Collapsible Icon Rail** (`64px` di kiri) agar ruang horizontal maksimal untuk POS. | **Sidebar Penuh** (`240px`), otomatis melipat jadi `64px` saat masuk mode Kasir Fokus. |
| **Layar Kasir (POS)** | Katalog + produk *Pinned* + **Sticky Bottom Cart Bar** yang membuka *Full Bottom Sheet* saat diketuk. | **Split-Pane 55% : 45%** (Kiri: Produk *Pinned* & Grid sentuh; Kanan: Keranjang tetap & tombol Bayar besar). | **Split-Pane 62% : 38%** (Kiri: Pencarian auto-focus, Produk *Pinned* & daftar cepat; Kanan: Keranjang + Legend Shortcut `F2–F9`). |
| **Input Angka `kg` & Tunai** | *Custom Bottom Numpad* + chip pecahan (`1/4`, `1/2`, `1 kg`, `Rp -> Kg`). | *Popover On-Screen Numpad* (`56px` per tombol) tanpa memicu keyboard sistem Android. | Input keyboard fisik langsung + chip klik cepat. |
| **Review AI Foto Nota** | Gambar nota *pinned* di atas (bisa *pinch-zoom*) + **Daftar Kartu Item** di bawah. | **Split Horizontal 40% : 60%** (Kiri: Viewer foto nota; Kanan: Tabel baris editable). | **Split Horizontal 42% : 58%** dengan navigasi `Tab`/`Enter` cepat antar baris. |
| **Tabel Data** | Otomatis berubah menjadi **Stacked Data Cards** (nol *horizontal scroll* pada lebar `360px`!). | Tabel kolom prioritas + *slide-over detail drawer*. | `TanStack Table` lengkap dengan filter cepat & *pagination*. |

- **Ukuran Sentuh Minimum:** Seluruh kontrol interaktif di Mobile & Tablet minimal **`44px × 44px`** (ideal `48px` di kasir) dan menghormati `env(safe-area-inset-bottom)`.

---

## 5. Spesifikasi Komponen Kunci Domain MyCasier

1. **`<PosCartItem />`:** Menampilkan *Unit Pill Switcher* (`[ Pcs • 3.500 ]` `[ Pack (10) • 33.500 ]`) dan kalkulator terbalik **`[ Rp -> Kg ]`** untuk barang curah (`allow_decimal = true`).
2. **`<PosCheckoutSheet />`:**
   - Mengunci tombol *Bayar* saat request sedang dikirim sambil mempertahankan `client_uuid` yang sama untuk perlindungan klik ganda (*idempotent UI*).
   - Tab **Tunai** (rekomendasi pecahan uang kertas otomatis & kotak Kembalian besar), **QRIS Statis** (bingkai putih kontras tinggi + input opsional catatan/4-digit ref pengirim), **Kasbon** (bar sisa plafon + pemicu `<ManagerPinDialog />` jika *over-limit*), dan **Split Payment**.
3. **`<PartialReturnModal />`:** Memungkinkan kasir/manajer mencari struk lama, memilih item & kuantitas sebagian yang diretur (maks `qty - qty_returned`), menandai kondisi barang (`Layak Jual Kembali` vs `Rusak`), melihat pemotongan kasbon otomatis atau nominal refund kas laci, dan memvalidasi PIN Manajer.
4. **`<StockInRowPricingConfirm />` (Baris Konfirmasi Isi Kemasan & Harga Jual di Stok Masuk):**
   - **Input Konfirmasi Isi Kemasan & Proteksi Harga Dus:** Setiap memilih satuan beli kemasan (`Dus`, `Pack`, `Bal`, `Renteng`), wajib muncul input berdampingan `Isi: [ 12 ] pcs` (*pre-filled* dari standar produk, bebas diedit untuk nota ini). Checkbox *"Jadikan standar isi kemasan baru"* secara default **tidak dicentang (`false`)**; apabila dicentang dan isinya berubah (misal isi Dus berubah dari `40` ke `12`), UI otomatis membuka & mewajibkan konfirmasi ulang **`Harga Jual Dus Baru`** agar tidak pernah terjadi dus isi baru terjual memakai harga dus lama.
   - **Panel Modal Satuan Nota -> Harga Jual:** Langsung menampilkan hitungan *live* dari nota yang sedang diinput (`Modal Satuan Nota Ini: Rp 4.833,33`, tanpa menampilkan `avg_cost` historis toko kepada role Pegawai) di samping **Harga Jual**:
     - Untuk **barang baru**: menampilkan chip saran pembulatan cepat (`[ Rp 5.000 ]`, `[ Rp 5.500 ]`) + input bebas.
     - Untuk **barang lama/fluktuatif (Telur, Gula, Minyak)**: menarik `Harga Jual Sebelumnya` serta tombol konfirmasi cepat **`[ Tetap Rp 17.500 ]`** atau **`[ Ubah Harga Jual ]`** (bebas dikonfirmasi oleh Pegawai, Manajer, maupun Super Admin tanpa blokir PIN; disertai *warning badge* kuning lembut jika harga jual `<` modal nota agar tidak salah ketik).
5. **`<QrisReconciliationCard />` (Dashboard Manajer):** Menampilkan perbandingan harian/shift antara *Total QRIS Tercatat di Kasir* vs *Input Nominal Settlement Rekening Merchant* lengkap dengan kolom biaya MDR dan peringatan merah jika terjadi selisih.
6. **`<LeanStoreSettings />` (MVP Super Admin):** Form bersih tanpa kompleksitas *drag-and-drop builder*: pengaturan identitas & warna toko, teks header/footer nota + preview struk monospace 58/80mm, matriks *Switch Toggle* RBAC, konfigurasi QRIS Statis, serta konfigurasi API Key & nama model Vision AI. *(Custom Fields Builder & Visual POS Layout Builder disiapkan untuk Fase 2).*
