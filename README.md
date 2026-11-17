# 🎬 FAH MotionForge — Autonomous Long-Form AI Video Production Studio

<p align="center">
  <strong>Platform Studio Produksi Video AI Panjang End-to-End Berbasis Web, WebCodecs, Local Whisper ASR, dan Ekstensi Chrome Manifest V3</strong>
</p>

<p align="center">
  <em>"Dari Naskah Ratusan Adegan Hingga Video MP4 Utuh Siap Tayang — Terotomatisasi, Presisi Frame-by-Frame, dan Sepenuhnya Local-First di Browser."</em>
</p>

---

## 📌 Ringkasan Eksekutif (Portofolio)

**FAH MotionForge** adalah sistem orkestrasi produksi video panjang (*long-form AI video factory*) yang dirancang untuk menjembatani penulisan skrip multi-adegan, generasi suara narasi (*Text-to-Speech*) natural dari **Google AI Studio**, generasi visual berurutan dari **Google Flow**, penyuntingan timeline multi-track profesional, pembuatan subtitle AI per adegan berbasis **Whisper (WebAssembly/ONNX lokal)**, hingga komposisi dan rendering video final **MP4 (H.264 + AAC)** hingga resolusi **4K** langsung di sisi klien (*zero-server rendering cost*).

Aplikasi ini dibangun untuk membuktikan bahwa alur produksi konten animasi dan narasi skala puluhan, ratusan, hingga ribuan adegan dapat berjalan secara terstruktur, tahan error, sinkron terhadap durasi audio nyata, dan aman dari risiko pemblokiran browser melalui arsitektur jembatan dua arah antara Web App dan Ekstensi Chrome Native.

---

## 🎯 Latar Belakang Masalah & Solusi Arsitektural

### ❌ Masalah di Industri Produksi Video AI Tradisional
1. **Proses Manual Berulang yang Melelahkan:** Kreator harus menyalin-tempel ratusan *prompt* visual dan naskah narasi satu per satu ke berbagai platform, mengunduh file manual, lalu mengganti nama ratusan file agar tidak tertukar.
2. **File Manager Berantakan:** Unduhan otomatis sering membuat folder baru berulang kali di direktori `Downloads` (`folder (1)`, `folder (2)`), menyulitkan pencarian aset audio maupun gambar.
3. **Durasi Visual vs Audio Tidak Sinkron:** Banyak editor otomatis memukul rata durasi gambar (misal 5 detik per klip), akibatnya suara narasi terpotong atau gambar berganti terlalu cepat sebelum kalimat selesai diucapkan.
4. **Ketidakstabilan Otomasi & Risiko Deteksi Browser:** Ekstensi biasa menyuntikkan overlay/CSS ke DOM target atau melakukan klik sintetis berisiko, memicu error halaman, duplikasi unduhan aset yang sama, atau kegagalan klik tombol render.
5. **Gagal Skala pada Ratusan Adegan & Subtitle Terpotong:** Pembuatan subtitle sekaligus pada audio ratusan detik sering membuat model speech-to-text memotong kata di tengah adegan panjang, sementara editor timeline konvensional menjadi lambat atau tumpang-tindih saat menampung banyak batch.
6. **Ketergantungan Cloud Rendering Berbayar:** Ekspor video panjang di server cloud memakan biaya kredit mahal, antrean lambat, dan risiko kehilangan progres saat koneksi terputus.

### ✅ Solusi yang Dihadirkan FAH MotionForge
1. **Orkestrasi Antrean Real-Time & Penyatuan Multi-Batch (`#1 s/d #N`):** Parser skrip cerdas membaca format `[ ADEGAN N ]` secara berkelanjutan (*Append Mode* otomatis) sehingga batch bertahap (misal 5 adegan per batch) bersatu menjadi satu proyek utuh puluhan hingga ribuan adegan.
2. **Manajemen Folder Terstruktur Dalam Ekstensi:** Seluruh unduhan audio `.wav` (dinamai otomatis sesuai judul adegan) dan gambar `.jpg` (`1K`/`2K`) diarahkan secara deterministik ke sub-folder rapi `FAH_Studio/audio` dan `FAH_Studio/gambar` tanpa menciptakan folder liar baru.
3. **Arsitektur *Audio-First Sync*:** Mesin sinkronisasi membaca durasi riil setiap file `.wav` tervalidasi (cek header RIFF/WAVE + *Web Audio API decode* + energi sinyal), lalu menyesuaikan panjang tampilan visual tiap adegan secara presisi.
4. **Ekstensi Chrome MV3 dengan Native Side Panel & CDP Stealth:** Nol modifikasi DOM pada halaman **Google AI Studio** & **Google Flow** — kontrol tampil rapi melalui **Chrome Native Side Panel**, input menggunakan interaksi koordinat terpercaya (*Chrome Debugger / Input Dispatch*), serta dilengkapi **Quota Guard (HTTP 429)** yang otomatis menjeda antrean dengan aman ketika kuota harian habis.
5. **Subtitle AI Terisolasi Per Adegan + Buat Ulang Selektif:** Whisper AI memproses audio per adegan (`20d/16d`) agar nol kata hilang antar-scene. Jika ada adegan yang kurang pas atau kosong, kreator cukup memilih adegan tersebut (*per scene*) dan membuat ulang subtitlenya tanpa merusak adegan lain.
6. **Rendering MP4 Client-Side & Cadangan `.JSON` Lossless:** Menggabungkan seluruh visual, gerakan kamera *Ken Burns*, transisi, narasi, musik latar (*auto-ducking*), efek suara (`A3`), dan subtitle permanen (*burn-in*) langsung menjadi berkas `.mp4` (H.264/AAC) di browser, lengkap dengan fitur ekspor/impor `.JSON` utuh beserta aset medianya.

---

## 🏆 Keunggulan Utama Sistem

| Aspek | Keunggulan FAH MotionForge |
| :--- | :--- |
| **End-to-End Automation** | Satu alur terpadu dari skrip teks → produksi suara & gambar paralel → editor timeline → subtitle AI → render MP4 panjang. |
| **Zero Cloud Render Cost** | Seluruh proses ASR Whisper, pengolah audio, hingga encoding H.264 MP4 berjalan lokal menggunakan GPU/CPU perangkat pengguna. |
| **Validasi Media Ketat** | Memastikan aset suara benar-benar berisi gelombang suara (`RIFF/WAVE` + dekode audio > 0 energi) dan gambar merupakan hasil baru yang valid, bukan file duplikat. |
| **Fleksibilitas Produksi** | Mendukung **Sesi Tanpa Batas (Unlimited)** maupun pembatasan jumlah adegan per sesi, pemulihan aset tertinggal 1-klik, dan buat ulang subtitle khusus per scene. |
| **Portabilitas Proyek** | Cadangan proyek `.JSON` menyertakan seluruh aset gambar & audio secara *lossless* (siap *Reset Total* lalu *Import* kembali kapan saja). |

---

## ✨ Penjelasan Fitur Lengkap

### 1. Dashboard Studio 3D Interaktif & Kontrol Proyek
- Visualisasi ruang kerja 3D interaktif berbasis **Three.js + RoomEnvironment** untuk merepresentasikan pipeline produksi secara modern.
- Dukungan tema **Gelap (Dark)** dan **Terang (Light)** yang persisten.
- Manajemen proyek tunggal yang bersih dengan fitur **Buat Proyek Baru / Reset Total**, **Cadangkan Proyek (.JSON)**, dan **Impor Proyek (.JSON)**.

### 2. Storyboard & Input Batch Cerdas (Tanpa Batas Adegan)
- Mendukung input skrip terstruktur (`[ ADEGAN N ]`, `Judul`, `Waktu`, `Prompt`, `Narasi`).
- **Kontinuitas Multi-Batch Otomatis:** Saat proyek sudah memiliki adegan, mode otomatis beralih ke **Tambahkan ke Proyek** sehingga batch lanjutan terindeks urut (`#1` → `#N`) hingga ratusan/ribuan adegan tanpa menimpa batch lama.
- Pengaturan properti per adegan: gaya gerak kamera (*Ken Burns In/Out, Pan Left/Right, Static*), jenis transisi (*Crossfade, Fade, Slide, Zoom, Blur*), dan kunci adegan.

### 3. Antrean Produksi Real-Time & Jembatan Ekstensi Chrome (`FAH MotionForge v1.4.0`)
- **Kontrol Melalui Chrome Native Side Panel:** Panel kontrol terpisah di sisi browser tanpa menyuntikkan elemen asing ke DOM tab Google AI Studio atau Google Flow.
- **Google AI Studio TTS Adapter:** Membersihkan kolom teks lama, menempel teks narasi antrean aktif, memicu eksekusi (`Ctrl + Enter`), memantau tombol unduh, menangkap file `.wav` murni dengan penamaan bersih sesuai judul adegan, serta mendeteksi notifikasi/status **HTTP 429 (Kuota Harian Habis)** untuk menjeda antrean secara otomatis tanpa crash.
- **Google Flow Visual Adapter:** Menginput *prompt* visual secara alami, memicu generasi gambar hingga selesai 100%, membuka menu unduh, memilih resolusi **1K (Default)** atau **2K**, dan mengarahkan unduhan bersih tanpa mengambil ulang gambar lama.
- **Organisasi Unduhan Otomatis:** Mengarahkan file ke folder `FAH_Studio/audio` dan `FAH_Studio/gambar` di dalam direktori ekstensi yang dikenali sehingga direktori pengguna tetap bersih dan langsung terbaca oleh website.

### 4. Pustaka Aset IndexedDB & Sinkronisasi Folder
- Penyimpanan persisten lokal berbasis **IndexedDB** yang menampung ratusan megabyte berkas audio `.wav/.mp3`, gambar `.jpg/.png`, serta musik latar tanpa batas ketat `localStorage`.
- Impor massal (*Bulk Import*) dari folder lokal `audio` dan `gambar` dengan pencocokan judul adegan otomatis.

### 5. Sync Studio (Penyelarasan Audio-Visual Presisi)
- Penyesuaian otomatis durasi tampilan gambar terhadap durasi aktual file `.wav` setiap adegan.
- Kontrol `introDelay`, jeda akhir adegan, dan offset waktu narasi.

### 6. Editor Track Timeline Profesional (`V1 · A1 · A2 · A3 · T1`)
- **5 Track Terstruktur:**
  - `V1 (Visual Utama)`: Klip gambar per adegan dengan penyesuaian durasi, geser posisi, dan *Auto-Snap* (*Susun Rapat*).
  - `A1 (Narasi Suara)`: Mendukung suara per adegan maupun narasi 1 video utuh, lengkap dengan pengatur volume dan pergeseran milidetik.
  - `A2 (Musik Latar)`: Musik latar otomatis *Auto-Loop*, *Auto-Cut*, dan **Audio Ducking** (volume musik otomatis mengecil saat narasi berbicara).
  - `A3 (Efek & Audio Tambahan)`: Tambah klip efek suara (*SFX*) bebas pada posisi waktu tertentu.
  - `T1 (Subtitle Teks)`: Visualisasi blok cue subtitle yang sinkron dan dapat digeser/diatur langsung.
- **Skala Timeline Ratusan–Ribuan Adegan:** Lebar kanvas timeline dan penggaris waktu otomatis meluas secara horizontal agar klip tetap terbaca rapi tanpa bertumpuk.
- **Pemulihan Aset Tertinggal 1-Klik:** Mendeteksi pasangan audio-gambar di Pustaka Aset yang belum terhubung ke timeline dan menggabungkannya kembali secara kronologis.

### 7. Mesin Subtitle AI Lokal (Whisper ASR) & Editor Gaya Karaoke
- **Berjalan 100% Lokal di Web Worker:** Mendukung model *Whisper Tiny*, *Base*, dan *Small* (Multilingual, optimal untuk Bahasa Indonesia & Inggris) dengan cache browser otomatis.
- **Pembuatan Fleksibel (Semua Adegan & Buat Ulang Per Scene):**
  - Jalankan pertama kali untuk **Semua Adegan** dengan ekstraksi audio Mono 16kHz terisolasi per adegan agar tidak terjadi pemotongan kalimat di adegan panjang.
  - **Audit Cakupan Otomatis:** Menandai tiap adegan dengan status `Lengkap`, `Kurang (%)`, `Kosong`, atau `Tanpa Audio`.
  - **Buat Ulang Selektif:** Centang hanya adegan yang kurang pas pada mode **Pilih Per Scene** (atau klik tombol cepat **Pilih yang Kosong / Kurang**, atau klik **Subtitle Adegan** langsung dari kotak timeline) untuk memproses ulang scene tersebut saja tanpa mengubah scene lainnya.
- **3 Mode Tampilan Ucapan & Gaya Viral:** Baris penuh, **Blub-Blub Per Kata (Bertahap)**, dan **Blub-Blub 1 Kata Aktif**, dilengkapi kustomisasi font, warna aktif, ketebalan tepi, posisi vertikal/horizontal, **Kamus Koreksi Kata Otomatis**, *Undo/Redo 40-langkah*, serta ekspor `.SRT`, `.VTT`, `.ASS`, `.TXT`, dan `.JSON`.

### 8. Pusat Ekspor & Mesin Render MP4 Panjang
- Kompositor kanvas presisi (`720p`, `1080p`, `4K`) dengan dukungan rasio aspek `16:9` (YouTube), `9:16` (TikTok/Shorts/Reels), dan `1:1`.
- Dukungan **Thumbnail Intro Opsional** dan **Subtitle Permanen (Hardcoded / Burn-in)**.
- Output berkas `.mp4` melalui **WebCodecs (`VideoEncoder` + `AudioEncoder`) + `mp4-muxer`** dengan *fallback* otomatis ke `MediaRecorder` jika perangkat tidak mendukung hardware WebCodecs.

---

## 🛠️ Arsitektur & Stack Teknologi

| Lapisan | Teknologi yang Digunakan |
| :--- | :--- |
| **Frontend Framework** | React 19, TypeScript 7, Vite 8 |
| **UI & Styling** | Tailwind CSS v4, Lucide React Icons, Framer Motion (`motion`) |
| **3D Graphics & Visual** | Three.js (`THREE.WebGLRenderer`, `RoomEnvironment`) |
| **Speech-to-Text AI (Lokal)** | `@huggingface/transformers` (Whisper ONNX `q8` di Web Worker terpisah) |
| **Pemrosesan Audio** | Web Audio API (`AudioContext`, `OfflineAudioContext` Mono 16kHz, Mixer & Ducking) |
| **Rendering & Muxing Video** | HTML5 Canvas 2D Compositor, WebCodecs API, `mp4-muxer`, `MediaRecorder` Fallback |
| **Penyimpanan Lokal** | IndexedDB Multi-Store (Projects, Assets Blob, Subtitle Snapshots) + `localStorage` |
| **Ekstensi Browser** | Chrome Extension Manifest V3 (`sidePanel`, `debugger` / CDP, `downloads`, `tabs`, `scripting`, `storage`), `JSZip` |

---

## ⚠️ Peringatan Profesional, Hak Cipta & Ketentuan Lisensi

> **PEMBERITAHUAN PENTING — HAK KEKAYAAN INTELEKTUAL & KETENTUAN PENGGUNAAN**
>
> Perangkat lunak **FAH MotionForge** beserta seluruh kode sumber, arsitektur ekstensi Chrome, algoritma sinkronisasi, dan antarmukanya adalah karya orisinal yang dikembangkan oleh **Faiz_Fahmi_ID (2026)**.
>
> ### ✅ Penggunaan yang Diizinkan (Permitted Use):
> - **Produksi Konten Kreatif:** Diizinkan sepenuhnya untuk membuat, mengedit, dan memublikasikan konten video kreatif (YouTube, media sosial, film pendek, presentasi, dll.).
> - **Keperluan Edukasi & Pembelajaran:** Diizinkan digunakan untuk materi pembelajaran, riset teknologi WebCodecs/Whisper AI, demonstrasi portofolio edukasi, maupun pelatihan non-komersial terhadap aplikasi ini.
>
> ### 🚫 Larangan Keras (Strictly Prohibited):
> - **DILARANG KERAS MEMPERJUALBELIKAN:** Anda **tidak diperbolehkan** menjual, menyewakan, memaketkan ulang untuk dijual kembali (*resell*), atau mengomersialkan aplikasi/kode sumber **FAH MotionForge** dalam bentuk apa pun (termasuk sebagai layanan SaaS berbayar, produk digital di marketplace, atau lisensi ekstensi komersial).
> - **DILARANG KLAIM ULANG KEPEMILIKAN:** Dilarang menghapus atribusi kreator asli (**Faiz_Fahmi_ID**) atau mengklaim karya ini sebagai buatan pihak lain.
>
> Pelanggaran atas ketentuan komersialisasi dan distribusi ulang tanpa izin tertulis resmi dari pengembang dapat dikenakan sanksi hukum sesuai ketentuan hak cipta perangkat lunak yang berlaku.