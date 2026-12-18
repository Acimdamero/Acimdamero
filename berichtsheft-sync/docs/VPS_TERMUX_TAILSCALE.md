# Worker BLok di VPS, dikendalikan dari HP (Termux + Tailscale)

Mac tidak harus menyala. Yang login ke BLok adalah **VPS**. HP hanya remote control lewat SSH. Dokumen ini tidak mengarang alamat IP, nama host, atau password — isi sendiri dari mesin Anda.

## Tiga peran

| Peran | Mesin | Tugas |
|-------|--------|--------|
| Remote control | HP Android, aplikasi Termux | SSH ke VPS. Tidak menjalankan Playwright dan tidak menyimpan password BLok. |
| Worker | VPS Linux (Ubuntu-like) | `serve` + bot Telegram + browser Playwright. Login BLok dari sini. |
| Opsional | MacBook | Boleh mati. Keychain Mac tidak dipakai jalur ini. |

Setelah worker di VPS hidup, bot Telegram di HP tetap bicara ke Telegram, dan Telegram meneruskan ke bot yang polling di VPS. Mac tidak ada di jalur itu.

## 1. Di VPS, sekali

SSH biasa dari laptop ke VPS (cara provider Anda), lalu:

```bash
sudo apt-get update
sudo apt-get install -y openssh-server git python3 python3-venv python3-pip ca-certificates curl
sudo systemctl enable --now ssh

curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
tailscale ip -4
```

`tailscale up` mencetak URL login. Buka URL itu, masuk ke tailnet yang sama dengan HP. `tailscale ip -4` mencetak alamat `100.x.x.x` VPS. Salin angka itu. Jangan menebak.

```bash
git clone https://github.com/acimdamero/acimdamero.git
cd acimdamero/berichtsheft-sync
cp .env.example .env
chmod 600 .env
nano .env
```

Isi di `.env` (nilai asli hanya di file ini):

- `TELEGRAM_BOT_TOKEN`
- `BLOK_USERNAME`
- `BLOK_PASSWORD`
- `GEMINI_API_KEY`
- `DASHBOARD_TOKEN` (wajib sebelum `tailscale serve`; kalau kosong, API di localhost terbuka)

`BERICHTSHEFT_API` biarkan `http://127.0.0.1:8765`.

Jangan commit `.env`. Jangan kirim isinya ke chat. Cek:

```bash
git check-ignore -v .env
```

Harus menunjukkan bahwa `.env` diabaikan git.

Paket sistem untuk Chromium (Ubuntu 22.04). Ubuntu 24.04 kadang butuh nama `t64` (`libasound2t64` dan sebagainya); kalau apt menolak satu nama, pakai `playwright install-deps` di bawah.

```bash
sudo apt-get update && sudo apt-get install -y python3 python3-venv python3-pip ca-certificates curl git libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libdbus-1-3 libxkbcommon0 libatspi2.0-0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 libpango-1.0-0 libcairo2 libx11-6 libx11-xcb1 libxcb1 libxext6 libxshmfence1 fonts-liberation fonts-unifont
```

Lalu pasang dependency Python dan nyalakan worker:

```bash
cd ~/acimdamero/berichtsheft-sync
chmod +x scripts/vps_worker.sh
./scripts/vps_worker.sh
```

Script itu:

- membuat `.venv` jika `python3-venv` ada, kalau tidak memakai `python3`
- `pip install -r requirements.txt`
- `playwright install chromium`
- mencoba apt di atas hanya jika `sudo` bisa jalan tanpa prompt; kalau tidak, mencetak baris apt yang sama lalu lanjut
- menjalankan `python3 -m berichtsheft serve --host 127.0.0.1 --port 8765` dan `python3 -m berichtsheft bot`
- memakai systemd jika `sudo` non-interaktif ada (`scripts/berichtsheft-worker.service`), kalau tidak `nohup`

API sengaja tidak bind ke semua interface. Yang boleh masuk: tunnel SSH, atau `tailscale serve` (lihat bawah).

## 2. Di HP Android (Termux)

Pasang **Tailscale dari Play Store** (bukan di dalam Termux). Login ke tailnet yang sama dengan VPS, sampai status Connected.

Di Termux:

```bash
pkg update
pkg install openssh
```

Perintah pertama di Termux **setelah Tailscale Connected** (ganti `USER` dengan akun Linux di VPS, `whoami` di VPS; ganti `100.x.x.x` dengan keluaran `tailscale ip -4` di VPS):

```bash
ssh USER@100.x.x.x
```

## 3. Cek worker hidup

Dari sesi SSH itu:

```bash
cd ~/acimdamero/berichtsheft-sync
./scripts/vps_worker.sh status
source .venv/bin/activate
python3 -m berichtsheft telegram-check
curl -sS http://127.0.0.1:8765/health
```

`telegram-check` ada di CLI. Health yang sehat berbentuk JSON dengan `"ok": true`.

Log kalau nohup: `logs/api.log` dan `logs/bot.log`.

Kalau systemd terpasang:

```bash
systemctl status berichtsheft-worker.service
journalctl -u berichtsheft-worker.service -n 50 --no-pager
```

Stop / start:

```bash
./scripts/vps_worker.sh stop
./scripts/vps_worker.sh start
```

Di Telegram, kirim `/start` ke bot. Balasan datang dari proses di VPS.

## 4. Mac boleh mati

Setelah langkah di atas, MacBook boleh dimatikan. Worker tidak berjalan di Mac.

HP bukan worker. HP hanya membuka SSH. Selama VPS punya internet sendiri, worker tetap login ke Telegram dan (kalau kredensial benar) ke BLok. Halaman Anmelden WiFi hotel tidak menghentikan VPS. Anmelden hanya menghalangi HP kalau HP sendiri belum dapat jalur internet ke Tailscale; worker di VPS tidak menunggu WiFi hotel.

## 5. Dashboard publik grok.bot belum tersambung ke worker ini

Jujur: upload foto dari dashboard publik di grok.bot **tidak** sampai ke worker VPS ini.

Dashboard itu menyimpan persetujuan di penyimpanannya sendiri. Worker VPS adalah proses yang memegang login BLok. Keduanya belum diarahkan satu sama lain.

Menyambungkan dashboard publik ke VPS adalah langkah berikutnya, bukan yang dikerjakan dokumen ini. Nanti pilih salah satu:

- `tailscale serve` (hanya tailnet Anda), atau
- URL publik yang tetap memakai `DASHBOARD_TOKEN`

Sampai base URL API dashboard menunjuk ke VPS, foto dan approval di dashboard grok tidak mengisi BLok lewat mesin ini.

Bot Telegram di VPS adalah jalur yang sudah hidup setelah `telegram-check` sukses. Itu bukan dashboard grok.

## Membuka API dari HP

Bind tetap `127.0.0.1:8765`. Dua cara, jangan membuka port 8765 ke internet publik.

Tunnel SSH (sesi ini harus tetap terbuka):

```bash
ssh -L 8765:127.0.0.1:8765 USER@100.x.x.x
```

Lalu, jika browser HP bisa membuka port lokal Termux: `http://127.0.0.1:8765/dashboard`.

Tailscale Serve, di VPS. Isi `DASHBOARD_TOKEN` di `.env` dulu, restart worker, baru:

```bash
sudo tailscale serve --bg 8765
tailscale serve status
```

Buka URL yang dicetak `tailscale serve status`, tambahkan path `/dashboard?token=` dan token dari `.env`. Jangan tempel token itu ke git atau chat.

Matikan serve:

```bash
sudo tailscale serve off
```

`/health` tidak meminta token. Halaman dashboard dan API operasi meminta `DASHBOARD_TOKEN` jika variabel itu terisi. Kalau token kosong, siapa pun yang bisa mencapai port itu (termasuk lewat `tailscale serve`) masuk tanpa password.

## Kredensial BLok di Linux

Tidak ada macOS Keychain di VPS. Worker membaca `BLOK_USERNAME` dan `BLOK_PASSWORD` dari environment / `.env`. Keychain tetap didahulukan hanya jika prosesnya jalan di Mac dan entri Keychain ada.

Jangan menyalin `.env` ke repo. Jangan mengisi password di `config.yaml`.
