# Rekomendasi Hardware Kasir & Infrastruktur Server — MyCasier

> **Versi Dokumen:** 1.4.0 (Hardened Offline-HTTPS LAN & AdGuard Home DNS Release)  
> **Konteks:** Panduan perangkat keras nota fisik, alat kasir toko kelontong/sembako, cetak ESC/POS langsung dari browser secara offline, serta perbandingan jujur infrastruktur server toko vs Cloud.  
> **Estimasi Harga:** Harga pasar Indonesia (IDR).

---

## 1. Bagaimana Browser Mencetak Nota Fisik (100% Jalan Walau Internet Mati)?

MyCasier merender protokol printer kasir **`ESC/POS` langsung di TypeScript pada browser kasir (`escposEncoder.ts`)**, bukan di server:

1. **Nol Ketergantungan Jaringan Saat Cetak & Reprint:** Begitu data struk tampil di layar, browser menyusun byte `ESC/POS` (kertas **58mm / 32 karakter** atau **80mm / 48 karakter**), perintah potong kertas (*auto-cutter*), dan sinyal pembuka laci uang otomatis (`ESC p` / `0x1B 0x70`) dalam `< 5 milidetik`.
2. **Jalur Koneksi Browser ke Printer (Wajib HTTPS):**
   - **PC / Mini-PC / Laptop / Android (Kabel USB):** Menggunakan **WebUSB API** di Chrome / Edge (`< 0.3 detik` langsung keluar kertas).
   - **Tablet Android / HP Android (Nirkabel):** Menggunakan **WebBluetooth API** di Chrome Android ke printer thermal Bluetooth.
   - **Cadangan Universal (iOS Safari / Printer LAN):** Dialog cetak browser (`@media print` khusus ukuran roll thermal) & kirim struk teks/gambar ke WhatsApp.
3. **Laci Uang Otomatis (Cash Drawer RJ11):**
   - Kabel telepon (**RJ11**) dari laci uang dicolok ke belakang **Printer Thermal**. Saat transaksi tunai dicetak, printer otomatis menendang pegas laci terbuka.

> [!IMPORTANT]
> **Mengapa iPad/iPhone Tidak Disarankan sebagai Mesin Kasir Utama Bluetooth:** Apple memblokir WebBluetooth & WebUSB di semua browser iOS. Untuk tablet/HP kasir yang mencetak langsung ke printer thermal Bluetooth/USB, gunakan **Tablet/HP Android** atau **Mini-PC/Laptop Windows/Linux**.

---

## 2. Rekomendasi Paket Hardware Meja Kasir

### Paket A — Paket Minimal (Ultra-Hemat UMKM)
| Komponen | Rekomendasi Merek & Tipe | Koneksi | Kisaran Harga | Alasan Pemilihan |
| :--- | :--- | :--- | :--- | :--- |
| **Perangkat Kasir** | Laptop yang sudah ada / Tablet Android 4GB RAM (**Samsung Galaxy Tab A9 Wi-Fi 8.7"** / **Redmi Pad SE 8.7"**) | Wi-Fi Toko | Rp 0 s/d Rp 1.650.000 | Layar pas untuk mode Tablet MyCasier, Chrome Android mendukung WebBluetooth penuh. |
| **Printer Thermal 58mm** | **VSC MP-58C / Eppos EP58 / Panda PRJ-58D** *(Model Desktop colok listrik dgn Port RJ11)* | USB + Bluetooth + RJ11 | Rp 260.000 – Rp 420.000 | Punya port **RJ11** untuk laci uang & tidak repot mengecas baterai. |
| **Barcode Scanner** | **Kassen KS-601 / Codesoft CS-1000 (2D USB)** | USB (+ OTG jika ke Tablet) | Rp 180.000 – Rp 320.000 | Mempercepat scan barang kemasan dibanding ketik manual. |
| **Laci Uang Besi** | **Kassen K-330 / VSC CD-330** (33cm, 4 sekat uang) | RJ11 ke Printer | Rp 330.000 – Rp 420.000 | Otomatis terbuka setiap cetak struk tunai. |

- **Total Paket Minimal (Tanpa beli tablet baru):** **~Rp 800.000 – Rp 1.150.000** *(atau cukup beli Printer 58mm Rp 260rb dulu untuk mulai jalan)*.

---

### Paket B — Paket Alternatif Sweet-Spot (Paling Direkomendasikan untuk Toko Ramai)
| Komponen | Rekomendasi Merek & Tipe | Koneksi | Kisaran Harga | Alasan Pemilihan |
| :--- | :--- | :--- | :--- | :--- |
| **Perangkat Kasir** | **Mini-PC Intel N100 (RAM 8GB, SSD 256GB)** + **Monitor 19"–22"** *(Bisa sekaligus merangkap Server Toko 24/7!)* | LAN + Wi-Fi + USB | Rp 2.300.000 – Rp 3.200.000 | Listrik cuma ~12–15 Watt, mendukung seluruh *keyboard shortcut* kasir (`F2–F9`) + bisa merangkap server lokal MyCasier! |
| **Printer Thermal 80mm Auto-Cutter** | **Xprinter XP-N160II / Kassen BTP-3000** *(Hemat)* atau **Epson TM-T82X** *(Kelas Heavy-Duty)* | USB + Bluetooth/LAN + RJ11 | Rp 900.000 s/d Rp 1.950.000 | Kertas **80mm** muat rincian multi-satuan & kasbon lebih lega, **Auto-Cutter** memotong struk otomatis saat antrean panjang. |
| **Scanner Duduk (Handsfree)** | **Omnidirectional Desktop Scanner (Kassen RS-720 / VSC / Zebra DS2208)** | USB Plug & Play | Rp 480.000 – Rp 1.150.000 | Kasir cukup menggeser barang di depan kaca scanner dengan dua tangan seperti minimarket modern. |
| **Laci Uang Besi Besar** | **Kassen K-410** (41cm, 5 penjepit besi) | RJ11 ke Printer | Rp 460.000 – Rp 580.000 | Penjepit uang besi awet bertahun-tahun. |

*(Opsional Pendukung Toko Sembako: **Timbangan Digital Meja 30kg Camry/Nankai** ~Rp 400rb untuk barang curah `kg`, serta **UPS 650VA–1200VA** ~Rp 550rb untuk komputer & printer kasir).*

---

## 3. Strategi Infrastruktur Server (Rekomendasi Utama vs Alternatif Cloud)

Pada semua skema di bawah ini, **PC/Laptop pribadi kamu sebagai Super Admin 100% bebas dimatikan**, dan aplikasi tidak membutuhkan Redis (cukup PostgreSQL 17 + Laravel + Rust Sidecar ringan `~20 MB RAM`).

### Opsi Utama (Paling Direkomendasikan) — Mini-Server 6W di Router Wi-Fi Toko + HTTPS LAN + Cloudflare Tunnel (`Rp 0 / Bulan`)
*Solusi paling aman untuk MVP: tanpa biaya langganan bulanan, tanpa syarat kartu kredit, Manajer & Super Admin bisa akses 24 jam dari luar toko, DAN **kasir tetap 100% hidup & bisa cetak struk walau internet ISP toko mati total!***

| Komponen | Spesifikasi & Peran | Estimasi Biaya | Cara Kerja |
| :--- | :--- | :--- | :--- |
| **Mini-Server 24/7** | **Thin Client Bekas Grade A (Dell Wyse 5070 / HP t630 / Lenovo Tiny, RAM 4–8GB, SSD 128GB)** *(atau digabung langsung di Mini-PC N100 Kasir Paket B)* | **Rp 550.000 – Rp 950.000** *(sekali beli, Rp 0/bln)* | Konsumsi daya hanya **6–10 Watt** (~Rp 12rb listrik/bulan), dicolok LAN tepat di sebelah Router Wi-Fi toko. |
| **Mini UPS DC 12V** | **Marsriva KP3 / Shanqiu Mini UPS DC** untuk Router Wi-Fi + Mini-Server | **Rp 185.000 – Rp 280.000** *(sekali beli)* | Menjaga Wi-Fi lokal toko & Mini-Server tetap hidup **3–5 jam** otomatis saat PLN mati lampu. |
| **Domain + Cloudflare Tunnel** | Domain `.my.id` (~Rp 20rb/tahun) + **Cloudflare Free Plan + `cloudflared`** | **Rp 0 / bulan** | Menembus Wi-Fi biasa (IndiHome/Biznet/4G) tanpa IP Public statis agar Manajer & Super Admin bisa akses `https://kasir.toko.my.id` 24 jam dari mana saja. |
| **HTTPS Lokal Anti-Internet-Mati** | **Caddy v2 (Cloudflare DNS-01 TLS) + AdGuard Home di Mini-Server** | **Rp 0 (Bawaan Software)** | AdGuard Home di Mini-Server me-rewrite `kasir.toko.my.id` ke IP LAN Mini-Server (mengatasi router IndiHome/ZTE yang tidak bisa custom DNS). **Saat internet ISP putus, login, kamera, WebUSB, & WebBluetooth tetap jalan 100%!** |
| **Backup Cloud Luar** | **Cloudflare R2 Free (10 GB) / Google Drive (15 GB)** via `rclone` | **Rp 0 / bulan** | Backup harian terenkripsi otomatis ke Cloud gratis agar data 100% selamat jika hardware di toko rusak. |

> [!IMPORTANT]
> **Panduan Setup Jaringan Toko (Anti Bentrok Ubuntu, Router ZTE/IndiHome, & Isolasi Wi-Fi Pengunjung):**
> 1. **Bebaskan Port 53 Ubuntu 24.04:** Pada Mini-Server Ubuntu, matikan `DNSStubListener=no` di `systemd-resolved` lewat skrip `setup-ubuntu-dns.sh` sebelum menjalankan AdGuard Home agar port `53` tidak bentrok.
> 2. **Pisahkan SSID Kasir + Pakai DNS Statis (Agar Wi-Fi Tamu Tidak Mati Saat Mini-Server Diservis):**
>    - Jika seluruh DHCP router diarahkan ke Mini-Server, maka saat Mini-Server mati seluruh pengguna Wi-Fi toko (termasuk tamu/keluarga) ikut kehilangan koneksi DNS internet.
>    - **Cara Paling Aman:** Aktifkan SSID ke-2 khusus operasional (misal `MyCasier_POS`, fitur Multi-SSID gratis di semua ONT IndiHome/ZTE), biarkan DHCP router standar agar `WiFi_Pengunjung` tetap mandiri, lalu set **DNS Statis (`DNS 1 = IP Mini-Server`, kosongkan DNS 2)** langsung di pengaturan Wi-Fi PC/Tablet/HP Kasir!
>    - *(Alternatif jika jaringan Wi-Fi 100% khusus kasir dan router ZTE mengunci kolom DNS DHCP: matikan DHCP Server di router ZTE lalu nyalakan **DHCP Server di AdGuard Home**).*
> 3. **Matikan *Private DNS* & *Secure DNS*:** Di Android buka *Pengaturan -> Jaringan & Internet -> **DNS Pribadi (Private DNS) = MATI (Off)***, dan di Chrome kasir matikan ***Use Secure DNS (Off)***. Jika dibiarkan menyala, Android/Chrome akan mem-bypass AdGuard Home lokal ke internet sehingga gagal dibuka waktu ISP gangguan.

---

### Opsi Alternatif Cloud — Cloud Gratis (Oracle Always-Free) vs VPS Murah Non-Reclaim
*Hanya dipilih jika klien menolak menaruh Mini-Server yang menyala 24 jam bersama Wi-Fi di toko (misal seluruh listrik & router Wi-Fi toko dicabut setiap malam).*

> [!WARNING]
> **Dua Risiko Penting Jika Memakai Oracle Cloud "Always Free" pada MVP 1 Toko:**
> 1. **Kebijakan *Idle Instance Reclamation* Oracle:** Oracle dapat menghentikan/mengambil kembali VM Always-Free apabila rata-rata pemakaian CPU/jaringan berada di bawah `20%` selama 7 hari berturut-turut—dan beban 1 toko ritel hampir pasti tampak *idle* bagi Oracle.
> 2. **Ketergantungan Internet Penuh di MVP:** Karena fitur *PWA Offline Transaction Queue* baru dijadwalkan pada Fase 2, jika server ditaruh di Cloud (bukan di LAN toko) maka **saat internet Wi-Fi/hotspot di toko mati, kasir tidak dapat bertransaksi**.

Oleh sebab itu, pedoman pemilihan server untuk klien adalah:
1. **Punya Wi-Fi di Toko -> Pilih Opsi Utama (Mini-Server 6W + Caddy Split-DNS + Cloudflare Tunnel):** `Rp 0/bulan`, bebas risiko server dimatikan sepihak, dan tahan gangguan internet ISP.
2. **Wajib 100% Cloud Murni (Semua Listrik Toko Dicabut Malam) & Untuk Produksi Serius -> Gunakan VPS Murah Non-Reclaim (~Rp 55.000 – Rp 95.000/bulan):** Misal **Hetzner Singapore / Biznet Gio NEO Lite / IDCloudHost** (2 vCPU, 2–4 GB RAM) + siapkan backup hotspot HP di meja kasir. *(Oracle Always-Free tetap bisa dipakai untuk tahap demo/uji coba awal Rp 0/bulan dengan backup harian ke Cloudflare R2).*

---

### Estimasi Biaya API Vision AI (`gemini-3.8-flash` / `gemini-3.5-flash-lite`)
- Model default yang direkomendasikan adalah **`gemini-3.8-flash`** (akurasi tinggi untuk nota tulis tangan rumit) atau **`gemini-3.5-flash-lite`** (sangat cepat & ultra-hemat untuk nota cetak/jelas). Nama model dan API Key dapat diganti kapan saja lewat form Pengaturan Super Admin.
- Dengan kompresi gambar `.webp` di Rust Sidecar, biaya ekstraksi **300 lembar nota supplier per bulan** hanya berkisar **Rp 2.000 – Rp 8.000 per bulan**.
