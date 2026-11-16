# Panduan Penyimpanan Lokal & Deployment FAH AI Video Studio

Dokumen ini menjelaskan sistem penyimpanan data persisten lokal serta panduan langkah demi langkah untuk mengunggah kode ke **GitHub** dan mendeploy ke **Vercel**, **Netlify**, **Cloudflare Pages**, atau web hosting lainnya.

---

## 1. Konsep Penyimpanan Data Lokal (IndexedDB Sandboxed)

Aplikasi **FAH AI Video Studio** dirancang dengan arsitektur **Client-Side First** menggunakan **IndexedDB** (`fah_ai_video_studio_db`) dan pointer preferensi `localStorage`.

### Keunggulan Sistem Ini:
1. **Tidak Akan Terhapus Saat di-Refresh atau Tab Ditutup:**
   - Semua naskah, daftar adegan, timing detik suara, superprompt visual, dan metadata tersimpan langsung di partisi database disk browser Anda.
   - Saat Anda menekan tombol refresh (F5 / reload) atau menutup browser dan membukanya lagi besok, proyek aktif dan tab terakhir akan langsung dipulihkan secara otomatis.
   - Data hanya terhapus jika Anda secara sengaja menekan tombol **"Reset Total Pabrik"** di Pengaturan atau menghapus "Cookies & Site Data" pada browser Anda.

2. **1 Link Bisa Dipakai Oleh Siapa Saja Secara Terpisah:**
   - Karena penyimpanan berjalan 100% di browser pengguna (Client-side Sandboxing), **satu link domain web publik yang Anda deploy dapat diakses dan digunakan oleh banyak orang sekaligus**.
   - Pengguna A di komputernya memiliki proyek miliknya sendiri.
   - Pengguna B di ponselnya memiliki proyek miliknya sendiri.
   - Tidak ada data yang bocor, bercampur, atau menimpa satu sama lain, dan Anda tidak perlu membayar biaya server database mahal!

3. **Fitur Cadangan Mandiri (Backup & Restore .JSON):**
   - Di tab **Pengaturan** atau **Manajemen Proyek**, Anda dapat menekan **"Cadangkan Proyek Aktif (.JSON)"** atau **"Cadangkan Semua Proyek (.JSON)"**.
   - Berkas JSON dapat disimpan di komputer/HP atau dikirim ke perangkat lain lalu dipulihkan dengan tombol **"Pulihkan Proyek dari Cadangan (.JSON)"**.

---

## 2. Cara Mengunggah Kode ke GitHub

Sebelum mendeploy ke Vercel atau Netlify, Anda perlu mengunggah folder proyek ini ke akun GitHub Anda:

1. **Buka Terminal / Command Prompt** di folder proyek ini.
2. Inisialisasi Git (jika belum):
   ```bash
   git init
   ```
3. Tambahkan semua berkas ke git:
   ```bash
   git add .
   ```
4. Buat commit pertama:
   ```bash
   git commit -m "feat: inisialisasi FAH AI Video Studio produksi siap deploy"
   ```
5. Buat repositori baru di website [GitHub.com](https://github.com/new) (beri nama misalnya `fah-ai-video-studio`). Biarkan kosong tanpa mencentang README.
6. Hubungkan dan push ke repositori GitHub Anda:
   ```bash
   git remote add origin https://github.com/USERNAME-ANDA/fah-ai-video-studio.git
   git branch -M main
   git push -u origin main
   ```

---

## 3. Cara Deploy ke Vercel (Sangat Direkomendasikan)

Vercel adalah platform hosting tercepat dan gratis untuk aplikasi Vite React.

1. Buka [https://vercel.com](https://vercel.com) dan login menggunakan akun GitHub Anda.
2. Klik tombol **"Add New..."** lalu pilih **"Project"**.
3. Di daftar repositori GitHub Anda, klik **"Import"** pada repositori `fah-ai-video-studio`.
4. Pengaturan build akan terdeteksi otomatis:
   - **Framework Preset:** `Vite`
   - **Root Directory:** `./`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
5. Berkas `vercel.json` sudah disediakan dalam proyek ini untuk menangani routing SPA (Single Page Application) agar tidak terjadi galat 404 saat pengguna melakukan refresh halaman.
6. Klik tombol **"Deploy"**.
7. Dalam waktu ~30 detik, Anda akan mendapatkan URL domain aktif (misal: `https://fah-ai-video-studio.vercel.app`).
8. Setiap kali Anda melakukan `git push` ke GitHub, Vercel akan otomatis memperbarui situs web Anda!

---

## 4. Cara Deploy ke Netlify

Netlify juga menyediakan hosting gratis yang sangat andal untuk aplikasi web ini.

1. Buka [https://netlify.com](https://netlify.com) dan login dengan akun GitHub Anda.
2. Klik **"Add new site"** > **"Import an existing project"**.
3. Pilih penyedia Git: **GitHub**, lalu pilih repositori `fah-ai-video-studio`.
4. Konfigurasi build (sudah otomatis disiapkan lewat `netlify.toml`):
   - **Base directory:** (biarkan kosong / root)
   - **Build command:** `npm run build`
   - **Publish directory:** `dist`
5. Klik **"Deploy site"**.
6. Situs web Anda langsung online dengan tautan HTTPS gratis dari Netlify.

---

## 5. Cara Deploy ke Cloudflare Pages

1. Buka dashboard Cloudflare ([dash.cloudflare.com](https://dash.cloudflare.com)).
2. Masuk ke menu **Workers & Pages** > **Create application** > **Pages** > **Connect to Git**.
3. Pilih repositori GitHub Anda.
4. Pada **Build settings**:
   - Framework preset: `Vite`
   - Build command: `npm run build`
   - Build output directory: `dist`
5. Klik **Save and Deploy**.

---

## 6. Cara Deploy ke Hosting Biasa (cPanel / VPS / Shared Hosting)

Jika Anda ingin memasangnya di domain pribadi via cPanel, Nginx, atau Apache:

1. Di komputer lokal Anda, jalankan perintah build:
   ```bash
   npm run build
   ```
2. Perintah ini akan menghasilkan folder bernama `/dist`.
3. Buka **File Manager** cPanel (atau SFTP pada VPS), masuk ke folder `public_html`.
4. Unggah seluruh isi file yang ada di dalam folder `/dist` ke folder `public_html`.
5. Jika menggunakan Apache, pastikan file `.htaccess` diatur untuk meredirect semua request ke `index.html`:
   ```apache
   <IfModule mod_rewrite.c>
     RewriteEngine On
     RewriteBase /
     RewriteRule ^index\.html$ - [L]
     RewriteCond %{REQUEST_FILENAME} !-f
     RewriteCond %{REQUEST_FILENAME} !-d
     RewriteRule . /index.html [L]
   </IfModule>
   ```

---

## 7. Verifikasi Setelah Deploy

Setelah situs berhasil online:
1. Buka link situs di browser laptop, tablet, atau HP.
2. Coba buat atau edit adegan di **Input Cepat** atau **Storyboard**.
3. Tekan **Refresh (F5)** pada browser: Anda akan melihat semua adegan dan teks tetap tersimpan utuh.
4. Buka tab **Pengaturan** untuk memeriksa status persistensi lokal dan mencoba tombol **Cadangkan Proyek (.JSON)**.
5. Bagikan tautan ke teman atau perangkat lain: mereka akan langsung mendapatkan studio bersih dengan ruang penyimpanan lokal mereka sendiri!
