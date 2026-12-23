# Logika Ekonomi & Perhitungan Kasir — MyCasier

> Ringkasan rumus bisnis yang dipakai (atau sebaiknya dipakai) aplikasi MyCasier.
> Disusun dari `prd.md`, `rules.md`, dan `schema.md` versi 2026-12-23, ditambah beberapa saran yang **belum** ada di dokumen (ditandai **[SARAN]**).
> Semua angka contoh dalam Rupiah.

---

## 1. Istilah Dasar

| Istilah | Arti singkat | Rumus |
| :--- | :--- | :--- |
| **Omzet** | Total uang penjualan barang (belum dikurangi modal). | `Σ harga jual × qty − diskon` |
| **HPP** (Harga Pokok Penjualan / COGS) | Modal dari barang yang **sudah terjual**. | `Σ qty terjual × modal per satuan saat terjual` |
| **Laba Kotor** | Untung dari jualan barang saja. | `Omzet Bersih − HPP` |
| **Laba Bersih** | Untung setelah semua biaya toko. | `Laba Kotor + Pemasukan Lain − Biaya Operasional − Kerugian Stok` |
| **Margin** | Persentase untung **dari harga jual**. | `(Harga Jual − Modal) / Harga Jual` |
| **Markup** | Persentase untung **dari modal**. | `(Harga Jual − Modal) / Modal` |
| **Piutang (Kasbon)** | Uang pelanggan yang belum dibayar. Sudah dihitung omzet, tapi belum jadi uang. | `Σ sisa kasbon` |
| **Nilai Persediaan** | Nilai modal barang yang masih ada di toko. | `Σ stok × avg_cost` |
| **Akrual vs Kas** | Akrual = untung "di atas kertas" (termasuk kasbon). Kas = uang yang benar-benar masuk laci/rekening. | — |

> Margin dan markup sering tertukar. Markup 20% **bukan** margin 20%. Lihat §5.

---

## 2. Satuan Dasar & Konversi Kemasan

Stok selalu disimpan dalam **satuan dasar terkecil**: `pcs` untuk barang kemasan, `kg` untuk barang curah.

```
base_qty = qty × conversion_factor
```

| Produk | Satuan | `conversion_factor` | Arti |
| :--- | :--- | ---: | :--- |
| Indomie | pcs | 1 | satuan dasar |
| Indomie | pack | 10 | 1 pack = 10 pcs |
| Indomie | dus | 40 | 1 dus = 40 pcs |
| Beras | kg | 1 | satuan dasar |
| Beras | ons | 0,1 | 1 ons = 0,1 kg |
| Beras | karung 25kg | 25 | 1 karung = 25 kg |

**Aturan penting (`rules.md` §1.7):**
- Isi kemasan **tidak boleh dipatok global**. Dus dari supplier A bisa isi 40, dari supplier B isi 24.
- Setiap stok masuk wajib **konfirmasi isi per kemasan** untuk nota itu.
- `save_conversion_as_default` default `FALSE`. Kalau dicentang dan isinya berubah, **harga jual kemasan itu wajib dikonfirmasi ulang**. Kalau tidak, dus isi 12 bisa terjual dengan harga dus isi 40.

Presisi: kuantitas dan faktor konversi pakai `NUMERIC(14,4)`, jadi 4 angka di belakang koma (`0,2500 kg`).

---

## 3. Modal per Satuan dari Nota Supplier

Saat barang datang, modal per satuan dasar dari nota itu:

```
subtotal_baris   = (qty_nota × harga_beli_per_kemasan) − diskon_baris
base_qty_added   = qty_nota × isi_per_kemasan
net_base_buy_cost = subtotal_baris / base_qty_added
```

**Contoh:** beli 1 dus Rp58.000, isi 12 pcs.
`net_base_buy_cost = 58.000 / 12 = Rp4.833,3333 / pcs`

Modal per satuan disimpan **4 desimal** (`NUMERIC(15,4)`). Kalau dibulatkan ke 2 desimal, selisih kecil numpuk di ribuan transaksi.

> **[SARAN] Landed cost belum ada di skema.** Kalau nota supplier punya **diskon nota keseluruhan** atau **ongkos kirim**, biaya itu harus dibagi ke tiap baris (prorata nilai baris). Kalau tidak dibagi, modal jadi terlalu tinggi (karena diskon diabaikan) atau terlalu rendah (karena ongkir diabaikan). Usul: tambah `header_discount` dan `shipping_cost` di `stock_receipts`, lalu:
> ```
> porsi_baris        = subtotal_baris / Σ subtotal_semua_baris
> subtotal_landed    = subtotal_baris − (header_discount × porsi_baris) + (shipping_cost × porsi_baris)
> net_base_buy_cost  = subtotal_landed / base_qty_added
> ```

---

## 4. HPP Moving Average (Rata-Rata Tertimbang)

Setiap stok masuk di-*commit*, modal rata-rata produk dihitung ulang (`rules.md` §1.2, `prd.md` §5.1).

```
JIKA stok_lama <= 0:
    avg_cost_baru = net_base_buy_cost
SELAIN ITU:
    avg_cost_baru = (stok_lama × avg_cost_lama + base_qty_added × net_base_buy_cost)
                    / (stok_lama + base_qty_added)
```

**Contoh (Indomie):**
- Stok lama 20 pcs, `avg_cost` Rp2.800 → nilai Rp56.000
- Masuk 2 dus (80 pcs), Rp120.000/dus → modal Rp3.000/pcs → nilai Rp240.000
- `avg_cost_baru = (56.000 + 240.000) / (20 + 80) = Rp2.960 / pcs`

**Kenapa moving average, bukan FIFO?** Lebih sederhana buat toko kelontong. Barang yang sama dari nota berbeda dicampur di rak, jadi tidak mungkin dilacak per batch.

**Kenapa kalau stok ≤ 0 langsung pakai modal nota baru?** Biar tidak ada pembagian dengan nol atau nilai negatif. Konsekuensinya, barang yang sempat terjual waktu stok minus tetap memakai modal lama di snapshot-nya.

**Retur barang bagus dan void** juga menghitung ulang `avg_cost` dengan rumus yang sama. Yang dipakai sebagai "harga masuk" adalah `base_unit_cost_snapshot` dari struk asal.

---

## 5. Menentukan Harga Jual

### 5.1 Markup vs Margin

```
Harga dari target markup  = Modal × (1 + markup)
Harga dari target margin  = Modal / (1 − margin)
```

**Contoh, modal Rp4.833,33/pcs:**

| Target | Rumus | Hasil | Dibulatkan ke atas Rp100 |
| :--- | :--- | ---: | ---: |
| Markup 15% | 4.833,33 × 1,15 | 5.558,33 | **5.600** |
| Margin 15% | 4.833,33 / 0,85 | 5.686,27 | **5.700** |

Margin nyata di Rp5.700 = `(5.700 − 4.833,33) / 5.700 = 15,2%`.

> **[SARAN]** Di form harga jual, tampilkan **margin %** di samping harga, bukan markup, karena laporan laba juga memakai margin dari omzet. Beri peringatan *non-blocking* (sudah diatur `rules.md` §1.7) kalau harga jual < modal.

### 5.2 Pembulatan Harga Jual

Harga jual sebaiknya dibulatkan **ke atas** ke kelipatan yang enak dibayar tunai (Rp100 atau Rp500). Contoh: Rp5.686 jadi Rp5.700. Aturan kelipatannya diatur di setting "saran pembulatan harga jual".

### 5.3 Harga Kemasan (Dus/Pack) yang Masuk Akal

Harga per pcs dari harga dus harus ada **di antara modal dan harga ecer**:

```
modal_per_pcs  <=  harga_dus / isi_dus  <=  harga_ecer_pcs
```

**Contoh:** ecer Rp5.700/pcs, isi 12.
- Tanpa diskon kemasan: 12 × 5.700 = Rp68.400
- Diskon kemasan, misal Rp65.000 → per pcs Rp5.416,67. Masih di atas modal Rp4.833,33, jadi aman.

> **[SARAN]** Validasi otomatis: tampilkan peringatan kalau `harga_dus / isi < modal` (rugi) atau `> harga_ecer` (pelanggan rugi beli dus).

### 5.4 Barang Curah & Kalkulator Terbalik

- Jual per berat: `harga = qty_kg × harga_per_kg`. Contoh: 0,5 kg × Rp15.000 = Rp7.500.
- Pembeli minta "beras Rp10.000": `qty = 10.000 / 15.000 = 0,6667 kg`.
  Harga ditetapkan **tepat Rp10.000** sesuai permintaan, bukan 0,6667 × 15.000 = Rp10.000,50. Stok yang dipotong 0,6667 kg. Selisih Rp0,50 diabaikan.

---

## 6. Snapshot HPP Saat Terjual & Zero-Cost Guard

Saat checkout, modal **dibekukan** di setiap baris struk (`rules.md` §1.2):

```
base_unit_cost_snapshot = modal per satuan dasar saat detik itu
line_cogs_snapshot      = ROUND(base_qty_deducted × base_unit_cost_snapshot, 2)
total_cogs_snapshot     = Σ line_cogs_snapshot   (di header transaksi)
```

**Contoh:** jual 1 pack (10 pcs) seharga Rp33.500, `avg_cost` Rp2.960.
- HPP baris = 10 × 2.960 = Rp29.600
- Laba kotor baris = 33.500 − 29.600 = **Rp3.900**. Angka ini tidak berubah walaupun bulan depan harga beli naik.

**Zero-Cost Guard (anti laba palsu):**
1. `avg_cost > 0` → pakai itu (`verified`)
2. kalau 0, `last_buy_cost > 0` → pakai itu (`fallback_last_buy`)
3. kalau dua-duanya 0 → **tolak jual**. Kalau kebijakan darurat aktif, tandai `unverified_zero` dan pisahkan dari laba terverifikasi.

Tanpa guard ini, produk baru yang belum diinput modalnya akan tercatat laba 100%.

---

## 7. Perhitungan Satu Transaksi Kasir

```
line_total     = (qty × harga_jual_satuan) − diskon_item
subtotal       = Σ line_total
grand_total    = subtotal − diskon_nota + pajak + pembulatan
kembalian      = uang_diterima − bagian_tunai
```

**Contoh (pajak nonaktif, yang umum di warung):**
- Subtotal Rp47.350
- Pembulatan tunai ke Rp100 terdekat: +Rp50
- `grand_total` = Rp47.400
- Bayar Rp50.000 → kembali Rp2.600

Omzet yang diakui = `grand_total − pajak`. Jadi pembulatan ikut masuk omzet.

> Tentukan satu kebijakan pembulatan: ke bawah (lebih ramah pembeli) atau terdekat. Simpan di `rounding_amount` supaya laci tetap cocok.

---

## 8. Pembayaran Campuran & Kasbon (Akrual vs Kas)

`grand_total = paid_cash + paid_qris + debt_amount`

**Contoh (`rules.md`):** belanja Rp50.000, bayar tunai Rp20.000, kasbon Rp30.000.

| Dampak | Nilai |
| :--- | ---: |
| Omzet diakui (laba/rugi) | Rp50.000 |
| HPP diakui | penuh |
| Uang masuk laci | Rp20.000 |
| Piutang pelanggan bertambah | Rp30.000 |

Minggu depan dilunasi tunai Rp30.000:
- Piutang berkurang Rp30.000, laci bertambah Rp30.000
- Omzet **tidak** bertambah lagi. Kalau ditambah, jadi hitung dobel.

**Aturan kasbon:**
- `sisa_limit = credit_limit − current_debt_balance`
- Belanja kasbon di atas `sisa_limit` butuh PIN Manajer.

> **[SARAN] Umur piutang (aging).** Tampilkan kasbon per kelompok umur: 0–30 hari, 31–60 hari, >60 hari. Kasbon >60 hari besar kemungkinan macet. Pertimbangkan dicatat sebagai beban "piutang tak tertagih" kalau sudah dianggap hilang.

---

## 9. Rekonsiliasi Laci Shift

```
expected_closing_cash =
    modal_awal_laci
  + Σ paid_cash        (transaksi completed di shift ini)
  + Σ cicilan kasbon tunai di shift ini
  − Σ refund_cash      (retur di shift ini)
  + Σ kas masuk laci   (cash_in)
  − Σ kas keluar laci  (cash_out)

selisih = uang_fisik_dihitung − expected_closing_cash
```

**Contoh:**
`300.000 + 1.250.000 + 100.000 − 20.000 + 50.000 − 20.000 = Rp1.660.000`
Dihitung fisik Rp1.655.000 → selisih **−Rp5.000** (kurang).

QRIS **tidak** masuk rumus laci. QRIS dicocokkan terpisah (§12).

---

## 10. Void vs Retur

| | Void | Retur |
| :--- | :--- | :--- |
| Kapan | Selama shift asal masih `open` (boleh lewat tengah malam) | Setelah shift tutup, atau retur sebagian |
| Efek laporan | Transaksi hilang dari laporan (status `voided`) | Dicatat sebagai pengurang di tanggal `returned_at` |
| Laporan bulan lalu | Tidak terpengaruh (masih di shift yang sama) | **Tidak berubah**, karena retur masuk periode berjalan |
| Otorisasi | PIN `pos.void_approve` | PIN `pos.return_approve` |

### 10.1 Rumus Prorata Refund (`rules.md` §1.5)

Kalau struk punya diskon nota atau pajak, refund harus dibagi proporsional:

```
line_ratio            = qty_retur / qty_beli
gross_return_share    = line_total × line_ratio
weight                = gross_return_share / subtotal_struk
net_revenue_refund    = ROUND(gross_return_share − diskon_nota × weight, 2)
tax_refunded_line     = ROUND(pajak_struk × weight, 2)
refund_line_total     = net_revenue_refund + tax_refunded_line
```

**Contoh:**
- Struk: A 3 pcs × Rp20.000 = Rp60.000; B = Rp40.000; subtotal Rp100.000; diskon nota Rp10.000; pajak 0; total Rp90.000.
- Retur 1 pcs A:
  - `line_ratio = 1/3`, `gross_share = 20.000`, `weight = 0,2`
  - `refund = 20.000 − 10.000 × 0,2 = Rp18.000` (bukan Rp20.000)
- Kalau HPP snapshot A Rp15.000/pcs → HPP dibalik Rp15.000.

**Batas:** total refund satu struk **tidak boleh** melebihi `grand_total`. Retur terakhir menyerap sisa selisih pembulatan.

### 10.2 Barang Retur: Bagus vs Rusak

- **HPP dibalik untuk semua barang retur.**
- **Bagus (`good_restock`):** stok kembali, `avg_cost` dihitung ulang (§4).
- **Rusak (`damaged_writeoff`):** stok masuk lalu langsung dihapus (`damage_out`). Nilainya masuk **Kerugian Stok tepat 1 kali**.

---

## 11. Kerugian Stok & Opname

```
Nilai Kerugian = Σ |qty_keluar| × unit_cost
   (untuk mutasi damage_out dan opname_adjust negatif)
```

**Contoh:** 2 pcs rusak, modal Rp4.833,33 → kerugian **Rp9.666,67**.

Selisih opname = `stok_fisik − stok_sistem`. Kalau negatif, masuk kerugian dengan nilai `avg_cost`.

> **[SARAN]** Pemakaian sendiri oleh pemilik (ambil barang buat rumah) jangan dicatat sebagai penjualan atau kerugian. Catat sebagai **prive** dengan nilai modal, supaya laba bersih toko tidak terlihat turun karena barang yang dipakai sendiri. Jenis mutasi ini belum ada di skema.

---

## 12. QRIS Statis: Rekonsiliasi & Biaya MDR

```
expected_net_qris = Σ paid_qris (completed) + Σ cicilan via QRIS − Σ refund via QRIS
difference        = (dana_masuk_rekening + biaya_MDR) − expected_net_qris
```

Kalau `difference` negatif, ada kemungkinan kasir klik "QRIS diterima" padahal uangnya tidak masuk.

**Tarif MDR terbaru (berlaku sejak 1 Oktober 2026, menurut berita, cek ulang ke bank):**

| Kategori merchant | 0% sampai | Di atas batas |
| :--- | ---: | ---: |
| Usaha Mikro (UMI) | Rp500.000 per transaksi | 0,3% |
| Kecil / Menengah / Besar | Rp100.000 per transaksi | 0,7% |

Biaya MDR ditanggung toko dan **tidak boleh** dibebankan ke pembeli. Catat sebagai **biaya operasional**, jangan dikurangkan dari omzet. Hati-hati jangan sampai dicatat dua kali, di rekonsiliasi dan juga di `financial_entries`.

---

## 13. Laporan Laba Rugi (Rumus Resmi `schema.md` §5)

```
Omzet Kotor        = Σ (grand_total − tax)            transaksi completed periode ini
Retur              = Σ (total_refund − tax_refunded)  retur dengan returned_at periode ini
Omzet Bersih       = Omzet Kotor − Retur
HPP Bersih         = Σ total_cogs_snapshot − Σ total_cogs_reversed
Laba Kotor         = Omzet Bersih − HPP Bersih
Laba Bersih        = Laba Kotor + Pemasukan Lain − Biaya Operasional − Kerugian Stok
```

**Contoh satu bulan:**

| Pos | Rp |
| :--- | ---: |
| Omzet Kotor | 45.000.000 |
| − Retur | 300.000 |
| **Omzet Bersih** | **44.700.000** |
| HPP (38.000.000 − 250.000 dibalik retur) | 37.750.000 |
| **Laba Kotor** (margin 15,5%) | **6.950.000** |
| + Pemasukan lain (jual kardus) | 100.000 |
| − Biaya operasional (listrik 400rb, gaji 1,8jt, plastik 300rb) | 2.500.000 |
| − Kerugian stok | 150.000 |
| **Laba Bersih** | **4.400.000** |

### Kenapa Laba ≠ Uang di Tangan

Laba Rp4,4 juta belum tentu jadi uang Rp4,4 juta, karena:
- Kasbon baru Rp3 juta − pelunasan Rp1,8 juta = **piutang naik Rp1,2 juta** (uang nyangkut).
- Uang dipakai kulakan stok baru. Stoknya naik, tapi kas turun.

Makanya dashboard memisahkan **Laba (akrual)** dan **Arus Kas Riil** (tunai + QRIS + pelunasan kasbon).

---

## 14. Metrik Tambahan untuk Mengatur Toko **[SARAN]**

| Metrik | Rumus | Contoh | Gunanya |
| :--- | :--- | :--- | :--- |
| Margin per produk | `(harga − avg_cost) / harga` | 15,2% | Cari produk yang terlalu tipis untungnya |
| Kontribusi laba produk | `Σ (line_total − line_cogs)` per produk | — | Produk paling menyumbang laba, bukan cuma paling laku |
| Nilai persediaan | `Σ stok × avg_cost` | Rp25 jt | Modal yang tertahan di rak |
| Perputaran stok | `HPP periode / rata-rata nilai persediaan` | 37,75 / 25 = 1,51× per bulan | Makin tinggi makin sehat |
| Umur stok (hari) | `30 / perputaran` | ±20 hari | Berapa lama stok habis |
| Stok mati | produk tanpa penjualan > 60 hari | — | Kandidat diskon atau stop kulakan |
| Titik impas (BEP) | `biaya tetap bulanan / margin kotor %` | 2,5 jt / 15,5% = Rp16,1 jt omzet | Omzet minimal supaya tidak rugi |
| Rasio piutang | `piutang / omzet bulanan` | — | Kasbon terlalu besar dibanding jualan |
| Selisih laci rata-rata | `Σ selisih / jumlah shift` per kasir | — | Deteksi kasir yang sering tekor |

---

## 15. Celah Ekonomi yang Belum Ada di Dokumen

1. **Landed cost:** diskon nota dan ongkir supplier belum dibagi ke modal per baris (§3).
2. **Hutang ke supplier (beli tempo/konsinyasi):** toko kelontong sering bayar supplier mundur 1–2 minggu. Sekarang belum ada tabel hutang dagang dan jatuh temponya, jadi arus kas keluar tidak tercatat.
3. **Prive / pemakaian sendiri:** belum ada jenis mutasi (§11).
4. **Piutang macet:** belum ada aturan kapan kasbon dihapus sebagai beban (§8).
5. **Harga grosir bertingkat** masih Fase 2. Kalau toko sudah jual grosir, rumus §5.3 perlu diperluas per tier.
6. Minor: `status.md` poin 2 masih menulis "DHCP DNS diarahkan ke Mini-Server", padahal rekomendasi utama di `architecture.md`/`hardware.md` sekarang SSID kasir + DNS statis.
