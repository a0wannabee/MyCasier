# Design System & Panduan UI/UX Responsif — MyCasier

> **Versi Dokumen:** 1.5.0 (*Soft Bento Tactile Retail* — Berbasis Referensi Visual)  
> **Arah Estetika:** *Soft Bento Fintech & Modern Retail* — kanvas abu-putih bersih, kartu bento bersudut membulat lebar (`20px–24px`), pill navigasi aktif hitam arang (*obsidian*), angka KPI besar berbobot *medium* yang tajam, bar progres & grafik bertekstur arsir diagonal (*hatched stripes*), serta kartu *insight* gradien kaca.  
> **Fondasi UI:** Tailwind CSS v4 + `shadcn/ui` + Lucide Icons (Light Mode Utama, Dark Mode Adaptif, & Dynamic Accent)  
> **Target Perangkat:** Desktop (`>= 1024px`), Tablet (`768px – 1023px`), dan Mobile (`< 768px`)  

---

## 1. Filosofi Desain Utama

1. **Estetika Bento Tenang & Taktil (*Airy Soft Bento*):**
   - Latar belakang utama memakai kanvas abu-putih lembut (`#F6F7F9`), sedangkan setiap modul data berdiri di atas kartu putih murni (`#FFFFFF`) dengan sudut membulat lega (`20px–24px`), garis tepi sangat halus (`1px`), dan bayangan ambien tipis (*whisper shadow*)—memberi kesan premium, ringan, dan bebas sumpek.
2. **Hirarki Angka Fintech yang Tajam (*Editorial Tabular Clarity*):**
   - Angka besar seperti **Omzet**, **Laba Bersih**, dan **Grand Total Kasir** menggunakan bobot **`font-medium` (500)** atau **`font-semibold` (600)** dengan *tracking* rapat (`-0.035em`) dan `tabular-nums`, dipasangkan dengan *floating pill* indikator perubahan (`▲ 15%`) agar langsung terbaca sekilas dari jarak meja kasir.
3. **Visualisasi Data Berkarakter (Motif Referensi):**
   - Menggunakan **arsiran diagonal (`45deg` hatched stripes)** pada *progress bar* (Cash / QRIS / Kasbon) dan grafik batang omzet yang menyala menjadi **gradien solid cerah** saat di-hover/dipilih, **dot-matrix sparkline** untuk intensitas transaksi harian, serta **kartu gradien kaca** untuk *Highlight Insight* toko.
4. **100% Mandiri Tanpa Internet Luar (*Zero External CDN*):**
   - Seluruh font (`.woff2`), ikon SVG, dan stylesheet wajib disajikan lokal (*self-hosted*). Saat internet ISP toko mati dan kasir berjalan di LAN (`https://kasir.domain.my.id`), seluruh tampilan tetap muncul utuh `< 100ms`.
5. **Adaptif Berdasarkan Konteks Perangkat:**
   - **Desktop:** Top Navigation Bar minimalis dengan pill aktif hitam arang + *Keyboard Shortcuts* kasir (`F2–F9`).
   - **Tablet:** Header ringkas + *Split-Pane POS* dengan *On-Screen Numpad* sentuh.
   - **Mobile:** Header minimalis + *Floating Bottom Navigation Bar* + *Bottom-Sheet Cart* & kamera foto nota langsung.

---

## 2. Sistem Warna, Permukaan & Elevation Tokens

### 2.1 Token Permukaan & Teks (Light Mode Utama vs Dark Mode)

| Token CSS | Fungsi UI | Light Mode *(Signature Bento)* | Dark Mode *(Obsidian Bento)* |
| :--- | :--- | :--- | :--- |
| `--background` | Kanvas latar halaman utama | `#F6F7F9` (`oklch(0.972 0.003 247)`) | `#0B0E14` (`oklch(0.145 0.014 255)`) |
| `--card` / `--surface` | Kartu bento, panel keranjang, modal | `#FFFFFF` (`oklch(1.000 0 0)`) | `#131720` (`oklch(0.195 0.015 255)`) |
| `--surface-subtle` | Pill filter, tombol sekunder, bar track | `#F1F2F6` (`oklch(0.955 0.005 260)`) | `#1B212E` (`oklch(0.240 0.018 255)`) |
| `--foreground` | Teks utama, judul halaman, nominal besar | `#111318` (`oklch(0.175 0.012 260)`) | `#F4F6FA` (`oklch(0.968 0.005 255)`) |
| `--muted-foreground` | Label sekunder, tanggal, SKU, sub-teks | `#717684` (`oklch(0.555 0.016 260)`) | `#8E95A5` (`oklch(0.670 0.015 260)`) |
| `--border` | Garis tepi halus kartu & tombol bulat | `rgba(17, 19, 24, 0.07)` (`#EAECEF`) | `rgba(255, 255, 255, 0.08)` (`#232A38`) |
| `--nav-active` | Pill tab navigasi aktif & CTA utama | `#18181B` (Teks `#FFFFFF`) | `#F4F6FA` (Teks `#111318`) |
| `--primary` *(Default)* | Aksen interaktif, sorotan bar/AI, fokus | `#2563EB` (*Royal Cobalt*) | `#3B82F6` (*Bright Cobalt*) |

> **Catatan Dynamic Brand Accent Super Admin:** Super Admin dapat mengganti warna aksen utama (`--primary`) melalui form Pengaturan Toko (preset: *Royal Cobalt* default referensi, *Emerald Retail* `#16A34A`, *Warm Amber* `#EA8A1A`, *Indigo Modern* `#4F46E5`, *Berry Rose* `#E11D48`, *Obsidian Minimal* `#18181B`), sementara kanvas `#F6F7F9` dan kartu bento `#FFFFFF` tetap terjaga konsisten.

### 2.2 Palet Data Visualisasi & Semantik Domain MyCasier

Mengikuti harmoni warna cerah-bersih pada referensi (*Royal Cobalt*, *Vibrant Emerald*, *Magenta Berry*, dan *Warm Apricot/Amber*):

| Konteks Bisnis & Chart | Warna Utama | Strip / Badge Halus | Penggunaan Spesifik di MyCasier |
| :--- | :--- | :--- | :--- |
| **Tunai (Cash) / Laba Positif / Cocok** | `#16A34A` / `#22C55E` (*Vibrant Green*) | `bg-emerald-500/12 text-emerald-700` | Progress bar arsir diagonal **Pembayaran Tunai**, dot-matrix **Transaksi**, delta naik `▲ 15%`, baris AI Nota **Cocok >= 90%**, Printer Siap. |
| **QRIS / Funnel Utama / AI Aktif** | `#2563EB` / `#3B82F6` (*Royal Cobalt*) | `bg-blue-500/12 text-blue-700` | Progress bar arsir diagonal **QRIS Statis**, grafik batang funnel **Omzet & Pembayaran**, banner frosted **AI Foto Nota**, dot-matrix **Pelanggan**. |
| **Kasbon (Piutang) / Retensi / Margin** | `#EC4899` / `#DB2777` (*Berry Pink*) | `bg-pink-500/12 text-pink-700` | Progress bar arsir diagonal **Kasbon / Piutang**, step-line chart **Tren Margin (%)**, indikator saldo kasbon berjalan. |
| **Review / Peringatan / Harga Berubah** | `#F59E0B` / `#EA580C` (*Warm Amber*) | `bg-amber-500/15 text-amber-800` | Highlight tag `/item-perlu-cek` pada AI Nota, sorotan **Perubahan Harga Jual / Isi Kemasan**, peringatan non-blocking harga jual `<` modal. |
| **Selisih Minus / Void / Bahaya** | `#E11D48` (*Crisp Rose*) | `bg-rose-500/12 text-rose-700` | Selisih laci kasir atau mutasi QRIS minus, kasbon lewat jatuh tempo/limit, tombol Void/Retur. |

### 2.3 Radius & Shadow Tokens (Kunci Tampilan Bento)

- **Kartu Bento Utama:** `rounded-[22px]` (`22px`), `border border-black/[0.06]`, `shadow-[0_1px_2px_rgba(17,19,24,0.03),0_10px_28px_-12px_rgba(17,19,24,0.06)]`.
- **Panel Filter / Pill Bar / Input:** `rounded-full` untuk tab navigasi & *status badge*, `rounded-[14px]` untuk input form & dropdown tanggal.
- **Tombol Ikon Bulat (Header & Pojok Kartu `...`):** `h-10 w-10 rounded-full border border-black/[0.08] bg-white hover:bg-[#F1F2F6]`.
- **Floating Pill Badge (`▲ 15%`, `Puncak: Sab`, Tooltip Chart):** `rounded-full bg-white border border-black/[0.06] shadow-[0_4px_14px_rgba(17,19,24,0.08)]`.

---

## 3. Tipografi Self-Hosted & Format Angka Indonesia

1. **Wajib Self-Hosted `.woff2` (Tanpa Google Fonts CDN):**
   - **`Plus Jakarta Sans Variable` (`--font-sans`):** Di-bundle lokal via `@fontsource-variable/plus-jakarta-sans` atau `web/public/fonts/` — karakter geometris bersih dengan *letter-spacing* rapat menyerupai tipografi referensi.
   - **`JetBrains Mono Variable` (`--font-mono`):** Di-bundle lokal untuk SKU/Barcode, input PIN 6-digit, dan preview teks struk thermal `32 kolom (58mm)` / `48 kolom (80mm)`.
2. **Skala Tipografi Kunci:**
   - **Judul Halaman (`Overview` / `Kasir` / `Keuangan`):** `text-[28px] md:text-[32px] font-medium tracking-[-0.03em] leading-tight`
   - **Angka KPI Hero (`Rp 41.540.000` / Grand Total):** `text-[34px] md:text-[42px] font-medium tracking-[-0.04em] leading-none tabular-nums`
   - **Judul Kartu Bento:** `text-[15px] md:text-[16px] font-medium tracking-[-0.01em] text-foreground`
   - **Angka Sub-Metrik & Harga Produk:** `text-[14px] md:text-[15px] font-semibold tabular-nums`
   - **Label & Meta Kecil:** `text-[12px] md:text-[13px] font-normal text-muted-foreground`
3. **Aturan Format Angka (`tabular-nums` Wajib):**
   - **Harga Jual & Kasir:** Rupiah bulat berpemisah titik (`Rp 33.500`).
   - **Harga Modal / HPP (Khusus Manajer/Super Admin & `net_base_buy_cost` Nota):** Disimpan `NUMERIC(15, 4)` di database, dibulatkan ke **2 desimal** saat tampil (`Rp 4.833,33`) dengan *tooltip* 4 desimal penuh.
   - **Kuantitas Satuan:** Potong nol desimal tak perlu (`2 pcs`, `1 pack`, `0,5 kg`, `1,25 kg`).

---

## 4. Arsitektur Tata Letak & Navigasi Responsif (3 Kelas Layar)

Mengadaptasi *Top Floating Nav* dari referensi untuk Desktop & Tablet, serta *Bottom Pill Nav* untuk Mobile:

| Area UI | Mobile (`< 768px`) | Tablet (`768px – 1023px`) | Desktop (`>= 1024px`) |
| :--- | :--- | :--- | :--- |
| **Navigasi Global** | Header tipis (Logo + Search + Bell + Avatar) + **Floating Bottom Pill Nav** (`4–5` menu sesuai role, pill aktif `#18181B`). | **Top Pill Bar Ringkas** (scrollable horizontal bila perlu) + ikon aksi bulat di kanan. | **Single-Row Top Bar** persis referensi: Logo kiri, deretan tab pill tengah (aktif `#18181B` teks putih), Search/Bell/Avatar bulat di kanan. |
| **Filter Header Halaman** | Judul halaman di atas, filter periode berbentuk *horizontal scroll pills*. | Judul di kiri, pill filter tanggal & tombol `+ Aksi` sejajar kanan. | Baris judul `32px` di kiri + grup pill filter (`01 Des – 24 Des v` `dibanding` `...` + `Harian v` + tombol `+ Aksi`) di kanan. |
| **Dashboard Keuangan Manajer** | Tumpukan vertikal **Bento Cards** (1 kolom): KPI Laba Bersih & Omzet teratas, Progress Metode Bayar, Kartu Insight Gradien, Rekonsiliasi QRIS. | **Bento Grid 2 Kolom** dengan kartu utama penuh di atas. | **Bento Grid Asimetris 12-Kolom** persis referensi: Baris 1 `[8 kol Grafik Funnel/Alur Keuangan + 4 kol Volume & Metode Bayar Arsir]`, Baris 2 `[3 kol Step-Line Margin + 5 kol Tumpukan Dot-Matrix Transaksi & Pelanggan + 4 kol Kartu Gradient Insight]`. |
| **Layar Kasir (POS)** | Katalog produk *Pinned* & daftar kartu + **Sticky Dark Pill Cart Bar** di bawah yang membuka *Full Bottom Sheet* saat diketuk. | **Bento Split-Pane 55% : 45%** (Kiri: Kartu Katalog & *Pinned* sentuh; Kanan: Kartu Keranjang Putih & *On-Screen Numpad*). | **Bento Split-Pane 62% : 38%** di atas kanvas `#F6F7F9`: Kiri kartu pencarian & *Quick Tiles*; Kanan kartu keranjang putih + pill *Shortcut Legend* (`F2–F9`). |
| **Review AI Foto Nota** | Viewer foto nota *pinned* di atas (bisa *pinch-zoom*) + kartu review per baris di bawah. | **Split Bento 40% : 60%** (Kiri: Foto nota zoomable; Kanan: Tabel review & konfirmasi harga). | **Split Bento 42% : 58%** dengan frosted blue AI status bar di bawah viewer nota. |
| **Tabel Data** | Otomatis berubah menjadi **Stacked Bento Cards** (nol *horizontal scroll* pada lebar `360px`). | Tabel ringkas di dalam kartu bento `rounded-[22px]`. | `TanStack Table` di dalam kartu bento dengan header lembut & pill filter. |

- **Target Sentuh Ergonomis:** Minimal **`44px × 44px`** (ideal `48px` di kasir) pada Mobile/Tablet dan wajib menghormati `env(safe-area-inset-bottom)`.

---

## 5. Pola Visual Khas Referensi (CSS & Komponen Siap Pakai)

### 5.1 Progress Bar & Bar Chart Arsir Diagonal (*Hatched Stripes*)
Motif ikonik dari referensi untuk **Rincian Metode Pembayaran (Tunai / QRIS / Kasbon)** dan **Grafik Alur Keuangan**:
- **Track:** `h-3.5 w-full rounded-full bg-[#F1F2F6] overflow-hidden`
- **Fill Arsir Diagonal (CSS Utility `.bg-hatch-green`, `.bg-hatch-blue`, `.bg-hatch-pink`):**
  ```css
  .bg-hatch-green {
    background-image: repeating-linear-gradient(
      -55deg,
      #16a34a 0px,
      #16a34a 3px,
      #4ade80 3px,
      #4ade80 6px
    );
  }
  .bg-hatch-blue {
    background-image: repeating-linear-gradient(
      -55deg,
      #2563eb 0px,
      #2563eb 3px,
      #60a5fa 3px,
      #60a5fa 6px
    );
  }
  .bg-hatch-pink {
    background-image: repeating-linear-gradient(
      -55deg,
      #db2777 0px,
      #db2777 3px,
      #f472b6 3px,
      #f472b6 6px
    );
  }
  ```
- **State Interaktif Bar Grafik:** Batang non-aktif menggunakan pola arsir diagonal biru-putih tipis dengan kapsul tipis di puncaknya; saat di-hover atau dipilih, batang berubah menjadi **gradien biru solid menyala (`from-[#1D4ED8] to-[#3B82F6]`)** dengan kolom sorotan lembut di belakangnya serta *floating glass tooltip* (`bg-white/92 backdrop-blur-md shadow-lg rounded-xl`).

### 5.2 Dot-Matrix Sparkline Card (`Transaksi` & `Pelanggan / Kasbon`)
- Kartu bento ringkas dua bagian: kiri menampilkan angka KPI besar (`1.284`) berbobot `font-medium tabular-nums`, tengah menampilkan matriks titik bulat bertumpuk per hari (`Sen–Min`) di mana kolom hari tertinggi bersinar warna solid (*Emerald* atau *Cobalt*) dengan *floating pill* `Puncak: Sab` di atasnya, dan kanan menampilkan perbandingan periode (`vs periode lalu +142`).

### 5.3 Kartu *Hero Insight* Gradien Kaca (Pojok Kanan Bawah Dashboard)
- Kartu `rounded-[22px]` dengan latar *mesh gradient* gelap-hangat (perpaduan *deep navy* `#0F172A`, *cobalt blue* `#2563EB`, dan sapuan cahaya *warm apricot/amber* `#FB923C` / `#FDE68A`), lengkap dengan:
  - Pill kaca di kiri atas: `bg-white/15 backdrop-blur-md border border-white/25 text-white text-xs rounded-full px-3 py-1` (`💡 Insight Toko`).
  - Angka sorotan besar putih (`text-5xl font-normal tracking-tight`).
  - Ringkasan 2–3 baris (misal status rekonsiliasi QRIS, margin bersih, atau jumlah produk dengan kenaikan harga modal).
  - Indikator slide bar tipis di bawah kartu agar Manajer bisa menggeser 3 *insight* utama (Laba & Margin, Status QRIS, Peringatan Stok & Kasbon).

### 5.4 Frosted AI Action Bar (Khusus Modul AI Foto Nota)
- Terinspirasi dari strip biru transparan di bagian bawah kartu *Payments* pada referensi:
  - Panel `rounded-2xl bg-gradient-to-r from-blue-500/12 via-sky-400/10 to-indigo-400/10 backdrop-blur-md border border-blue-200/50 p-3`.
  - Di dalamnya terdapat bar putih bersih `rounded-xl bg-white shadow-sm px-3.5 py-2.5` yang menampilkan ringkasan ekstraksi AI dengan chip sorotan *apricot* lembut (`bg-amber-100/90 border border-amber-300/70 text-amber-900 rounded-md px-1.5 py-0.5 text-xs font-medium`), contoh: *"AI menemukan 14 item: 11 cocok otomatis, `[ /2 perlu cek isi dus ]`, `[ /1 produk baru ]`."*

---

## 6. Spesifikasi Komponen Kunci Domain MyCasier

1. **`<PosCartItem />` (Baris Keranjang Bento):**
   - Permukaan baris bersih dengan garis pemisah hairline `border-black/[0.06]`, *Unit Pill Switcher* (`[ Pcs • 3.500 ]` `[ Pack (10) • 33.500 ]` di mana pill aktif berwarna `#18181B` teks putih), dan chip **`[ Rp -> Kg ]`** untuk barang curah (`allow_decimal = true`).
2. **`<PosCheckoutSheet />` (Modal/Sheet Pembayaran):**
   - Mengunci tombol *Bayar* saat request dikirim sambil mempertahankan `client_uuid` yang sama (*idempotent UI*).
   - Tab pill bergaya referensi (`[ Tunai ]` `[ QRIS Statis ]` `[ Kasbon ]` `[ Split ]`).
   - Tab **Tunai:** Rekomendasi pecahan uang dalam pill putih bersih + kotak **Kembalian** beraksen *emerald* lembut.
   - Tab **QRIS Statis:** Bingkai QRIS putih bersih kontras tinggi + input opsional catatan/4-digit ref pengirim.
   - Tab **Kasbon:** Progress bar arsir *berry pink* untuk pemakaian plafon (`Terpakai / Limit`) + pemicu `<ManagerPinDialog />` jika *over-limit*.
3. **`<StockInRowPricingConfirm />` (Baris Konfirmasi Isi Kemasan & Harga Jual di Stok Masuk):**
   - **Konfirmasi Isi Kemasan & Proteksi Harga Dus:** Setiap memilih satuan kemasan (`Dus`, `Pack`, `Bal`, `Renteng`), wajib tampil input `Isi: [ 12 ] pcs` (*pre-filled* dari standar produk). Checkbox *"Jadikan standar isi kemasan baru"* default **`false`**; bila dicentang dan isinya berubah (misal `40 -> 12`), UI otomatis membuka input wajib **`Harga Jual Dus Baru`**.
   - **Panel Modal Satuan Nota -> Harga Jual:** Menampilkan `Modal Satuan Nota Ini: Rp 4.833,33` (*tanpa* menampilkan `avg_cost` historis toko kepada role `staff`) berdampingan dengan **Harga Jual**:
     - **Barang baru:** Chip saran pembulatan cepat (`[ Rp 5.000 ]`, `[ Rp 5.500 ]`) + input bebas.
     - **Barang lama/fluktuatif (Telur, Gula, Minyak):** Menarik `Harga Jual Sebelumnya` + pill aksi cepat **`[ Tetap Rp 17.500 ]`** atau **`[ Ubah Harga Jual ]`** (bebas dikonfirmasi Pegawai/Manajer/Super Admin tanpa blokir PIN; disertai *badge amber* non-blocking bila harga jual `<` modal nota).
4. **`<PartialReturnModal />`:** Memilih item & qty retur sebagian (maks `qty - qty_returned`), menandai kondisi (`Layak Jual` vs `Rusak`), menampilkan perhitungan prorata diskon & `tax_refunded` secara transparan, serta validasi PIN Manajer.
5. **`<QrisReconciliationCard />` (Dashboard Manajer):** Kartu bento perbandingan *QRIS Tercatat Sistem* vs *Mutasi Rekening Merchant* + kolom biaya MDR + pill status hijau `Cocok` atau merah `Selisih`.
6. **`<LeanStoreSettings />` (MVP Super Admin):** Form kartu bento rapi untuk profil & warna aksen toko, pengaturan teks header/footer nota + preview struk monospace 58/80mm, matriks *Switch Toggle* RBAC, upload QRIS Statis, serta konfigurasi model & API Key Vision AI. *(Custom Fields Builder & Drag-and-Drop Layout Builder masuk Fase 2).*
