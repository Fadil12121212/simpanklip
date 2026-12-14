# SimpanKlip — All-in-One Media & Video Studio (`v2.5`)

Dibangun oleh **mrfdl** ([https://github.com/Fadil12121212](https://github.com/Fadil12121212)).

## Fitur Utama
- **Akuisisi & Ekstraksi:**
  - **Unduh Media:** Satu tautan & mode **Batch** (hingga 10 URL) dengan ekspor arsip `.zip` (`JSZip`). Mendukung `yt-dlp` lokal (resolusi 1080p/720p/480p & MP3) serta fallback web API/OpenGraph.
  - **Thumbnail HD:** Ekstraksi sampul YouTube (`Max HD`, `SD`, `HQ`) & `og:image` platform lain beserta salin judul/deskripsi/tagar.
  - **Transkrip & Subtitle:** Ekstraksi takarir otomatis/manual (`id`, `en`) ke teks bersih (paragraf) atau berkas `.srt`.
- **10 Alat Studio Olah Lokal (FFmpeg WebAssembly di Browser):**
  - Ekstrak Audio (`.mp3` / `.wav`)
  - Potong & Rasio `9:16` (Safe Zone Shorts/TikTok/Reels, kontrol kecepatan, mute)
  - Kompres Video (`~480p`, `~720p`, Tinggi)
  - Video ke `.GIF` & Tangkap Frame HD (`.png`)
  - Ganti & Gabung Audio (`amix`)
  - Watermark & Bersih Metadata EXIF (`-map_metadata -1`)
  - Kolase Split-Screen (`hstack` & `vstack` `9:16`)
  - Burn-in Subtitle (`Hardsub` `.srt` ke `.mp4` dengan `NotoSans-Regular.ttf`)
  - Audio ke Video Waveform (`showwaves`)
  - Gabung Beberapa Klip (`2–5` klip dengan normalisasi resolusi & audio)

## Menjalankan Secara Lokal
```powershell
npm install
npm run dev
```

Untuk verifikasi produksi:
```powershell
npx tsc --noEmit
npm run lint
npm run build
npm run start
```
