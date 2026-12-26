# Panduan Pengelolaan Home Server ASUS (Ubuntu 24.04) — MyCasier & Multi-App

Panduan ringkas operasional harian untuk **ASUS VivoBook E410MA (Ubuntu 24.04, 4 GB RAM, NVMe 468 GB, Wi-Fi Only)** yang berjalan 24/7 sebagai server produksi **MyCasier** sekaligus Home Server untuk proyek web lainnya.

---

## 1. Informasi Server & Akses Utama

| Item | Nilai / Perintah |
| :--- | :--- |
| **Perangkat Server** | ASUS VivoBook E410MA (`achwan`, Ubuntu 24.04 LTS, Headless `multi-user.target`) |
| **URL Publik MyCasier (HTTPS)** | `https://mycasier.tail01e2f6.ts.net` *(via Tailscale Funnel)* |
| **IP Statis Wi-Fi Rumah (LAN)** | `192.168.1.200` *(interface `wlo1`, SSID `AL HAKIM`, Power Save OFF)* |
| **IP Privat Tailscale (Remote)** | `100.83.15.125` *(hostname Tailscale: `mycasier`)* |
| **Folder Aplikasi MyCasier** | `/var/www/mycasier` (`web/` Laravel 12 + `rust-engine/` Axum `:8081`) |
| **Konfigurasi Caddy Modular** | `/etc/caddy/Caddyfile` → `import /etc/caddy/sites/*.caddy` |
| **Auto-Backup PG17 Harian** | `/var/backups/mycasier/` *(otomatis tiap **03:00 WIB**, simpan 14 hari)* |

### Cara Remote SSH dari Laptop Harian (Nitro Windows)
- **Saat di Wi-Fi rumah:**
  ```powershell
  ssh achwan@192.168.1.200
  ```
- **Saat di luar rumah (toko/kafe/kampus):**
  Install Tailscale di Nitro / HP lalu login dengan akun yang sama, kemudian:
  ```bash
  ssh achwan@100.83.15.125
  ```

### Cek Kredensial Awal Super Admin (Jika Lupa)
*(Password produksi tidak disimpan di file panduan ini demi keamanan jika repo di-push ke GitHub.)*
```bash
ssh achwan@192.168.1.200 "grep -E '^ADMIN_' /var/www/mycasier/web/.env"
```

---

## 2. Kondisi Fisik Laptop Server & Mode Layar

- **Layar menampilkan logo ASUS/Ubuntu atau gelap:** **Normal 100%.** GUI Cinnamon memang dimatikan (`multi-user.target`) untuk menghemat **~1,7 GB RAM** bagi MyCasier & proyek lain.
- **Melihat tampilan teks server langsung di layar ASUS:** Tekan **`Ctrl + Alt + F2`** (atau `F3`).
- **Tutup layar laptop:** Aman ditutup 24/7 (`HandleLidSwitch=ignore` & `sleep/suspend` sudah dinonaktifkan). Saat tutup layar ditutup, lampu layar mati (hemat listrik & layar awet) sementara server tetap menyala penuh.
- **Batas cas baterai:** Dibatasi otomatis di **80%** lewat `asus-battery-limit.service` agar baterai tidak cepat gembung walau dicolok charger 24/7.
- **Menyalakan kembali desktop Cinnamon (opsional):**
  ```bash
  # Nyalakan sementara (kembali headless saat reboot):
  sudo systemctl start lightdm

  # Kembali ke mode server hemat RAM:
  sudo systemctl stop lightdm

  # Permanen pakai desktop GUI setiap boot:
  sudo systemctl set-default graphical.target && sudo systemctl start lightdm
  ```
- **Jika laptop mati / mati lampu:** Cukup tekan tombol power ASUS 1x (tanpa perlu login). Dalam ~30–45 detik, Wi-Fi `AL HAKIM`, PostgreSQL 17, PHP 8.3-FPM, Caddy, Rust Sidecar, Tailscale + Funnel, UFW, dan auto-backup otomatis hidup kembali sendiri.

### Pindah Lokasi / Ganti Wi-Fi
Pengaturan IP statis `192.168.1.200` hanya terikat pada profil Wi-Fi `AL HAKIM`, sehingga aman saat pindah ke Wi-Fi lain.
1. Di layar ASUS, tekan **`Ctrl + Alt + F2`** lalu login `achwan` + password.
2. Sambungkan ke Wi-Fi baru (pilih salah satu):
   ```bash
   # Opsi 1 (paling mudah, menu interaktif pakai tombol panah):
   sudo nmtui
   # -> pilih "Activate a connection" -> pilih Wi-Fi baru -> masukkan password

   # Opsi 2 (1 baris perintah):
   sudo nmcli dev wifi connect "NAMA_WIFI_BARU" password "PASSWORD_WIFI"
   ```
3. Setelah tersambung (~10 detik), `https://mycasier.tail01e2f6.ts.net` langsung online kembali otomatis. Untuk SSH dari Wi-Fi baru, gunakan IP Tailscale (`ssh achwan@100.83.15.125`).

---

## 3. Alur Update Kode MyCasier (Dari Nitro ke Server ASUS)

Pengembangan/coding tetap dilakukan di **Nitro (Windows)**. Server ASUS tidak akan berubah sampai kamu melakukan deploy.

### Langkah 1 — Build Aset Frontend di Nitro *(jika ada perubahan React/TS/CSS)*
```powershell
cd d:\MEEE\RANDOM\MyCasier
npm --prefix web run build
```

### Langkah 2 — Kirim Kode & Hasil Build ke ASUS
Jalankan di PowerShell **Nitro**:
```powershell
cd d:\MEEE\RANDOM\MyCasier
git archive --format=tar -o $env:TEMP\mycasier-src.tar HEAD
tar -czf $env:TEMP\mycasier-build.tar.gz -C web/public build
scp $env:TEMP\mycasier-src.tar $env:TEMP\mycasier-build.tar.gz achwan@192.168.1.200:/tmp/
```
*(Cara ini **tidak pernah menimpa** file `.env` maupun folder `storage/` di server.)*

### Langkah 3 — Terapkan Update di ASUS
```bash
ssh achwan@192.168.1.200
```
Lalu jalankan di ASUS:
```bash
tar -xf /tmp/mycasier-src.tar -C /var/www/mycasier
tar -xzf /tmp/mycasier-build.tar.gz -C /var/www/mycasier/web/public
rm -f /tmp/mycasier-src.tar /tmp/mycasier-build.tar.gz

cd /var/www/mycasier/web
composer install --no-dev --optimize-autoloader --no-interaction
php artisan migrate --force
php artisan optimize
```

### Langkah 4 — Rebuild Rust Sidecar *(HANYA jika ada ubahan di folder `rust-engine/`)*
```bash
cd /var/www/mycasier/rust-engine
CARGO_BUILD_JOBS=1 cargo build --release
sudo systemctl restart mycasier-rust
```
*(Selalu gunakan `CARGO_BUILD_JOBS=1` agar RAM 4 GB tetap aman saat kompilasi.)*

---

## 4. Menambah Proyek Web Baru di Server ASUS (Multi-App)

Server ASUS sudah disiapkan modular dengan sisa ruang lega (**~2,8 GB RAM bebas**, **~419 GB NVMe**).

### A. Simpan Kode di `/var/www/<nama-proyek>`
```bash
sudo mkdir -p /var/www/proyek-baru
sudo chown -R achwan:www-data /var/www/proyek-baru
```

### B. Buat Database Baru di PostgreSQL 17 *(Jika Butuh DB)*
Tidak perlu install database baru — gunakan PostgreSQL 17 yang sudah berjalan:
```bash
sudo -u postgres psql -c "CREATE ROLE proyek_baru LOGIN PASSWORD 'PasswordKuat123!';"
sudo -u postgres createdb -O proyek_baru proyek_baru
```

### C. Jalankan Backend (Node.js / Python / Go / Rust) via `systemd`
Gunakan port lokal yang belum dipakai (misal `127.0.0.1:3000` atau `127.0.0.1:8000`) dan selalu pasang **`MemoryMax=512M`** agar tidak menjatuhkan MyCasier jika terjadi *memory leak*.

Contoh `/etc/systemd/system/proyek-baru.service`:
```ini
[Unit]
Description=Proyek Baru App
After=network-online.target postgresql.service

[Service]
Type=simple
User=achwan
WorkingDirectory=/var/www/proyek-baru
ExecStart=/usr/bin/node /var/www/proyek-baru/server.js
Restart=always
RestartSec=3
MemoryMax=512M

[Install]
WantedBy=multi-user.target
```
Aktifkan service:
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now proyek-baru
```

### D. Ekspos Proyek Baru ke Internet

#### Opsi 1 — Masih Pakai Tailscale Funnel Gratis *(Tanpa Domain)*
Tailscale Funnel mendukung hingga **3 port HTTPS publik** (`443`, `8443`, `10000`). Karena `443` dipakai MyCasier, arahkan proyek ke-2 ke port `8443`:
```bash
sudo tailscale funnel --bg --https=8443 3000
```
Proyek ke-2 langsung online HTTPS di: `https://mycasier.tail01e2f6.ts.net:8443`

#### Opsi 2 — Upgrade ke Domain Sendiri (`.my.id`) + Cloudflare Tunnel *(Subdomain Tak Terbatas, Rp 0/bulan)*
Setelah punya domain (misal `namamu.my.id`) dan akun Cloudflare Free:
1. Pasang `cloudflared` di ASUS dan buat Tunnel di Cloudflare Zero Trust Dashboard.
2. Ubah `/etc/caddy/sites/mycasier.caddy` dari `:80` menjadi `http://kasir.namamu.my.id`.
3. Tambahkan `/etc/caddy/sites/proyek-baru.caddy`:
   ```caddyfile
   http://app2.namamu.my.id {
       reverse_proxy 127.0.0.1:3000
   }
   ```
4. Reload Caddy:
   ```bash
   sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
   ```
5. Di Cloudflare Dashboard, arahkan `kasir.namamu.my.id` dan `app2.namamu.my.id` ke `http://127.0.0.1:80`.

*(Tailscale tetap dibiarkan aktif khusus untuk remote SSH dari mana saja.)*

---

## 5. Monitoring, Backup & Restore Database

### Cek Kesehatan Semua Service & RAM
```bash
for s in postgresql php8.3-fpm caddy mycasier-rust tailscaled ufw asus-battery-limit; do
  printf "%-20s : %s\n" "$s" "$(systemctl is-active $s)"
done
free -h && df -h /
```

### Cek Log Jika Ada Error
```bash
# Log Laravel MyCasier
tail -n 50 /var/www/mycasier/web/storage/logs/laravel.log

# Log Rust Sidecar
sudo journalctl -u mycasier-rust -n 50 --no-pager

# Log Caddy Web Server
sudo journalctl -u caddy -n 50 --no-pager

# Log Auto-Backup PG17
tail -n 30 /var/log/mycasier-backup.log
```

### Backup Manual & Restore PostgreSQL 17
- **Jalankan backup manual kapan saja:**
  ```bash
  sudo /usr/local/bin/mycasier-pg-backup.sh
  sudo ls -lh /var/backups/mycasier/
  ```
- **Download file backup terbaru ke Nitro (PowerShell):**
  ```powershell
  ssh achwan@192.168.1.200 "sudo ls -t /var/backups/mycasier/*.sql.gz | head -n 1"
  ```
- **Restore dari file backup `.sql.gz`:**
  ```bash
  gunzip -c /var/backups/mycasier/mycasier_YYYY-MM-DD_HHMMSS.sql.gz | sudo -u postgres psql -d mycasier
  ```
