# SPDT NTP Validator & Auto-Balancer (Blok V)

Aplikasi web statis ringan (*client-side*, tanpa server, tanpa dependensi runtime) untuk membantu petugas entri & pengolah data survei BPS menyelesaikan error validasi **Kode 146** (total kuantitas tidak sesuai) dan **Kode 147** (total nilai rupiah tidak sesuai) pada **Blok V: Konsumsi Rumah Tangga** aplikasi SPDT NTP.

## Fitur Utama

1. **Mode 1 — Perbaiki Error (Rekonsiliasi Blok V):**
   - Grid input 7 hari (`H-1` s.d. `H-7`) + `Total` dengan label kolom resmi `(5)`–`(20)`.
   - Validasi *live* menggunakan aritmetika bilangan bulat berskala (*centi-unit* & rupiah, bebas galat *floating point*).
   - Diagnosis otomatis & rekomendasi:
     - **Opsi A (Biru — Ubah H-7 / K17–K18):** Pertahankan Total mingguan.
     - **Opsi B (Oranye — Ubah Total / K19–K20):** Pertahankan rincian harian.
     - **Opsi C (Kuning — Deteksi Anomali):** Peringatan salah koma (10× / 0,1×) dan beda harga satuan antarhari.
   - Tombol **Terapkan ke form**, **Salin** per sel, dan **Salin Baris Lengkap** (dipisah Tab, urutan `K5→K20`).
2. **Mode 2 — Auto-Generator Bagi Rata 7 Hari:**
   - Memecah Total Jumlah (`K19`) dan Total Nilai (`K20`) ke 7 hari dengan penyeimbang otomatis di `H-7`.
   - Aturan pengaman otomatis untuk total sangat kecil (`< 0,07` atau `< Rp 700`).
3. **Privasi & Aksesibilitas:**
   - 100% berjalan lokal di browser; tidak ada pengiriman data responden ke server.
   - Mendukung tema terang/gelap otomatis (`prefers-color-scheme`), navigasi keyboard (`Tab`, `Enter`, `Esc`, `Ctrl+Shift+C`), dan tampilan *split-screen* (≥ 640 px).

## Pengujian Otomatis

Membutuhkan Node.js ≥ 18 (menggunakan `node:test` bawaan, tanpa `npm install`):

```bash
npm test
```

## Deploy (GitHub Pages)

Proyek ini berupa berkas statis murni (`index.html`, `css/style.css`, `js/`), sehingga langsung dapat disajikan melalui GitHub Pages dari cabang `main` (root `/`).
