# Clipper kumparan

Aplikasi web untuk memotong video panjang jadi klip pendek (Shorts, Reels, TikTok). Bagian yang paling menarik dipilih otomatis, lalu bisa dirapikan langsung di browser.

Semua pemrosesan video berjalan **di browser** (ffmpeg WebAssembly), jadi tidak butuh server dan cocok di-hosting statis di Netlify. Video tidak diunggah ke mana pun. Yang dikirim ke OpenAI hanya audio (untuk dijadikan teks) dan teks transkrip (untuk memilih momen).

## Fitur

**Pemilihan momen otomatis**
- Transkripsi dengan Whisper (OpenAI), lengkap dengan waktu per kata
- Model GPT memilih momen terbaik, memberi skor, judul, teks pembuka, deskripsi, tagar, dan alasan
- Skor digabung dengan analisis naik-turunnya suara
- Batas klip mengikuti batas kalimat, bukan dipotong di tengah kata
- Pilih jenis momen di awal: penting, humor/receh, quote, kontroversial, emosional, tips (boleh lebih dari satu). Tiap klip diberi label jenisnya
- Klip lompat: satu klip bisa dirangkai dari beberapa bagian yang berjauhan (misalnya 29:15–29:30 disambung 35:10–35:25), dipilih AI atau ditambah manual di tab Info
- Mode tanpa AI: klip dipilih dari bagian dengan suara paling hidup
- Pengaturan durasi target, jumlah klip, jenis tayangan, bahasa, dan channel
- **Format klip** di pilihan awal: Face 9:16, Blur 9:16, Square 1:1, Feed 4:5, Landscape 16:9, atau rasio asli
- **Layar terbagi 2 orang** (opsional, format Face): saat dua orang terlihat dalam satu shot, layar dibagi atas-bawah (orang kiri di atas, kanan di bawah) dan subtitle pindah ke garis tengah. Kalau mati, bingkai mengikuti yang bicara seperti biasa
- **Fokus momen**: minta AI mencari momen tertentu, misalnya "semua momen dia bahas AI"
- **Mode kompilasi**: semua potongan pendek yang cocok dijahit urut waktu jadi satu klip
- **Hook di depan**: momen paling klimaks ditaruh di awal (berhenti di akhir kalimat, sekitar 3–8 detik), lalu disambung cerita sebelum kejadian. Bisa dipasang/dilepas per klip di editor
- Skor **Hook · Flow · Value** per klip dan **judul hook gaya AIDA** yang tampil di 3 detik awal
- Video AVI dan MKV/MOV yang tidak bisa diputar browser otomatis diubah ke MP4 di perangkat

**Sampul otomatis**
- Tiap klip otomatis dapat sampul: beberapa frame dinilai dari ketajaman, cahaya, warna, dan wajah (kalau browser mendukung), lalu yang terbaik dipilih
- Tiga template bergaya kumparan (judul bawah, kotak teal, tanpa teks) dengan logo, teks, dan warna yang bisa diubah
- Teks sampul bisa ditulis dengan AI, frame bisa diganti manual
- Unduh JPG atau PNG, atau ikut masuk ke ZIP hasil ekspor
- "Samakan gaya ke semua klip" menyalin rasio, subtitle, logo, warna, dan sampul ke klip lain

**Template video siap pakai (tab Template)**
- Lima template seperti template CapCut: **Berita Tegas**, **Receh Ngakak**, **Quote Sinematik**, **Cerita Haru**, **Tips Cepat**
- Sekali klik mengatur gaya subtitle, efek, transisi, zoom, warna, fade, bar progres, dan judul hook
- Efek disusun dari isi klip (pertanyaan, angka, tawa, kalimat penting), jadi tiap klip hasilnya berbeda
- Template diurutkan dari yang paling cocok dengan jenis momen dan isi transkrip, yang teratas diberi tanda "Cocok untuk klip ini"
- **Editan awal** selalu bisa dipilih untuk kembali ke tampilan sebelum template dipakai
- "Samakan gaya ke semua klip" ikut memasang template yang sama, disusun ulang dari isi tiap klip

**Tampilan yang mudah dipahami**
- Pilihan awal dibagi 4 langkah bernomor (cara memilih momen, isi video, bentuk hasil, pembuka dan alur cerita), masing-masing dengan keterangan
- Semua 10 tab editor terlihat sekaligus, tiap tab punya keterangan singkat fungsinya, dan tiap bagian di dalamnya diberi penjelasan

**Editor**
- Timeline dengan gelombang suara, geser titik mulai/selesai, zoom, bagi klip, rapikan jeda
- Tambah/kurangi awal dan akhir tiap bagian klip ±2, ±5, ±10 detik atau dari posisi video; subtitle ikut menyesuaikan (baris yang sudah disunting tetap)
- Rasio 9:16, 1:1, 4:5, 16:9, atau asli. Isi bingkai: latar blur, potong (bisa digeser), atau bar hitam
- Fokus narasumber: wajah dideteksi di browser (MediaPipe), bingkai 9:16 mengikuti orang yang sedang bicara (dilihat dari gerak mulut), bergeser halus saat pembicara berganti dan pindah langsung saat kamera berganti
- Efek zoom halus per shot (mati / halus 6% / sedang 11%)
- Subtitle otomatis dari transkrip, bisa disunting. Gaya baru **Dinamis**: putih, huruf kapital, kata muncul satu per satu, ukuran huruf menyesuaikan panjang kalimat, dan posisinya berpindah ke ruang kosong di samping narasumber (bisa diatur per baris). Gaya **Caption**: subtitle kecil di sepertiga bawah dengan kata kunci disorot. Gaya lama (karaoke, kotak, garis tebal, minimal) tetap ada
- Subtitle tidak menutupi wajah: posisi tiap baris dicek terhadap kotak wajah semua orang di layar (dan judul hook), lalu dipindah ke tempat yang kosong
- 6 preset caption (ikut guideline channel, atau preset umum kalau tanpa channel) dan preset buatan sendiri
- Koreksi kata: klik satu kata untuk membetulkan, atau ganti satu kata di semua baris. Waktu kata tetap
- Teks di layar dengan waktu muncul, posisi, ukuran, warna, dan latar
- Watermark logo atau teks
- Tab **Efek**: zoom masuk cepat/pelan, zoom keluar, goyang, kilat putih, hitam putih, efek otomatis, transisi antar bagian, bar progres
- Shot tanpa orang/narasumber otomatis dibuang setelah analisis wajah (bisa dikembalikan)
- Layar terbagi: tiap setengah layar hanya berisi satu orang, dengan garis pemisah
- Branding channel (sementara kumparanTEKNO): logo, kredit aset, endtag resmi dengan transisi green screen, font dan warna sesuai guideline
- Logo kumparan atau logo unggahan di sudut video
- Volume, ratakan suara, fade, musik latar, kecepatan 0,5x sampai 2x
- Kecerahan, kontras, saturasi, dan beberapa gaya warna
- Panel transkrip yang bisa dicari: klik untuk loncat, atur awal/akhir klip dari kalimat
- Urungkan/ulangi dan pintasan keyboard
- Proyek tersimpan otomatis di browser

**Ekspor**
- Resolusi 480p / 720p / 1080p dan tiga tingkat kualitas
- Render lengkap atau potong cepat (tanpa render ulang)
- MP4, subtitle .srt, sampul .jpg, dan judul/deskripsi .txt
- Ekspor satu klip atau semuanya, lalu unduh sebagai ZIP

## Menjalankan di komputer

Butuh Node.js 18 ke atas.

```bash
npm install
npm run dev
```

Buka alamat yang muncul di terminal (biasanya http://localhost:5173).

Build produksi:

```bash
npm run build
npm run preview
```

Saat `dev` dan `build`, skrip `scripts/prepare-assets.mjs` menyalin mesin ffmpeg dari `node_modules` ke `public/ffmpeg` dan mesin deteksi wajah MediaPipe ke `public/mediapipe`. Kedua folder itu sengaja tidak ikut di-commit. Model wajah ada di `public/models/face_landmarker.task`.

## Menambah atau mengganti aset channel

Daftar channel ada di `src/lib/channels.ts`, asetnya di `public/channels/<id>/`:

| Berkas | Isi |
|---|---|
| `logo-stacked.png` | Logo putih transparan di sudut kanan atas video |
| `logo-horizontal.png` | Logo versi mendatar (cadangan) |
| `endtag-vertikal.mp4` | Endtag 9:16. Warna hijau (#0FFD12) jadi transisi di atas klip |
| `endtag-landscape.mp4` | Endtag 16:9 |

Untuk mengganti aset, timpa berkasnya dengan nama yang sama. Untuk channel baru, tambah satu entri di `CHANNELS` (ukuran logo, margin, area aman teks, font, warna sorotan, teks kredit) dan folder asetnya.

Font subtitle Geist ExtraBold dan Funnel Display SemiBold (lisensi SIL OFL, lihat `public/fonts/OFL-*.txt`) dibuat statis dari versi variabel Google Fonts supaya bisa dipakai libass.

## Upload ke GitHub

```bash
git init
git add .
git commit -m "Clipper kumparan"
git branch -M main
git remote add origin https://github.com/USERNAME/clipper-kumparan.git
git push -u origin main
```

Ganti `USERNAME` dengan akun GitHub-mu. Atau buat repositori kosong di github.com lalu unggah isi folder ini lewat tombol "uploading an existing file".

## Publikasi di Netlify

1. Masuk ke Netlify, pilih **Add new site → Import an existing project**, lalu hubungkan repositori GitHub tadi.
2. Pengaturan build sudah terbaca dari `netlify.toml` (perintah `npm run build`, folder `dist`). Tidak perlu diubah.
3. Klik **Deploy**. Selesai.

Tidak ada variabel lingkungan yang perlu diisi. API key OpenAI dimasukkan sendiri oleh pengguna di halaman Pengaturan dan hanya disimpan di browser mereka.

## Pakai pertama kali

1. Buka **Pengaturan**, tempel API key OpenAI, lalu klik **Tes koneksi dan pilih model terbaik**. Aplikasi akan memilih model GPT terbaru yang tersedia di akunmu.
2. Kembali ke beranda, tarik videonya, atur opsi, lalu **Mulai analisis**.
3. Pilih klip di daftar, rapikan, lalu buka tab **Ekspor**.

## Hal yang perlu diketahui

- **Kecepatan render.** ffmpeg di browser berjalan di satu thread, jadi render lengkap lebih lambat dari aplikasi desktop. Klip 60 detik di 720p dengan kualitas Cepat biasanya butuh beberapa menit, tergantung komputer. "Potong cepat" selesai dalam hitungan detik.
- **Format video.** MP4/H.264 dan WebM langsung dibuka. AVI, MKV, atau MOV yang tidak bisa diputar browser diubah dulu ke MP4 di perangkat (bisa beberapa menit untuk video panjang).
- **Link video.** Aplikasi web tidak bisa mengunduh video dari YouTube/TikTok/Instagram (itu butuh yt-dlp di komputer), jadi video dipilih dari file.
- **Video sangat besar.** File dibaca langsung dari disk tanpa disalin ke memori, jadi file besar tetap bisa diproses. Hanya audio yang diekstrak. Video berdurasi berjam-jam akan makin lama dianalisis.
- **Biaya.** Transkripsi Whisper sekitar US$0,006 per menit audio. Biaya model GPT tergantung model yang dipilih. Semua dibebankan ke akun OpenAI pemilik API key.
- **Keamanan key.** Karena aplikasi ini berjalan sepenuhnya di browser, key tersimpan di localStorage perangkat pengguna. Jangan membagikan key milikmu ke orang lain, dan jangan isi key di komputer umum.
- **Musik latar** tidak ikut tersimpan di proyek. Setelah halaman dimuat ulang, pilih lagi file musiknya sebelum ekspor.
- **Salinan video** disimpan di IndexedDB supaya proyek bisa dibuka lagi. Matikan di Pengaturan kalau tidak mau.

## Struktur proyek

```
src/
  components/   Pratinjau, timeline, panel editor
  pages/        Beranda, Analisis, Proyek (editor), Pengaturan
  lib/          ffmpeg, audio, openai, highlight, subtitle, ekspor, penyimpanan
  store.ts      State aplikasi
public/         Logo, font subtitle, manifest
scripts/        Penyalin mesin ffmpeg
```

## Pintasan keyboard

| Tombol | Fungsi |
|---|---|
| Spasi | Putar / jeda |
| I / O | Mulai / selesai klip di posisi playhead |
| S | Bagi klip di playhead |
| ← / → | Mundur / maju 1 detik (Shift: 5 detik) |
| Ctrl+Z / Ctrl+Y | Urungkan / ulangi |

© kumparan (nrm)
